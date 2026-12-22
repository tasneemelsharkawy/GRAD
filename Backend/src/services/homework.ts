import type { HomeworkTask } from "../generated/prisma/client.js";

export const serializeHomework = (h: HomeworkTask & { therapist?: { firstName: string; lastName: string } }) => ({
  id: h.id, patientId: h.patientId, sessionId: h.sessionId, category: h.category, title: h.title, instructions: h.instructions, dueAt: h.dueAt, status: h.status,
  overdue: h.dueAt != null && h.dueAt < new Date() && (h.status === "ASSIGNED" || h.status === "IN_PROGRESS"),
  expectation: h.expectation, preSuds: h.preSuds, startedAt: h.startedAt, actualOutcome: h.actualOutcome, postSuds: h.postSuds, completedAt: h.completedAt, createdAt: h.createdAt,
  ...(h.therapist ? { therapistName: `${h.therapist.firstName} ${h.therapist.lastName}` } : {}),
});
