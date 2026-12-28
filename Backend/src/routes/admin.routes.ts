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
import { isoDay, licenseDate, toDate } from "../lib/dates.js";
import { reinstateTherapist, suspendTherapist } from "../services/suspension.js";
import { DATA_REQUEST_KINDS, closeDataRequest, openDataRequest } from "../services/dataRequests.js";

// Administrator: therapist verification, licences and suspension, patients' requests about their data, contact messages.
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
      licenseExpiresAt: isoDay(p.licenseExpiresAt), licenseCheckedAt: p.licenseCheckedAt,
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
  res.json({ therapist: { ...rest, dateOfBirth: isoDay(rest.dateOfBirth), licenseExpiresAt: isoDay(rest.licenseExpiresAt), user, documents, reviews } });
});

export const postTherapistsReviewBody = z.object({ decision: z.enum(["APPROVED", "REJECTED"]), reason: z.string().trim().max(1000).optional(),
  // Read from the document by the administrator. null: the licence shows no last day.
  licenseExpiresAt: licenseDate.nullable().optional() }).strict()
  .refine((v) => v.decision === "REJECTED" || v.licenseExpiresAt !== undefined, { message: "Enter until when the license is valid, or say that it shows no date", path: ["licenseExpiresAt"] })
  .refine((v) => v.decision === "APPROVED" || (v.reason && v.reason.length >= 5), { message: "Explain what the therapist needs to fix", path: ["reason"] });
router.post("/therapists/:userId/review", async (req: AuthRequest, res) => {
  const { decision, reason, licenseExpiresAt } = parse(postTherapistsReviewBody, req.body);
  const profile = await prisma.therapistProfile.findUnique({ where: { userId: param(req, "userId") } });
  if (!profile) throw notFound("Therapist");
  if (profile.verificationStatus !== "PENDING_REVIEW") throw conflict("This profile is not waiting for review.", "INVALID_STATUS");
  if (decision === "APPROVED" && !(await prisma.therapistDocument.count({ where: { therapistProfileId: profile.id, documentType: "LICENSE", isCurrent: true } }))) {
    throw conflict("This therapist hasn't uploaded a license. A degree is not enough: request changes.", "LICENSE_MISSING");
  }
  const submissionNumber = (await prisma.therapistProfileReview.count({ where: { therapistProfileId: profile.id } })) + 1;
  await prisma.$transaction([
    prisma.therapistProfileReview.create({ data: { therapistProfileId: profile.id, reviewedByAdminId: req.user!.sub, decision, submissionNumber, ...(reason ? { rejectionReason: reason } : {}) } }),
    prisma.therapistProfile.update({ where: { id: profile.id }, data: { verificationStatus: decision, ...(decision === "APPROVED" ? { approvedAt: new Date(), licenseExpiresAt: toDate(licenseExpiresAt)!, licenseCheckedAt: new Date(), licenseRemindedAt: null } : {}) } }),
    prisma.therapistDocument.updateMany({ where: { therapistProfileId: profile.id, isCurrent: true }, data: { reviewStatus: decision, ...(decision === "REJECTED" ? { rejectionReason: reason ?? null } : {}) } }),
  ]);
  await audit(prisma, actorOf(req), { action: decision === "APPROVED" ? "verification.approved" : "verification.rejected", entityType: "User", entityId: profile.userId, reason: reason ?? null });
  await notify(profile.userId, decision === "APPROVED" ? "verification.approved" : "verification.rejected",
    decision === "APPROVED" ? "Profile verified" : "Verification needs attention",
    decision === "APPROVED" ? "Your therapist profile has been approved. You can now add patients and schedule sessions." : `Your profile needs changes: ${reason}`,
    "/therapist/verification", reason ? { reason } : undefined);
  res.json({ message: decision === "APPROVED" ? "Therapist approved" : "Changes requested" });
});

export const postTherapistsLicenseBody = z.object({ licenseExpiresAt: licenseDate.nullable() }).strict();
/* A renewed licence, or one from before dates were asked for. The therapist stays approved the whole time. */
router.post("/therapists/:userId/license", requirePermission("therapists:manage"), async (req: AuthRequest, res) => {
  const { licenseExpiresAt } = parse(postTherapistsLicenseBody, req.body);
  const profile = await prisma.therapistProfile.findUnique({ where: { userId: param(req, "userId") }, include: { documents: { where: { documentType: "LICENSE", isCurrent: true }, select: { id: true } } } });
  if (!profile) throw notFound("Therapist");
  if (profile.verificationStatus !== "APPROVED") throw conflict("Only for a therapist who is approved.", "INVALID_STATUS");
  if (!profile.documents.length) throw conflict("This therapist hasn't uploaded a license yet. They can do it under Verification.", "LICENSE_MISSING");
  await prisma.$transaction(async (tx) => {
    await tx.therapistProfile.update({ where: { id: profile.id }, data: { licenseExpiresAt: toDate(licenseExpiresAt)!, licenseCheckedAt: new Date(), licenseRemindedAt: null } });
    await tx.therapistDocument.updateMany({ where: { id: { in: profile.documents.map((d) => d.id) } }, data: { reviewStatus: "APPROVED" } });
    await audit(tx, actorOf(req), { action: "verification.license_checked", entityType: "User", entityId: profile.userId, metadata: { licenseExpiresAt } });
  });
  await notify(profile.userId, "license.checked", "License checked", "An administrator checked your license.", "/therapist/verification");
  res.json({ ok: true });
});

const ownPassword = z.string().min(1, "Enter your current password").max(200);
const writtenReason = z.string().trim().min(10, "Explain the reason in at least 10 characters").max(500);
export const postTherapistsSuspendBody = z.object({ reason: writtenReason, password: ownPassword }).strict();
/* A withdrawn licence or a serious complaint. Signs the therapist out, ends running sessions and cancels planned ones. */
router.post("/therapists/:userId/suspend", requirePermission("therapists:manage"), codeLimiter, async (req: AuthRequest, res) => {
  const { reason, password } = parse(postTherapistsSuspendBody, req.body);
  await confirmPassword(req, password);
  res.json(await suspendTherapist(actorOf(req), param(req, "userId"), reason));
});
export const postTherapistsReinstateBody = postTherapistsSuspendBody;
router.post("/therapists/:userId/reinstate", requirePermission("therapists:manage"), codeLimiter, async (req: AuthRequest, res) => {
  const { reason, password } = parse(postTherapistsReinstateBody, req.body);
  await confirmPassword(req, password);
  await reinstateTherapist(actorOf(req), param(req, "userId"), reason);
  res.json({ ok: true });
});

/* The register of patients' requests about their data. Patients appear by their code. */
export const getDataRequestsQuery = z.object({ status: z.enum(["OPEN", "CLOSED"]).optional() });
router.get("/data-requests", requirePermission("data-requests:handle"), async (req, res) => {
  const { status = "OPEN" } = parse(getDataRequestsQuery, req.query);
  const rows = await prisma.dataRequest.findMany({ where: { status: status === "OPEN" ? "OPEN" : { not: "OPEN" } }, orderBy: status === "OPEN" ? { dueAt: "asc" } : { closedAt: "desc" }, take: 200 });
  res.json({ requests: rows.map((r) => ({
    id: r.id, patientCode: r.patientCode, kind: r.kind, status: r.status, note: r.note, answer: r.answer, createdAt: r.createdAt, dueAt: r.dueAt, closedAt: r.closedAt,
    enteredByAdmin: r.receivedById != null, overdue: r.status === "OPEN" && r.dueAt < new Date(), accountDeleted: r.userId == null,
  })) });
});
export const postDataRequestsBody = z.object({ patientCode: z.string().trim().regex(/^\d{9}$/, "Patient codes have 9 digits"), kind: z.enum(DATA_REQUEST_KINDS), note: z.string().trim().max(2000).optional() }).strict();
/* A request that came by email, by phone or in person belongs in the register too. */
router.post("/data-requests", requirePermission("data-requests:handle"), async (req: AuthRequest, res) => {
  const { patientCode, kind, note } = parse(postDataRequestsBody, req.body);
  const profile = await prisma.patientProfile.findUnique({ where: { patientCode }, select: { userId: true, patientCode: true } });
  if (!profile) throw notFound("Patient");
  const request = await openDataRequest(actorOf(req), profile, kind, note);
  res.status(201).json({ id: request.id, dueAt: request.dueAt });
});
export const postDataRequestsDecisionBody = z.object({ decision: z.enum(["COMPLETED", "REFUSED"]), answer: z.string().trim().min(10, "Write an answer of at least 10 characters").max(2000), password: ownPassword }).strict();
/* Closes a request with an answer for the patient. Completing a deletion deletes the patient, for good. */
router.post("/data-requests/:id/decision", requirePermission("data-requests:handle"), codeLimiter, async (req: AuthRequest, res) => {
  const { decision, answer, password } = parse(postDataRequestsDecisionBody, req.body);
  await confirmPassword(req, password);
  await closeDataRequest(actorOf(req), param(req, "id"), decision, answer);
  res.json({ ok: true });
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
