import { prisma } from "../lib/prisma.js";
import type { Prisma } from "../generated/prisma/client.js";
import { hasActiveLink } from "./access.js";
import { SYSTEM_ACTOR, audit } from "./audit.js";
import { gateRuleFor } from "./clinical.js";
import type { Text } from "./gate.js";
import { notify } from "./notify.js";

/*
 * After every session a job asks: did something happen that the therapist should look at before the next one? Very high
 * distress, a stop, or a lost connection. It only flags. It never judges the patient and never blocks a session.
 */
export type SafetyReason = Text & { code: "PEAK_SUDS" | "STOP" | "CONSENT" | "DISCONNECT" };

/** Sessions that ended longer ago, for example before this job existed, are not flagged in hindsight. */
const LOOK_BACK_MS = 7 * 86_400_000;

export function safetyReasons(session: { endReason: string | null }, events: { type: string; payload: unknown }[], maxPeakSuds: number): SafetyReason[] {
  const count = (...types: string[]) => events.filter((e) => types.includes(e.type)).length;
  const ratings = events.filter((e) => e.type === "vr.suds.reported").map((e) => Number((e.payload as { suds?: unknown } | null)?.suds)).filter(Number.isFinite);
  const peak = Math.max(-1, ...ratings);
  const stops = count("vr.patient.stop_requested"), headset = count("vr.connection_lost"), therapist = count("therapist.disconnected");
  return [
    ...(peak > maxPeakSuds ? [{ code: "PEAK_SUDS" as const, text: "Distress reached {peak}, above this patient's limit of {limit}.", params: { peak, limit: maxPeakSuds } }] : []),
    ...(stops ? [{ code: "STOP" as const, text: "The patient asked to stop. Times: {count}.", params: { count: stops } }] : []),
    ...(session.endReason === "KILL_SWITCH" ? [{ code: "STOP" as const, text: "The session ended with the emergency stop." }] : []),
    ...(session.endReason === "CONSENT_WITHDRAWN" ? [{ code: "CONSENT" as const, text: "The patient withdrew consent during the session." }] : []),
    ...(headset ? [{ code: "DISCONNECT" as const, text: "The headset lost its connection. Times: {count}.", params: { count: headset } }] : []),
    ...(therapist ? [{ code: "DISCONNECT" as const, text: "The therapist's page lost its connection. Times: {count}.", params: { count: therapist } }] : []),
  ];
}

export async function reviewFinishedSessions() {
  const due = { status: "COMPLETED" as const, safetyReviewedAt: null, telemetryPurgedAt: null, endedAt: { gte: new Date(Date.now() - LOOK_BACK_MS) } };
  const sessions = await prisma.therapySession.findMany({
    where: due, take: 100, orderBy: { endedAt: "asc" },
    select: { id: true, therapistId: true, patientId: true, endReason: true, startedAt: true, endedAt: true, patient: { select: { firstName: true, lastName: true } }, safetyFlag: true },
  });
  for (const s of sessions) {
    // Marked first: of several API instances one does the work, and data that arrives meanwhile asks for a new review.
    const { count } = await prisma.therapySession.updateMany({ where: { id: s.id, safetyReviewedAt: null }, data: { safetyReviewedAt: new Date() } });
    if (!count) continue;
    const rows = await prisma.sessionEvent.findMany({ where: { sessionId: s.id, type: { in: ["vr.suds.reported", "vr.patient.stop_requested", "vr.connection_lost", "therapist.disconnected", "session.unfinished"] } }, select: { type: true, payload: true, createdAt: true } });
    // Taking the headset off before the start or after the end is normal. In a session nobody closed, the end is only a guess.
    const unfinished = rows.some((e) => e.type === "session.unfinished");
    const events = rows.filter((e) => e.type.startsWith("vr.suds") || e.type.startsWith("vr.patient") || unfinished || (e.createdAt >= s.startedAt! && e.createdAt <= s.endedAt!));
    const reasons = safetyReasons(s, events, (await gateRuleFor(s.therapistId, s.patientId)).maxPeakSuds);
    if (!reasons.length || JSON.stringify(reasons) === JSON.stringify(s.safetyFlag?.reasons)) continue;
    const data = { reasons: reasons as unknown as Prisma.InputJsonValue, acknowledgedAt: null, acknowledgedNote: null };
    const flag = await prisma.$transaction(async (tx) => {
      const saved = await tx.safetyFlag.upsert({ where: { sessionId: s.id }, create: { sessionId: s.id, therapistId: s.therapistId, patientId: s.patientId, ...data }, update: data });
      await audit(tx, SYSTEM_ACTOR, { action: "safety.flagged", entityType: "TherapySession", entityId: s.id, patientId: s.patientId, metadata: { codes: reasons.map((r) => r.code) } });
      return saved;
    });
    const name = `${s.patient.firstName} ${s.patient.lastName}`;
    if (flag && await hasActiveLink(s.therapistId, s.patientId)) await notify(s.therapistId, "safety.flagged", "Session to look at", `Something happened in the session with ${name} that you should look at before the next one.`, `/therapist/sessions/${s.id}`, { name });
  }
}

export const serializeFlag = (f: { id: string; sessionId: string; reasons: unknown; acknowledgedAt: Date | null; acknowledgedNote: string | null; createdAt: Date; patientId: string; session: { endedAt: Date | null; scene: { slug: string; name: string } | null }; patient: { firstName: string; lastName: string } }) => ({
  id: f.id, sessionId: f.sessionId, reasons: f.reasons as SafetyReason[], endedAt: f.session.endedAt, scene: f.session.scene, patient: { id: f.patientId, name: `${f.patient.firstName} ${f.patient.lastName}` },
  acknowledgedAt: f.acknowledgedAt, acknowledgedNote: f.acknowledgedNote, createdAt: f.createdAt,
});
export const flagInclude = { session: { select: { endedAt: true, scene: { select: { slug: true, name: true } } } }, patient: { select: { firstName: true, lastName: true } } } as const;
