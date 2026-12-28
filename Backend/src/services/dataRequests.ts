import { Prisma } from "../generated/prisma/client.js";
import type { DataRequestKind } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import { conflict, notFound } from "../lib/http.js";
import { addWorkingDays, isoDay } from "../lib/dates.js";
import { sendDataDeletedEmail } from "../utils/mailer.js";
import { audit, type Actor } from "./audit.js";
import { json } from "./clinical.js";
import { adminIds } from "./license.js";
import { notify } from "./notify.js";
import { publish } from "./sessionHub.js";

/*
 * What patients can ask for about their own data, and the register of it (docs/DATA_PROTECTION.md). A copy they can take
 * themselves. Everything else is decided by a person, because the law may ask for some records to be kept.
 */
export const DATA_REQUEST_KINDS = ["COPY", "CORRECTION", "DELETION", "RESTRICTION"] as const;
/** The answer that the privacy policy promises. */
const ANSWER_WORKING_DAYS = 6;

export async function openDataRequest(actor: Actor, patient: { userId: string; patientCode: string }, kind: DataRequestKind, note?: string) {
  const onBehalf = actor.role === "ADMIN";
  const request = await prisma.$transaction(async (tx) => {
    const created = await tx.dataRequest.create({ data: { userId: patient.userId, patientCode: patient.patientCode, kind, openKey: `${patient.userId}:${kind}`, note: note || null, dueAt: addWorkingDays(new Date(), ANSWER_WORKING_DAYS), receivedById: onBehalf ? actor.id : null } });
    await audit(tx, actor, { action: "data.requested", entityType: "DataRequest", entityId: created.id, patientId: patient.userId, metadata: { kind } });
    return created;
  }).catch((error: unknown) => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw conflict("There is already an open request of this kind.", "ALREADY_REQUESTED");
    throw error;
  });
  if (!onBehalf) for (const id of await adminIds()) await notify(id, "data.requested", "A patient's request about their data", `Patient #${patient.patientCode} sent a request about their data. Answer it by ${isoDay(request.dueAt)}.`, "/admin/requests", { code: patient.patientCode, day: isoDay(request.dueAt)! });
  return request;
}

/** Closes a request. For a deletion that is granted, everything about the patient goes first. */
export async function closeDataRequest(actor: Actor, id: string, decision: "COMPLETED" | "REFUSED", answer: string) {
  const request = await prisma.dataRequest.findUnique({ where: { id } });
  if (!request) throw notFound("Request");
  if (request.status !== "OPEN") throw conflict("This request is already closed.", "INVALID_STATUS");
  const close = async (tx: Prisma.TransactionClient, extra: Prisma.DataRequestUpdateManyMutationInput = {}) => {
    const { count } = await tx.dataRequest.updateMany({ where: { id, status: "OPEN" }, data: { status: decision, openKey: null, answer, closedAt: new Date(), closedById: actor.id, ...extra } });
    if (!count) throw conflict("This request is already closed.", "INVALID_STATUS");
    await audit(tx, actor, { action: decision === "COMPLETED" ? "data.completed" : "data.refused", entityType: "DataRequest", entityId: id, patientId: request.userId, metadata: { kind: request.kind } });
  };
  if (request.kind === "DELETION" && decision === "COMPLETED") {
    if (!request.userId) throw notFound("Patient");
    await erasePatient(actor, request.userId, (tx) => close(tx, { note: null }));
    return;
  }
  await prisma.$transaction((tx) => close(tx));
  if (request.userId) await notify(request.userId, decision === "COMPLETED" ? "data.completed" : "data.refused", decision === "COMPLETED" ? "Your request is done" : "Your request was not carried out", `Read the answer under Your data: ${answer}`, "/patient/data", { answer });
}

/** The headset may send what it still had for 15 minutes after a session, and needs an answer that sends it to its calm state. */
const SETTLE_MS = 15 * 60_000;

/**
 * Deletes a patient and everything that belongs to them. It can't be undone. What stays: the audit trail, which holds ids and no
 * name, this request in the register, and the backups until they are replaced.
 */
async function erasePatient(actor: Actor, userId: string, alsoDo: (tx: Prisma.TransactionClient) => Promise<void>) {
  const user = await prisma.user.findFirst({ where: { id: userId, role: "PATIENT" }, select: { email: true, firstName: true, lastName: true, patientProfile: { select: { patientCode: true } } } });
  if (!user) throw notFound("Patient");
  const justNow = new Date(Date.now() - SETTLE_MS);
  const busy = await prisma.therapySession.count({ where: { patientId: userId, OR: [{ status: "IN_PROGRESS" }, { status: "SCHEDULED", vrStatus: "CONNECTED" }, { endedAt: { gt: justNow } }, { endReason: { not: null }, cancelledAt: { gt: justNow } }] } });
  if (busy) throw conflict("This patient is in a session, or was a few minutes ago. Try again 15 minutes after it has ended.", "SESSION_RUNNING");

  const sessions = await prisma.$transaction(async (tx) => {
    const where = { patientId: userId };
    const own = await tx.therapySession.findMany({ where, select: { id: true } });
    const ids = own.map((s) => s.id);
    // Other people's notifications name the patient. They are found by the link to the patient or a session, or by the name.
    const therapists = (await tx.therapistPatientLink.findMany({ where, select: { therapistId: true } })).map((l) => l.therapistId);
    const named = [{ params: { path: ["name"], equals: `${user.firstName} ${user.lastName}` } }, { params: { path: ["code"], equals: user.patientProfile?.patientCode ?? "-" } }];
    await tx.notification.deleteMany({ where: { userId: { in: therapists }, OR: [...named, { link: { contains: userId } }, { link: { in: ids.map((id) => `/therapist/sessions/${id}`) } }] } });
    await tx.safetyFlag.deleteMany({ where });
    await tx.sceneSuggestionDecision.deleteMany({ where });
    await tx.exposureRecommendation.deleteMany({ where });
    await tx.homeworkTask.deleteMany({ where });
    await tx.fearProfile.deleteMany({ where });
    await tx.stageGateRule.deleteMany({ where });
    await tx.therapySession.deleteMany({ where }); // with their events, commands and reports
    await tx.therapistPatientLink.deleteMany({ where });
    await tx.contactMessage.deleteMany({ where: { OR: [{ userId }, { email: { equals: user.email, mode: "insensitive" } }] } });
    // Other open requests can't be answered any more. What the patient wrote in them goes too.
    await tx.dataRequest.updateMany({ where: { userId }, data: { note: null, answer: null } });
    await alsoDo(tx);
    await tx.dataRequest.updateMany({ where: { userId, status: "OPEN" }, data: { status: "CANCELLED", openKey: null, closedAt: new Date() } });
    await audit(tx, actor, { action: "data.erased", entityType: "User", entityId: userId, patientId: userId, metadata: json({ sessions: ids.length }) });
    await tx.user.delete({ where: { id: userId } }); // with the profile, consents, notifications and codes
    return ids;
  }, { timeout: 60_000 });
  for (const id of sessions) publish(id, { type: "access.revoked" });
  void sendDataDeletedEmail(user.email);
}

/**
 * The patient's own copy, in a form other programs can read. It holds what they gave, what the headset measured and who looked
 * at their record. What their therapist wrote is named but not included: a person decides about that after a request.
 */
export async function exportPatient(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { patientProfile: true, consents: { orderBy: { givenAt: "asc" } } } });
  const where = { patientId: userId };
  const therapist = { select: { firstName: true, lastName: true } } as const;
  const nameOf = (u: { firstName: string; lastName: string }) => `${u.firstName} ${u.lastName}`;
  const [links, sessions, homework, notifications, messages, requests, trail] = await Promise.all([
    prisma.therapistPatientLink.findMany({ where, orderBy: { requestedAt: "asc" }, include: { therapist } }),
    prisma.therapySession.findMany({ where, orderBy: { scheduledAt: "asc" }, include: { therapist, scene: { select: { name: true } }, events: { where: { source: "VR_CLIENT" }, orderBy: { createdAt: "asc" }, select: { type: true, payload: true, createdAt: true } } } }),
    prisma.homeworkTask.findMany({ where, orderBy: { createdAt: "asc" }, include: { therapist } }),
    prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: "asc" }, select: { title: true, body: true, createdAt: true, readAt: true } }),
    prisma.contactMessage.findMany({ where: { userId }, orderBy: { createdAt: "asc" }, select: { topic: true, message: true, createdAt: true } }),
    prisma.dataRequest.findMany({ where: { userId }, orderBy: { createdAt: "asc" }, select: { kind: true, status: true, note: true, answer: true, createdAt: true, dueAt: true, closedAt: true } }),
    prisma.auditLog.findMany({ where: { OR: [{ patientId: userId }, { actorId: userId }] }, orderBy: { createdAt: "asc" }, select: { action: true, actorId: true, actorRole: true, createdAt: true, ip: true } }),
  ]);
  const p = user.patientProfile;
  return {
    createdAt: new Date(),
    notIncluded: "Your therapist's private notes, goals, observations, fear profile, recommendations and reports are not in this file. To ask for them, send a request for a copy under Your data.",
    account: { firstName: user.firstName, lastName: user.lastName, email: user.email, phone: user.phone, createdAt: user.createdAt, emailVerifiedAt: user.emailVerifiedAt },
    profile: p && { patientCode: p.patientCode, gender: p.gender, dateOfBirth: isoDay(p.dateOfBirth), supportPreferences: p.supportPreferences, shareDataWithTherapist: p.shareDataWithTherapist, exposurePreferences: p.exposurePreferences },
    consents: user.consents.map(({ kind, version, language, givenAt }) => ({ kind, version, language, givenAt })),
    therapists: links.map((l) => ({ name: nameOf(l.therapist), status: l.status, requestedAt: l.requestedAt, respondedAt: l.respondedAt, endedAt: l.endedAt })),
    sessions: sessions.map((s) => ({
      therapist: nameOf(s.therapist), scene: s.scene?.name ?? null, status: s.status, scheduledAt: s.scheduledAt, plannedMinutes: s.plannedMinutes, startedAt: s.startedAt, endedAt: s.endedAt, cancelledAt: s.cancelledAt, endReason: s.endReason,
      settings: s.sceneConfig, anxietyBefore: s.anxietyBefore, anxietyPeak: s.anxietyPeak, anxietyAfter: s.anxietyAfter, results: s.exposureSummary,
      feedback: s.feedbackAt ? { pace: s.feedbackPace, note: s.feedbackNote, at: s.feedbackAt } : null, headsetEvents: s.events, headsetEventsDeletedAt: s.telemetryPurgedAt,
    })),
    homework: homework.map((h) => ({ therapist: nameOf(h.therapist), category: h.category, title: h.title, instructions: h.instructions, status: h.status, dueAt: h.dueAt, expectation: h.expectation, preSuds: h.preSuds, startedAt: h.startedAt, actualOutcome: h.actualOutcome, postSuds: h.postSuds, completedAt: h.completedAt, createdAt: h.createdAt })),
    notifications, supportMessages: messages, dataRequests: requests,
    // Who did what with the record. The address is shown only for what the patient did themselves.
    accessLog: trail.map((e) => ({ action: e.action, by: e.actorId === userId ? "YOU" : e.actorRole, at: e.createdAt, ...(e.actorId === userId ? { ip: e.ip } : {}) })),
  };
}
