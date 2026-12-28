import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { HttpError, conflict, defined, notFound, param, parse } from "../lib/http.js";
import { requirePermission } from "../lib/permissions.js";
import { authenticate, type AuthRequest } from "../middleware/auth.middleware.js";
import { requireValidLicense, requireVerifiedTherapist } from "../middleware/therapist.middleware.js";
import { requireActiveLink } from "../services/access.js";
import { actorOf, audit } from "../services/audit.js";
import { serializeHomework } from "../services/homework.js";
import { noteRating } from "../services/crisis.js";
import { notify } from "../services/notify.js";

/* Practice between sessions: the therapist assigns it, the patient rates distress before and after. */
const router = Router();
router.use(authenticate);

const suds = z.number().int().min(0).max(100);
const dueAt = z.string().datetime({ offset: true, message: "Choose a valid date and time" }).transform((v) => new Date(v)).nullable();
const fields = {
  category: z.enum(["REAL_WORLD", "BREATHING", "GROUNDING"]),
  title: z.string().trim().min(3).max(120),
  instructions: z.string().trim().min(5).max(3000),
};
const inFuture = (date: Date | null | undefined) => { if (date && date < new Date()) throw new HttpError(400, "Choose a deadline in the future", "VALIDATION_ERROR"); };
const nameOf = async (id: string) => { const u = await prisma.user.findUniqueOrThrow({ where: { id }, select: { firstName: true, lastName: true } }); return `${u.firstName} ${u.lastName}`; };

/* ---------------------------------- therapist ---------------------------------- */

export const postPatientsHomeworkBody = z.object({ ...fields, dueAt: dueAt.optional(), sessionId: z.string().uuid().optional() }).strict();
router.post("/therapist/patients/:patientId/homework", requirePermission("homework:assign"), requireVerifiedTherapist, requireValidLicense, async (req: AuthRequest, res) => {
  const patientId = param(req, "patientId");
  const therapistId = req.user!.sub;
  await requireActiveLink(therapistId, patientId);
  const input = parse(postPatientsHomeworkBody, req.body);
  inFuture(input.dueAt);
  if (input.sessionId && !(await prisma.therapySession.findFirst({ where: { id: input.sessionId, therapistId, patientId }, select: { id: true } }))) throw notFound("Session");
  const task = await prisma.$transaction(async (tx) => {
    const created = await tx.homeworkTask.create({ data: { therapistId, patientId, category: input.category, title: input.title, instructions: input.instructions, dueAt: input.dueAt ?? null, sessionId: input.sessionId ?? null } });
    await audit(tx, actorOf(req), { action: "homework.assigned", entityType: "HomeworkTask", entityId: created.id, patientId, metadata: { category: created.category } });
    return created;
  });
  const therapist = await nameOf(therapistId);
  await notify(patientId, "homework.assigned", "New practice task", `${therapist} gave you a practice task: ${task.title}.`, `/patient/homework/${task.id}`, { name: therapist, title: task.title });
  res.status(201).json({ task: serializeHomework(task) });
});

async function loadAssigned(req: AuthRequest) {
  const task = await prisma.homeworkTask.findFirst({ where: { id: param(req, "id"), therapistId: req.user!.sub } });
  if (!task) throw notFound("Task");
  await requireActiveLink(req.user!.sub, task.patientId);
  return task;
}
export const patchHomeworkBody = z.object({ category: fields.category.optional(), title: fields.title.optional(), instructions: fields.instructions.optional(), dueAt: dueAt.optional() }).strict();
router.patch("/therapist/homework/:id", requirePermission("homework:assign"), requireVerifiedTherapist, async (req: AuthRequest, res) => {
  const task = await loadAssigned(req);
  const input = parse(patchHomeworkBody, req.body);
  if (input.dueAt?.getTime() !== task.dueAt?.getTime()) inFuture(input.dueAt);
  const updated = await prisma.$transaction(async (tx) => {
    // Once the patient started, the task they are answering must not change under them.
    const changed = await tx.homeworkTask.updateMany({ where: { id: task.id, status: "ASSIGNED" }, data: defined(input) });
    if (!changed.count) throw conflict("This task was already started, so it can't be changed.", "INVALID_STATUS");
    await audit(tx, actorOf(req), { action: "homework.updated", entityType: "HomeworkTask", entityId: task.id, patientId: task.patientId, metadata: { fields: Object.keys(input) } });
    return tx.homeworkTask.findUniqueOrThrow({ where: { id: task.id } });
  });
  res.json({ task: serializeHomework(updated) });
});
router.post("/therapist/homework/:id/cancel", requirePermission("homework:assign"), requireVerifiedTherapist, async (req: AuthRequest, res) => {
  const task = await loadAssigned(req);
  await prisma.$transaction(async (tx) => {
    const changed = await tx.homeworkTask.updateMany({ where: { id: task.id, status: { in: ["ASSIGNED", "IN_PROGRESS"] } }, data: { status: "CANCELLED", cancelledAt: new Date() } });
    if (!changed.count) throw conflict("This task is already finished.", "INVALID_STATUS");
    await audit(tx, actorOf(req), { action: "homework.cancelled", entityType: "HomeworkTask", entityId: task.id, patientId: task.patientId });
  });
  await notify(task.patientId, "homework.cancelled", "Practice task cancelled", `You no longer need to do: ${task.title}.`, "/patient/homework", { title: task.title });
  res.json({ ok: true });
});

/* ----------------------------------- patient ----------------------------------- */

const withTherapist = { therapist: { select: { firstName: true, lastName: true } } } as const;

router.get("/patient/homework", requirePermission("homework:perform"), async (req: AuthRequest, res) => {
  const tasks = await prisma.homeworkTask.findMany({ where: { patientId: req.user!.sub }, orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }], include: withTherapist });
  res.json({ tasks: tasks.map((t) => serializeHomework(t)) });
});

async function loadOwnTask(req: AuthRequest) {
  const task = await prisma.homeworkTask.findFirst({ where: { id: param(req, "id"), patientId: req.user!.sub }, include: withTherapist });
  if (!task) throw notFound("Task");
  return task;
}
router.get("/patient/homework/:id", requirePermission("homework:perform"), async (req: AuthRequest, res) => {
  res.json({ task: serializeHomework(await loadOwnTask(req)) });
});

export const postHomeworkStartBody = z.object({ preSuds: suds, expectation: z.string().trim().max(1000).optional() }).strict();
/* Before the practice: how hard it feels now, and what the patient expects to happen. */
router.post("/patient/homework/:id/start", requirePermission("homework:perform"), async (req: AuthRequest, res) => {
  const task = await loadOwnTask(req);
  const input = parse(postHomeworkStartBody, req.body);
  const updated = await prisma.$transaction(async (tx) => {
    const changed = await tx.homeworkTask.updateMany({ where: { id: task.id, status: "ASSIGNED" }, data: { status: "IN_PROGRESS", preSuds: input.preSuds, expectation: input.expectation || null, startedAt: new Date() } });
    if (!changed.count) throw conflict("This task was already started or is closed.", "INVALID_STATUS");
    await audit(tx, actorOf(req), { action: "homework.started", entityType: "HomeworkTask", entityId: task.id, patientId: task.patientId });
    return tx.homeworkTask.findUniqueOrThrow({ where: { id: task.id }, include: withTherapist });
  });
  await noteRating({ patientId: task.patientId, therapistId: task.therapistId, source: "HOMEWORK", sourceId: task.id, value: input.preSuds });
  res.json({ task: serializeHomework(updated) });
});

export const postHomeworkCompleteBody = z.object({ postSuds: suds, actualOutcome: z.string().trim().max(2000).optional() }).strict();
/* After it: how hard it feels, and what really happened. */
router.post("/patient/homework/:id/complete", requirePermission("homework:perform"), async (req: AuthRequest, res) => {
  const task = await loadOwnTask(req);
  const input = parse(postHomeworkCompleteBody, req.body);
  const updated = await prisma.$transaction(async (tx) => {
    const changed = await tx.homeworkTask.updateMany({ where: { id: task.id, status: "IN_PROGRESS" }, data: { status: "COMPLETED", postSuds: input.postSuds, actualOutcome: input.actualOutcome || null, completedAt: new Date() } });
    if (!changed.count) throw conflict("Start this task before you finish it.", "INVALID_STATUS");
    await audit(tx, actorOf(req), { action: "homework.completed", entityType: "HomeworkTask", entityId: task.id, patientId: task.patientId });
    return tx.homeworkTask.findUniqueOrThrow({ where: { id: task.id }, include: withTherapist });
  });
  await noteRating({ patientId: task.patientId, therapistId: task.therapistId, source: "HOMEWORK", sourceId: task.id, value: input.postSuds });
  const me = await nameOf(req.user!.sub);
  await notify(task.therapistId, "homework.completed", "Practice task completed", `${me} completed: ${task.title}.`, `/therapist/patients/${task.patientId}/progress`, { name: me, title: task.title });
  res.json({ task: serializeHomework(updated) });
});

export default router;
