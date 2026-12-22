import { prisma } from "../lib/prisma.js";
import { recordEvent } from "./events.js";
import { notify } from "./notify.js";

/*
 * Sessions that were started and never closed have no results, report or recommendation. They are not closed
 * automatically, because only the therapist can say how a session ended: they are flagged, and the therapist is asked.
 */
const AFTER_PLAN_MS = 60 * 60_000;
const SILENT_MS = 30 * 60_000;

export async function flagUnfinishedSessions() {
  const now = Date.now();
  const open = await prisma.therapySession.findMany({
    where: { status: "IN_PROGRESS", needsReviewAt: null, startedAt: { lt: new Date(now - AFTER_PLAN_MS) }, OR: [{ vrLastSeenAt: null }, { vrLastSeenAt: { lt: new Date(now - SILENT_MS) } }] },
    select: { id: true, therapistId: true, patientId: true, startedAt: true, plannedMinutes: true, patient: { select: { firstName: true, lastName: true } } },
  });
  for (const s of open) {
    if (now < s.startedAt!.getTime() + s.plannedMinutes * 60_000 + AFTER_PLAN_MS) continue;
    const { count } = await prisma.therapySession.updateMany({ where: { id: s.id, status: "IN_PROGRESS", needsReviewAt: null }, data: { needsReviewAt: new Date() } });
    if (!count) continue;
    await recordEvent(s.id, "SYSTEM", "session.unfinished");
    const name = `${s.patient.firstName} ${s.patient.lastName}`;
    const link = await prisma.therapistPatientLink.findUnique({ where: { therapistId_patientId: { therapistId: s.therapistId, patientId: s.patientId } }, select: { status: true } });
    if (link?.status === "ACTIVE") await notify(s.therapistId, "session.unfinished", "Session still open", `The session with ${name} was never closed. Complete it to save its results.`, `/therapist/sessions/${s.id}`, { name });
  }
}

/** When a flagged session really ended: the last sign of its headset, or else its planned end. */
export async function realEnd(session: { id: string; startedAt: Date | null; plannedMinutes: number }) {
  const last = await prisma.sessionEvent.findFirst({ where: { sessionId: session.id, source: "VR_CLIENT", createdAt: { gte: session.startedAt! } }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
  return last?.createdAt ?? new Date(Math.min(Date.now(), session.startedAt!.getTime() + session.plannedMinutes * 60_000));
}
