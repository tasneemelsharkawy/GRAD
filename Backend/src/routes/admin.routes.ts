import { listFlags, setFlag } from "../services/flags.js";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { conflict, notFound, param, parse } from "../lib/http.js";
import { authenticate, type AuthRequest } from "../middleware/auth.middleware.js";
import { authorize } from "../middleware/authorize.middleware.js";
import { notify } from "../services/notify.js";
import { requirePermission } from "../lib/permissions.js";
import { actorOf, audit } from "../services/audit.js";
import { retentionPolicy, runRetention } from "../services/retention.js";
import { resetTwoFactor } from "../services/twoFactor.js";
import { codeLimiter, confirmPassword } from "./twoFactor.routes.js";
import { effectiveVrStatus } from "../services/vrStatus.js";
import { therapistAway } from "../services/presence.js";

// Administrator: therapist verification review and contact messages.
const router = Router();
router.use(authenticate, authorize("ADMIN"));

router.get("/therapists", async (req, res) => {
  const status = String(req.query.status || "PENDING_REVIEW");
  const where = ["INCOMPLETE", "PENDING_REVIEW", "APPROVED", "REJECTED"].includes(status) ? { verificationStatus: status as "PENDING_REVIEW" } : {};
  const profiles = await prisma.therapistProfile.findMany({
    where, orderBy: [{ submittedAt: "asc" }, { createdAt: "asc" }],
    include: { user: { select: { id: true, firstName: true, lastName: true, email: true, accountStatus: true } } },
  });
  res.json({
    therapists: profiles.map((p) => ({
      userId: p.user.id, name: `${p.user.firstName} ${p.user.lastName}`, email: p.user.email, accountStatus: p.user.accountStatus,
      professionalTitle: p.professionalTitle, specialization: p.specialization, verificationStatus: p.verificationStatus, submittedAt: p.submittedAt,
    })),
  });
});

router.get("/therapists/:userId", async (req, res) => {
  const profile = await prisma.therapistProfile.findUnique({
    where: { userId: param(req, "userId") },
    include: {
      user: { select: { id: true, firstName: true, lastName: true, email: true, phone: true, accountStatus: true, createdAt: true } },
      documents: { where: { isCurrent: true }, orderBy: { uploadedAt: "desc" }, select: { id: true, documentType: true, fileName: true, mimeType: true, sizeBytes: true, reviewStatus: true, uploadedAt: true } },
      reviews: { orderBy: { reviewedAt: "desc" }, select: { decision: true, rejectionReason: true, reviewedAt: true, submissionNumber: true } },
    },
  });
  if (!profile) throw notFound("Therapist");
  const { user, documents, reviews, ...rest } = profile;
  res.json({ therapist: { ...rest, dateOfBirth: rest.dateOfBirth?.toISOString().slice(0, 10) ?? null, user, documents, reviews } });
});

export const postTherapistsReviewBody = z.object({ decision: z.enum(["APPROVED", "REJECTED"]), reason: z.string().trim().max(1000).optional() }).strict()
  .refine((v) => v.decision === "APPROVED" || (v.reason && v.reason.length >= 5), { message: "Explain what the therapist needs to fix", path: ["reason"] });
router.post("/therapists/:userId/review", async (req: AuthRequest, res) => {
  const { decision, reason } = parse(postTherapistsReviewBody, req.body);
  const profile = await prisma.therapistProfile.findUnique({ where: { userId: param(req, "userId") } });
  if (!profile) throw notFound("Therapist");
  if (profile.verificationStatus !== "PENDING_REVIEW") throw conflict("This profile is not waiting for review.", "INVALID_STATUS");
  const submissionNumber = (await prisma.therapistProfileReview.count({ where: { therapistProfileId: profile.id } })) + 1;
  await prisma.$transaction([
    prisma.therapistProfileReview.create({ data: { therapistProfileId: profile.id, reviewedByAdminId: req.user!.sub, decision, submissionNumber, ...(reason ? { rejectionReason: reason } : {}) } }),
    prisma.therapistProfile.update({ where: { id: profile.id }, data: { verificationStatus: decision, ...(decision === "APPROVED" ? { approvedAt: new Date() } : {}) } }),
    prisma.therapistDocument.updateMany({ where: { therapistProfileId: profile.id, isCurrent: true }, data: { reviewStatus: decision, ...(decision === "REJECTED" ? { rejectionReason: reason ?? null } : {}) } }),
  ]);
  await audit(prisma, actorOf(req), { action: decision === "APPROVED" ? "verification.approved" : "verification.rejected", entityType: "User", entityId: profile.userId, reason: reason ?? null });
  await notify(profile.userId, decision === "APPROVED" ? "verification.approved" : "verification.rejected",
    decision === "APPROVED" ? "Profile verified" : "Verification needs attention",
    decision === "APPROVED" ? "Your therapist profile has been approved. You can now add patients and schedule sessions." : `Your profile needs changes: ${reason}`,
    "/therapist/verification", reason ? { reason } : undefined);
  res.json({ message: decision === "APPROVED" ? "Therapist approved" : "Changes requested" });
});

/* Sessions running now, so that an administrator can use the emergency stop or block a lost headset. No clinical content. */
router.get("/live-sessions", requirePermission("sessions:kill"), async (_req, res) => {
  const rows = await prisma.therapySession.findMany({
    where: { OR: [{ status: "IN_PROGRESS" }, { status: "SCHEDULED", vrStatus: "CONNECTED" }] }, orderBy: { startedAt: "asc" }, take: 200,
    select: { id: true, status: true, startedAt: true, vrStatus: true, vrLastSeenAt: true, vrPairingExpiresAt: true, vrConnectedAt: true, vrDeviceName: true, therapistSeenAt: true, therapistDisconnectedAt: true, therapist: { select: { firstName: true, lastName: true } }, patient: { select: { patientProfile: { select: { patientCode: true } } } } },
  });
  res.json({ sessions: rows.map((s) => ({
    id: s.id, status: s.status, startedAt: s.startedAt, therapistName: `${s.therapist.firstName} ${s.therapist.lastName}`, patientCode: s.patient.patientProfile?.patientCode ?? null,
    vrStatus: effectiveVrStatus(s), hadHeadset: s.vrConnectedAt != null, deviceName: s.vrDeviceName, therapistConnected: !therapistAway(s),
  })) });
});

/* Feature switches: scenes and the AI assistant. Each change needs a reason and is logged. */
router.get("/flags", requirePermission("flags:manage"), async (_req, res) => { res.json({ flags: await listFlags() }); });
export const putFlagsBody = z.object({ enabled: z.boolean(), reason: z.string().trim().min(10, "Explain the reason in at least 10 characters").max(500) }).strict();
router.put("/flags/:key", requirePermission("flags:manage"), async (req: AuthRequest, res) => {
  const { enabled, reason } = parse(putFlagsBody, req.body);
  await setFlag(actorOf(req), String(req.params.key), enabled, reason);
  res.json({ flags: await listFlags() });
});

/* Somebody lost their phone and their recovery codes. The administrator's own password is asked for again. */
export const postTwoFactorResetBody = z.object({ email: z.string().trim().email("Enter a valid email address.").max(255), password: z.string().min(1, "Enter your current password").max(200), reason: z.string().trim().min(10, "Explain the reason in at least 10 characters").max(500) }).strict();
router.post("/two-factor/reset", requirePermission("two-factor:reset"), codeLimiter, async (req: AuthRequest, res) => {
  const { email, password, reason } = parse(postTwoFactorResetBody, req.body);
  await confirmPassword(req, password);
  await resetTwoFactor(actorOf(req), email, reason);
  res.json({ ok: true });
});

router.get("/contact-messages", async (_req, res) => {
  res.json({ messages: await prisma.contactMessage.findMany({ orderBy: { createdAt: "desc" }, take: 200 }) });
});

export const getAuditQuery = z.object({
  group: z.string().regex(/^[a-z]{2,20}$/).optional(), before: z.string().datetime({ offset: true }).optional(), actor: z.string().trim().max(120).optional(),
});
/*
 * The audit trail for administrators: who did what, when and to which record. Reasons and clinical details stay
 * hidden; only the therapist who wrote them sees those (GET /therapist/patients/:id/decisions).
 */
router.get("/audit", requirePermission("audit:read"), async (req, res) => {
  const { group, before, actor } = parse(getAuditQuery, req.query);
  const actors = actor ? await prisma.user.findMany({ where: { OR: [{ email: { contains: actor, mode: "insensitive" } }, { firstName: { contains: actor, mode: "insensitive" } }, { lastName: { contains: actor, mode: "insensitive" } }] }, select: { id: true }, take: 200 }) : null;
  const rows = await prisma.auditLog.findMany({
    where: { ...(group ? { action: { startsWith: `${group}.` } } : {}), ...(before ? { createdAt: { lt: new Date(before) } } : {}), ...(actors ? { actorId: { in: actors.map((a) => a.id) } } : {}) },
    orderBy: { createdAt: "desc" }, take: 51, select: { id: true, actorId: true, actorRole: true, action: true, entityType: true, entityId: true, patientId: true, ip: true, createdAt: true, reason: true },
  });
  const entries = rows.slice(0, 50);
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(entries.flatMap((e) => (e.actorId ? [e.actorId] : [])))] } }, select: { id: true, firstName: true, lastName: true } });
  const codes = await prisma.patientProfile.findMany({ where: { userId: { in: [...new Set(entries.flatMap((e) => (e.patientId ? [e.patientId] : [])))] } }, select: { userId: true, patientCode: true } });
  res.json({
    entries: entries.map(({ reason, patientId, ...e }) => {
      const user = users.find((u) => u.id === e.actorId);
      return { ...e, actorName: user ? `${user.firstName} ${user.lastName}` : null, patientCode: codes.find((c) => c.userId === patientId)?.patientCode ?? null, hasReason: Boolean(reason) };
    }),
    nextBefore: rows.length > 50 ? entries[49]!.createdAt : null,
  });
});

router.get("/retention", requirePermission("retention:manage"), async (_req, res) => {
  res.json({ policy: retentionPolicy(), runs: await prisma.retentionRun.findMany({ orderBy: { createdAt: "desc" }, take: 10 }) });
});
router.post("/retention/run", requirePermission("retention:manage"), async (req: AuthRequest, res) => {
  const result = await runRetention(actorOf(req));
  if (!result) throw conflict("A clean-up is already running.", "RETENTION_RUNNING");
  res.json(result);
});

export default router;
