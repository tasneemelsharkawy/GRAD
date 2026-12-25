import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { notFound, param, parse } from "../lib/http.js";
import { requirePermission } from "../lib/permissions.js";
import { authenticate, type AuthRequest } from "../middleware/auth.middleware.js";
import { requireActiveLink } from "../services/access.js";
import { actorOf, audit } from "../services/audit.js";
import { flagInclude, serializeFlag } from "../services/safetyReview.js";

/* What the therapist should look at before the next session, and help for a patient in great distress. */
const router = Router();
router.use(authenticate);

export const getSafetyFlagsQuery = z.object({ patientId: z.string().uuid().optional() });
/* Flags that nobody looked at yet: of all patients, or of one. */
router.get("/therapist/safety-flags", requirePermission("safety:review"), async (req: AuthRequest, res) => {
  const { patientId } = parse(getSafetyFlagsQuery, req.query);
  const therapistId = req.user!.sub;
  if (patientId) await requireActiveLink(therapistId, patientId);
  const links = await prisma.therapistPatientLink.findMany({ where: { therapistId, status: "ACTIVE", ...(patientId ? { patientId } : {}) }, select: { patientId: true } });
  const flags = await prisma.safetyFlag.findMany({ where: { therapistId, patientId: { in: links.map((l) => l.patientId) }, acknowledgedAt: null }, orderBy: { createdAt: "desc" }, take: 50, include: flagInclude });
  res.json({ flags: flags.map(serializeFlag) });
});

export const postSafetyFlagsAcknowledgeBody = z.object({ note: z.string().trim().max(1000).optional() }).strict();
router.post("/therapist/safety-flags/:id/acknowledge", requirePermission("safety:review"), async (req: AuthRequest, res) => {
  const { note } = parse(postSafetyFlagsAcknowledgeBody, req.body ?? {});
  const flag = await prisma.safetyFlag.findFirst({ where: { id: param(req, "id"), therapistId: req.user!.sub } });
  if (!flag) throw notFound("Flag");
  await requireActiveLink(req.user!.sub, flag.patientId);
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.safetyFlag.updateMany({ where: { id: flag.id, acknowledgedAt: null }, data: { acknowledgedAt: new Date(), acknowledgedNote: note || null } });
    if (count) await audit(tx, actorOf(req), { action: "safety.reviewed", entityType: "TherapySession", entityId: flag.sessionId, patientId: flag.patientId, reason: note || null });
  });
  res.json({ ok: true });
});

/* The help card stays until the patient closes it, or for a week. The number itself is not sent: it isn't a verdict. */
router.get("/patient/crisis", requirePermission("crisis:see"), async (req: AuthRequest, res) => {
  const notice = await prisma.crisisNotice.findFirst({ where: { patientId: req.user!.sub, dismissedAt: null, createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) } }, orderBy: { createdAt: "desc" }, select: { id: true, createdAt: true } });
  res.json({ notice });
});
export const postPatientCrisisDismissBody = z.object({}).strict();
router.post("/patient/crisis/:id/dismiss", requirePermission("crisis:see"), async (req: AuthRequest, res) => {
  parse(postPatientCrisisDismissBody, req.body ?? {});
  const notice = await prisma.crisisNotice.findFirst({ where: { id: param(req, "id"), patientId: req.user!.sub } });
  if (!notice) throw notFound("Notice");
  // Older notices go with it, so closing the card really closes it.
  await prisma.crisisNotice.updateMany({ where: { patientId: req.user!.sub, dismissedAt: null, createdAt: { lte: notice.createdAt } }, data: { dismissedAt: new Date() } });
  await audit(prisma, actorOf(req), { action: "crisis.help_closed", entityType: "CrisisNotice", entityId: notice.id, patientId: req.user!.sub });
  res.json({ ok: true });
});

export default router;
