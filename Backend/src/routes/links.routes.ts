import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { HttpError, conflict, notFound, param, parse } from "../lib/http.js";
import { authenticate, type AuthRequest } from "../middleware/auth.middleware.js";
import { authorize } from "../middleware/authorize.middleware.js";
import { requireVerifiedTherapist } from "../middleware/therapist.middleware.js";
import { notify } from "../services/notify.js";
import { requireActiveLink } from "../services/access.js";
import { actorOf, audit, auditView } from "../services/audit.js";
import { publish } from "../services/sessionHub.js";
import { endSessionNow } from "../services/endSession.js";
import { serializeSession, sessionInclude } from "./sessions.routes.js";

/*
 * Therapist-patient relationships. A therapist requests access with the patient's 9-digit code;
 * the patient accepts or declines. Patient data is visible to the therapist only while ACTIVE.
 */
const router = Router();
router.use(authenticate);

const fullName = (u: { firstName: string; lastName: string }) => `${u.firstName} ${u.lastName}`;
const isoDay = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/* ---------------------------- therapist side ---------------------------- */

const therapist = Router();
therapist.use(authorize("THERAPIST"));

therapist.get("/patients", async (req: AuthRequest, res) => {
  const links = await prisma.therapistPatientLink.findMany({
    where: { therapistId: req.user!.sub, status: { in: ["PENDING", "ACTIVE"] } },
    orderBy: [{ status: "asc" }, { updatedAt: "desc" }],
    include: { patient: { select: { id: true, firstName: true, lastName: true, patientProfile: { select: { patientCode: true } } } } },
  });
  const activeIds = links.filter((l) => l.status === "ACTIVE").map((l) => l.patientId);
  const [nextSessions, lastSessions, counts] = await Promise.all([
    prisma.therapySession.findMany({ where: { therapistId: req.user!.sub, patientId: { in: activeIds }, status: "SCHEDULED", scheduledAt: { gte: new Date() } }, orderBy: { scheduledAt: "asc" }, select: { patientId: true, scheduledAt: true, scene: { select: { name: true } } } }),
    prisma.therapySession.findMany({ where: { therapistId: req.user!.sub, patientId: { in: activeIds }, status: "COMPLETED" }, orderBy: { endedAt: "desc" }, select: { patientId: true, endedAt: true } }),
    prisma.therapySession.groupBy({ by: ["patientId"], where: { therapistId: req.user!.sub, patientId: { in: activeIds }, status: "COMPLETED" }, _count: { _all: true } }),
  ]);
  res.json({
    patients: links.map((link) => {
      const active = link.status === "ACTIVE";
      const next = nextSessions.find((s) => s.patientId === link.patientId);
      const last = lastSessions.find((s) => s.patientId === link.patientId);
      return {
        linkId: link.id,
        status: link.status,
        requestedAt: link.requestedAt,
        patientId: active ? link.patientId : null,
        patientCode: link.patient.patientProfile?.patientCode ?? null,
        // The name is shown only after the patient accepted.
        name: active ? fullName(link.patient) : null,
        nextSession: next ? { scheduledAt: next.scheduledAt, sceneName: next.scene?.name ?? null } : null,
        lastSessionAt: last?.endedAt ?? null,
        completedSessions: counts.find((c) => c.patientId === link.patientId)?._count._all ?? 0,
      };
    }),
  });
});

export const postPatientsRequestsBody = z.object({ patientCode: z.string().trim().regex(/^\d{9}$/, "Patient codes have 9 digits") }).strict();
therapist.post("/patients/requests", requireVerifiedTherapist, async (req: AuthRequest, res) => {
  const { patientCode } = parse(postPatientsRequestsBody, req.body);
  const profile = await prisma.patientProfile.findUnique({ where: { patientCode }, include: { user: { select: { id: true, accountStatus: true } } } });
  if (!profile || profile.user.accountStatus !== "ACTIVE") throw new HttpError(404, "No active patient has this code. Check the code with your patient.", "PATIENT_NOT_FOUND");
  const existing = await prisma.therapistPatientLink.findUnique({ where: { therapistId_patientId: { therapistId: req.user!.sub, patientId: profile.userId } } });
  if (existing?.status === "ACTIVE") throw conflict("This patient is already in your list.", "ALREADY_LINKED");
  if (existing?.status === "PENDING") throw conflict("You already sent this patient a request.", "ALREADY_REQUESTED");
  const link = existing
    ? await prisma.therapistPatientLink.update({ where: { id: existing.id }, data: { status: "PENDING", requestedAt: new Date(), respondedAt: null, endedAt: null } })
    : await prisma.therapistPatientLink.create({ data: { therapistId: req.user!.sub, patientId: profile.userId } });
  const me = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.sub }, select: { firstName: true, lastName: true } });
  await notify(profile.userId, "access.requested", "New access request", `Dr. ${fullName(me)} asked to access your MindWell data.`, "/patient/therapists", { name: fullName(me) });
  await audit(prisma, actorOf(req), { action: "access.requested", entityType: "TherapistPatientLink", entityId: link.id, patientId: profile.userId });
  res.status(201).json({ link: { linkId: link.id, status: link.status, patientCode, requestedAt: link.requestedAt } });
});

therapist.get("/patients/requests/:linkId", async (req: AuthRequest, res) => {
  const link = await prisma.therapistPatientLink.findFirst({
    where: { id: param(req, "linkId"), therapistId: req.user!.sub },
    include: { patient: { select: { firstName: true, lastName: true, patientProfile: { select: { patientCode: true } } } } },
  });
  if (!link) throw notFound("Request");
  res.json({
    link: {
      linkId: link.id, status: link.status, requestedAt: link.requestedAt, respondedAt: link.respondedAt,
      patientCode: link.patient.patientProfile?.patientCode ?? null,
      patientId: link.status === "ACTIVE" ? link.patientId : null,
      name: link.status === "ACTIVE" ? fullName(link.patient) : null,
    },
  });
});

therapist.delete("/patients/requests/:linkId", async (req: AuthRequest, res) => {
  const result = await prisma.therapistPatientLink.updateMany({
    where: { id: param(req, "linkId"), therapistId: req.user!.sub, status: "PENDING" },
    data: { status: "CANCELLED", endedAt: new Date() },
  });
  if (result.count === 0) throw notFound("Pending request");
  res.json({ message: "Request cancelled" });
});

therapist.get("/patients/:patientId", async (req: AuthRequest, res) => {
  const patientId = param(req, "patientId");
  const link = await requireActiveLink(req.user!.sub, patientId);
  await auditView(req, { action: "patient.viewed", entityType: "User", entityId: patientId, patientId });
  const patient = await prisma.user.findUniqueOrThrow({ where: { id: patientId }, select: { id: true, firstName: true, lastName: true, email: true, patientProfile: true } });
  const sessions = await prisma.therapySession.findMany({ where: { therapistId: req.user!.sub, patientId }, orderBy: { scheduledAt: "desc" }, include: sessionInclude });
  const p = patient.patientProfile;
  const shared = p?.shareDataWithTherapist ?? false;
  res.json({
    patient: {
      id: patient.id, name: fullName(patient), email: patient.email, patientCode: p?.patientCode ?? null, linkedSince: link.respondedAt,
      sharesProfile: shared,
      // Profile details only when the patient chose to share them.
      profile: shared ? { gender: p?.gender ?? null, dateOfBirth: isoDay(p?.dateOfBirth ?? null), supportPreferences: p?.supportPreferences ?? [] } : null,
      // Set by the patient for the therapist, so it doesn't depend on sharing the rest of the profile.
      exposurePreferences: p?.exposurePreferences ?? null,
    },
    sessions: sessions.map((s) => serializeSession(s, "THERAPIST")),
  });
});

therapist.delete("/patients/:patientId", async (req: AuthRequest, res) => {
  const patientId = param(req, "patientId");
  const link = await requireActiveLink(req.user!.sub, patientId);
  await endLink(link.id, req.user!.sub, patientId, "Removed by therapist");
  await audit(prisma, actorOf(req), { action: "access.ended", entityType: "TherapistPatientLink", entityId: link.id, patientId });
  res.json({ message: "Patient removed from your list" });
});

/* ----------------------------- patient side ----------------------------- */

const patient = Router();
patient.use(authorize("PATIENT"));

patient.get("/therapists", async (req: AuthRequest, res) => {
  const links = await prisma.therapistPatientLink.findMany({
    where: { patientId: req.user!.sub, status: { in: ["PENDING", "ACTIVE"] } },
    orderBy: [{ status: "desc" }, { requestedAt: "desc" }],
    include: { therapist: { select: { id: true, firstName: true, lastName: true, therapistProfile: { select: { professionalTitle: true, specialization: true, clinicAddress: true, verificationStatus: true } } } } },
  });
  res.json({
    therapists: links.map((link) => ({
      linkId: link.id, status: link.status, requestedAt: link.requestedAt, respondedAt: link.respondedAt,
      therapist: {
        id: link.therapist.id, name: fullName(link.therapist),
        professionalTitle: link.therapist.therapistProfile?.professionalTitle ?? null,
        specialization: link.therapist.therapistProfile?.specialization ?? null,
        clinicAddress: link.therapist.therapistProfile?.clinicAddress ?? null,
        verified: link.therapist.therapistProfile?.verificationStatus === "APPROVED",
      },
    })),
  });
});

export const postRequestsRespondBody = z.object({ accept: z.boolean() }).strict();
patient.post("/requests/:linkId/respond", async (req: AuthRequest, res) => {
  const { accept } = parse(postRequestsRespondBody, req.body);
  const link = await prisma.therapistPatientLink.findFirst({ where: { id: param(req, "linkId"), patientId: req.user!.sub, status: "PENDING" } });
  if (!link) throw notFound("Pending request");
  await prisma.therapistPatientLink.update({ where: { id: link.id }, data: { status: accept ? "ACTIVE" : "DECLINED", respondedAt: new Date() } });
  await audit(prisma, actorOf(req), { action: accept ? "access.granted" : "access.denied", entityType: "TherapistPatientLink", entityId: link.id, patientId: req.user!.sub });
  const me = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.sub }, select: { firstName: true, lastName: true, patientProfile: { select: { patientCode: true } } } });
  await notify(
    link.therapistId, accept ? "access.granted" : "access.denied",
    accept ? "Access granted" : "Access denied",
    accept ? `${fullName(me)} accepted your request.` : `Patient #${me.patientProfile?.patientCode ?? ""} denied your request.`,
    accept ? `/therapist/patients/${req.user!.sub}` : `/therapist/patients/requests/${link.id}`,
    accept ? { name: fullName(me) } : { code: me.patientProfile?.patientCode ?? "" },
  );
  res.json({ message: accept ? "Request accepted" : "Request declined", status: accept ? "ACTIVE" : "DECLINED" });
});

patient.delete("/therapists/:linkId", async (req: AuthRequest, res) => {
  const link = await prisma.therapistPatientLink.findFirst({ where: { id: param(req, "linkId"), patientId: req.user!.sub, status: "ACTIVE" } });
  if (!link) throw notFound("Therapist");
  // Taking the access away in the middle of a session also withdraws the consent for it.
  const running = await prisma.therapySession.findMany({ where: { therapistId: link.therapistId, patientId: link.patientId, status: "IN_PROGRESS" }, select: { id: true } });
  for (const session of running) await endSessionNow(session.id, "CONSENT_WITHDRAWN", actorOf(req));
  await endLink(link.id, link.therapistId, req.user!.sub, "Access removed by patient", running.map((s) => s.id));
  await audit(prisma, actorOf(req), { action: "access.revoked", entityType: "TherapistPatientLink", entityId: link.id, patientId: req.user!.sub });
  const me = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.sub }, select: { firstName: true, lastName: true } });
  await notify(link.therapistId, "access.revoked", "Access removed", `${fullName(me)} removed your access to their data. Their upcoming sessions were cancelled.`, "/therapist/patients", { name: fullName(me) });
  res.json({ message: "Access removed" });
});

/** Ends a relationship: cancels upcoming sessions and open practice tasks, and closes live views of the patient's sessions. */
async function endLink(linkId: string, therapistId: string, patientId: string, reason: string, ended: string[] = []) {
  const open = await prisma.therapySession.findMany({ where: { therapistId, patientId, status: { in: ["SCHEDULED", "IN_PROGRESS"] } }, select: { id: true } });
  await prisma.$transaction([
    prisma.therapistPatientLink.update({ where: { id: linkId }, data: { status: "REVOKED", endedAt: new Date() } }),
    prisma.therapySession.updateMany({
      where: { therapistId, patientId, status: "SCHEDULED" },
      data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: reason, vrPairingCodeHash: null, vrPairingExpiresAt: null, vrStatus: "NOT_CONNECTED", vrTokenVersion: { increment: 1 } },
    }),
    prisma.homeworkTask.updateMany({ where: { therapistId, patientId, status: { in: ["ASSIGNED", "IN_PROGRESS"] } }, data: { status: "CANCELLED", cancelledAt: new Date() } }),
    prisma.exposureRecommendation.updateMany({ where: { therapistId, patientId, status: "PENDING" }, data: { status: "SUPERSEDED" } }),
  ]);
  for (const id of [...ended, ...open.map((s) => s.id)]) publish(id, { type: "access.revoked" });
}

router.use("/therapist", therapist);
router.use("/patient", patient);
export default router;
