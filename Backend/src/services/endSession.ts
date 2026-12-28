import { prisma } from "../lib/prisma.js";
import type { Prisma, SessionEndReason } from "../generated/prisma/client.js";
import { audit, type Actor } from "./audit.js";
import { recordEvent } from "./events.js";
import { publish } from "./sessionHub.js";
import { effectiveVrStatus } from "./vrStatus.js";

/*
 * Ends a session at once, without waiting for anything: the emergency stop, the withdrawal of consent, and the end of the
 * therapist's access (they removed the patient, or were suspended).
 *
 * Everything that matters happens in one database transaction, so it also works when the headset is silent. The headset
 * can't be asked first and isn't: its key stops working, and the answer to its next request (every 2 seconds while it
 * is online) carries forceSafeState, on which the headset goes to its calm state (vr.routes.ts, GradLink.cs).
 */
const OPEN_COMMANDS = ["PROPOSED", "APPROVED", "DELIVERED", "UNCONFIRMED"] as const;
const ACTION = { KILL_SWITCH: "session.killed", CONSENT_WITHDRAWN: "consent.withdrawn", ACCESS_ENDED: "session.access_ended" } as const;
const CANCEL_REASON = { KILL_SWITCH: "Emergency stop", CONSENT_WITHDRAWN: "Consent withdrawn", ACCESS_ENDED: "Access ended" } as const;

export async function endSessionNow(sessionId: string, endReason: SessionEndReason, actor: Actor, note?: string | null) {
  const result = await prisma.$transaction(async (tx) => {
    const before = await tx.therapySession.findUniqueOrThrow({ where: { id: sessionId } });
    const now = new Date();
    const consent = endReason === "CONSENT_WITHDRAWN" ? { checklist: { ...((before.checklist as Record<string, boolean> | null) ?? { healthScreening: false, stopSignal: false }), consent: false } } : {};
    const vr = {
      vrTokenVersion: { increment: 1 }, vrPairingCodeHash: null, vrPairingExpiresAt: null, vrClientState: null,
      vrStatus: before.vrStatus === "CONNECTED" || before.vrStatus === "DISCONNECTED" ? "DISCONNECTED" as const : "NOT_CONNECTED" as const,
    };
    const common = { ...vr, ...consent, endReason, needsReviewAt: null, therapistDisconnectedAt: null };
    // Pressed twice, or by two people: the first one counts, and the others are not an error.
    const { count } = before.startedAt
      ? await tx.therapySession.updateMany({ where: { id: sessionId, status: "IN_PROGRESS" }, data: { ...common, status: "COMPLETED", endedAt: now } })
      : await tx.therapySession.updateMany({ where: { id: sessionId, status: "SCHEDULED" }, data: { ...common, status: "CANCELLED", cancelledAt: now, cancelledById: actor.id, cancelReason: CANCEL_REASON[endReason] } });
    if (!count) return { ended: false, before, expired: 0 };
    const expired = await tx.sceneCommand.updateMany({ where: { sessionId, status: { in: [...OPEN_COMMANDS] } }, data: { status: "EXPIRED", completedAt: now } });
    const headset = effectiveVrStatus(before);
    await audit(tx, actor, { action: ACTION[endReason], entityType: "TherapySession", entityId: sessionId, patientId: before.patientId, reason: note || null, metadata: { headset, expiredCommands: expired.count } });
    return { ended: true, before, expired: expired.count };
  });
  const after = await prisma.therapySession.findUniqueOrThrow({ where: { id: sessionId } });
  if (result.ended) {
    await recordEvent(sessionId, actor.role === "THERAPIST" ? "THERAPIST" : "SYSTEM", ACTION[endReason], { by: actor.role });
    publish(sessionId, { type: "session.updated", status: after.status });
    publish(sessionId, { type: "vr.status", vrStatus: after.vrStatus, vrLastSeenAt: after.vrLastSeenAt?.toISOString() ?? null, vrDeviceName: after.vrDeviceName, vrClientState: null });
  }
  // Only a headset that was in contact can be expected to calm down within seconds. The page tells the therapist.
  return { ended: result.ended, status: after.status, endReason: after.endReason, headsetReachable: effectiveVrStatus(result.before) === "CONNECTED", expiredCommands: result.expired, patientId: after.patientId, therapistId: after.therapistId };
}

/**
 * Ends every session that is running, or whose headset is already connected, before somebody loses access to it. Otherwise
 * the scene would go on with nobody who can stop it. Says whether a headset didn't answer, so that somebody acts in the room.
 */
export async function endRunningSessions(where: { therapistId: string; patientId?: string }, endReason: SessionEndReason, actor: Actor) {
  const running = await prisma.therapySession.findMany({ where: { ...where, OR: [{ status: "IN_PROGRESS" }, { status: "SCHEDULED", vrStatus: "CONNECTED" }] }, select: { id: true, patientId: true, vrConnectedAt: true } });
  let headsetSilent = false;
  for (const s of running) {
    const result = await endSessionNow(s.id, endReason, actor);
    if (result.ended && s.vrConnectedAt && !result.headsetReachable) headsetSilent = true;
  }
  return { sessions: running, headsetSilent };
}

/** Cancels the sessions that are only planned. Sessions with a connected headset are left to endRunningSessions. */
export async function cancelPlannedSessions(where: { therapistId: string; patientId?: string }, cancelReason: string, db: Prisma.TransactionClient | typeof prisma = prisma) {
  const planned = { ...where, status: "SCHEDULED" as const, vrStatus: { not: "CONNECTED" as const } };
  const sessions = await db.therapySession.findMany({ where: planned, select: { id: true, patientId: true } });
  await db.therapySession.updateMany({
    where: planned,
    data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason, vrPairingCodeHash: null, vrPairingExpiresAt: null, vrStatus: "NOT_CONNECTED", vrTokenVersion: { increment: 1 } },
  });
  return sessions;
}

/** Makes the key of a lost or stolen headset useless from the next request on. The session itself goes on. */
export async function revokeHeadsetKey(sessionId: string, actor: Actor, reason: string) {
  const session = await prisma.$transaction(async (tx) => {
    // The version is read and raised in one step, so a pairing at the same moment can't slip between.
    const [row] = await tx.$queryRaw<{ vrTokenVersion: number }[]>`SELECT "vrTokenVersion" FROM "TherapySession" WHERE "id" = ${sessionId}::uuid FOR UPDATE`;
    const updated = await tx.therapySession.update({
      where: { id: sessionId },
      data: { vrRevokedVersion: row!.vrTokenVersion, vrTokenVersion: { increment: 1 }, vrPairingCodeHash: null, vrPairingExpiresAt: null, vrStatus: "DISCONNECTED", vrClientState: null },
    });
    // Nothing that was meant for that device may reach the next one.
    await tx.sceneCommand.updateMany({ where: { sessionId, status: { in: ["APPROVED", "DELIVERED", "UNCONFIRMED"] } }, data: { status: "EXPIRED", completedAt: new Date() } });
    await audit(tx, actor, { action: "vr.key_revoked", entityType: "TherapySession", entityId: sessionId, patientId: updated.patientId, reason, metadata: { deviceName: updated.vrDeviceName } });
    return updated;
  });
  await recordEvent(sessionId, actor.role === "THERAPIST" ? "THERAPIST" : "SYSTEM", "vr.key_revoked", { by: actor.role });
  publish(sessionId, { type: "vr.status", vrStatus: "DISCONNECTED", vrLastSeenAt: session.vrLastSeenAt?.toISOString() ?? null, vrDeviceName: session.vrDeviceName, vrClientState: null });
}
