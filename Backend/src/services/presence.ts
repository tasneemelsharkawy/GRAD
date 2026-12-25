import { prisma } from "../lib/prisma.js";
import { log } from "../lib/logger.js";
import { recordEvent } from "./events.js";
import { publish } from "./sessionHub.js";

/*
 * Is the therapist watching a running session?
 *
 * The therapist's page answers every keep-alive of its live stream with POST /sessions/:id/presence. Writing to the
 * stream is no proof: when a network drops without a word, the server can go on writing for minutes. After 30 seconds
 * without an answer the session is THERAPIST_DISCONNECTED: harder changes that are still waiting are held back
 * (services/commands.ts) and the headset is told with its next heartbeat, so that it can warn the patient.
 */
export const THERAPIST_TIMEOUT_MS = 30_000;
export const ALERT_AFTER_MS = 30_000;

type PresenceFields = { status: string; therapistSeenAt: Date | null; therapistDisconnectedAt: Date | null };

/** Worked out from the server's own clock, so it is right even before the next sweep. */
export const therapistAway = (s: PresenceFields) =>
  s.status === "IN_PROGRESS" && (s.therapistDisconnectedAt != null || (s.therapistSeenAt != null && Date.now() - s.therapistSeenAt.getTime() > THERAPIST_TIMEOUT_MS));

/** A sign of the therapist. Ends an interruption, if there was one. */
export async function therapistSeen(sessionId: string) {
  await prisma.therapySession.updateMany({ where: { id: sessionId, status: "IN_PROGRESS" }, data: { therapistSeenAt: new Date() } });
  const { count } = await prisma.therapySession.updateMany({ where: { id: sessionId, status: "IN_PROGRESS", therapistDisconnectedAt: { not: null } }, data: { therapistDisconnectedAt: null, therapistAlertedAt: null } });
  if (!count) return;
  await recordEvent(sessionId, "SYSTEM", "therapist.reconnected");
  publish(sessionId, { type: "therapist.status", connected: true });
}

/** Marks running sessions that nobody is watching any more. Runs on an interval. */
export async function sweepAbsentTherapists() {
  const cutoff = new Date(Date.now() - THERAPIST_TIMEOUT_MS);
  const where = { status: "IN_PROGRESS" as const, therapistDisconnectedAt: null, needsReviewAt: null, therapistSeenAt: { lt: cutoff } };
  for (const { id } of await prisma.therapySession.findMany({ where, select: { id: true }, take: 200 })) {
    // Repeated so that of several API instances only one reports it, and a therapist who just came back stays connected.
    const { count } = await prisma.therapySession.updateMany({ where: { ...where, id }, data: { therapistDisconnectedAt: new Date() } });
    if (!count) continue;
    await recordEvent(id, "SYSTEM", "therapist.disconnected");
    publish(id, { type: "therapist.status", connected: false });
  }
}

/**
 * Writes one alert line per problem that lasted more than 30 seconds: a therapist who is gone, or a change the headset
 * never answered. Whoever runs the service points their log alerts at `"alert":true`.
 */
export async function raiseAlerts() {
  const cutoff = new Date(Date.now() - ALERT_AFTER_MS);
  const now = new Date();
  const away = { status: "IN_PROGRESS" as const, therapistDisconnectedAt: { lt: cutoff }, therapistAlertedAt: null };
  for (const s of await prisma.therapySession.findMany({ where: away, select: { id: true, therapistDisconnectedAt: true }, take: 200 })) {
    const { count } = await prisma.therapySession.updateMany({ where: { ...away, id: s.id }, data: { therapistAlertedAt: now } });
    if (count) log("warn", "session.alert", { alert: true, state: "THERAPIST_DISCONNECTED", sessionId: s.id, since: s.therapistDisconnectedAt });
  }
  const silent = { status: "UNCONFIRMED" as const, unconfirmedAt: { lt: cutoff }, alertedAt: null, session: { status: "IN_PROGRESS" as const } };
  for (const c of await prisma.sceneCommand.findMany({ where: silent, select: { id: true, sessionId: true, unconfirmedAt: true }, take: 200 })) {
    const { count } = await prisma.sceneCommand.updateMany({ where: { id: c.id, status: "UNCONFIRMED", alertedAt: null }, data: { alertedAt: now } });
    if (count) log("warn", "session.alert", { alert: true, state: "UNCONFIRMED", sessionId: c.sessionId, commandId: c.id, since: c.unconfirmedAt });
  }
}
