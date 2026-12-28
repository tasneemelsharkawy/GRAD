import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { notFound, param, parse } from "../lib/http.js";
import { requirePermission } from "../lib/permissions.js";
import { authenticate, type AuthRequest } from "../middleware/auth.middleware.js";
import { ensurePatientCode } from "../controllers/auth.controller.js";
import { actorOf, audit } from "../services/audit.js";
import { DATA_REQUEST_KINDS, exportPatient, openDataRequest } from "../services/dataRequests.js";
import { codeLimiter, confirmPassword } from "./twoFactor.routes.js";

/* The patient's own data: a copy to take away, and requests that a person decides. Administrators answer them in admin.routes.ts. */
const router = Router();
router.use(authenticate);

const forPatient = { id: true, kind: true, status: true, note: true, answer: true, createdAt: true, dueAt: true, closedAt: true } as const;

export const postPatientDataExportBody = z.object({ password: z.string().min(1, "Enter your current password").max(200) }).strict();
/* The password again: the file holds everything, and somebody else may be sitting at an open computer. */
router.post("/patient/data/export", requirePermission("data:own"), codeLimiter, async (req: AuthRequest, res) => {
  const { password } = parse(postPatientDataExportBody, req.body);
  await confirmPassword(req, password);
  const copy = await exportPatient(req.user!.sub);
  await audit(prisma, actorOf(req), { action: "data.exported", entityType: "User", entityId: req.user!.sub, patientId: req.user!.sub });
  res.setHeader("Cache-Control", "private, no-store");
  res.json(copy);
});

router.get("/patient/data/requests", requirePermission("data:own"), async (req: AuthRequest, res) => {
  res.json({ requests: await prisma.dataRequest.findMany({ where: { userId: req.user!.sub }, orderBy: { createdAt: "desc" }, take: 100, select: forPatient }) });
});

export const postPatientDataRequestsBody = z.object({ kind: z.enum(DATA_REQUEST_KINDS), note: z.string().trim().max(2000).optional() }).strict()
  .refine((v) => v.kind === "DELETION" || (v.note && v.note.length >= 5), { message: "Write what it is about", path: ["note"] });
router.post("/patient/data/requests", requirePermission("data:own"), async (req: AuthRequest, res) => {
  const { kind, note } = parse(postPatientDataRequestsBody, req.body);
  const { id } = await openDataRequest(actorOf(req), { userId: req.user!.sub, patientCode: await ensurePatientCode(req.user!.sub) }, kind, note);
  res.status(201).json({ request: await prisma.dataRequest.findUniqueOrThrow({ where: { id }, select: forPatient }) });
});

router.post("/patient/data/requests/:id/cancel", requirePermission("data:own"), async (req: AuthRequest, res) => {
  const id = param(req, "id");
  const { count } = await prisma.dataRequest.updateMany({ where: { id, userId: req.user!.sub, status: "OPEN" }, data: { status: "CANCELLED", openKey: null, closedAt: new Date() } });
  if (!count) throw notFound("Open request");
  await audit(prisma, actorOf(req), { action: "data.cancelled", entityType: "DataRequest", entityId: id, patientId: req.user!.sub });
  res.json({ ok: true });
});

export default router;
