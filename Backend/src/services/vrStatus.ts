import { prisma } from "../lib/prisma.js";
import { publish } from "./sessionHub.js";

/** A VR client counts as connected only while it keeps sending heartbeats. */
export const HEARTBEAT_INTERVAL_SECONDS = 10;
export const HEARTBEAT_TIMEOUT_MS = 30_000;

type VrFields = { vrStatus: string; vrLastSeenAt: Date | null; vrPairingExpiresAt: Date | null };

/** The status to show right now, taking expired heartbeats and pairing codes into account. */
export function effectiveVrStatus(session: VrFields): string {
  if (session.vrStatus === "CONNECTED" && (!session.vrLastSeenAt || Date.now() - session.vrLastSeenAt.getTime() > HEARTBEAT_TIMEOUT_MS)) return "DISCONNECTED";
  if (session.vrStatus === "WAITING" && session.vrPairingExpiresAt && session.vrPairingExpiresAt.getTime() < Date.now()) return "NOT_CONNECTED";
  return session.vrStatus;
}

/** Marks silent VR clients as disconnected and tells subscribed therapists. Runs on an interval. */
export async function sweepStaleVrConnections() {
  const cutoff = new Date(Date.now() - HEARTBEAT_TIMEOUT_MS);
  const stale = await prisma.therapySession.findMany({
    where: { vrStatus: "CONNECTED", OR: [{ vrLastSeenAt: null }, { vrLastSeenAt: { lt: cutoff } }] },
    select: { id: true, vrLastSeenAt: true, vrDeviceName: true },
  });
  for (const session of stale) {
    // The condition is repeated so that of several API instances only one reports it, and a headset that just came back stays connected.
    const changed = await prisma.therapySession.updateMany({ where: { id: session.id, vrStatus: "CONNECTED", OR: [{ vrLastSeenAt: null }, { vrLastSeenAt: { lt: cutoff } }] }, data: { vrStatus: "DISCONNECTED", vrClientState: null } });
    if (!changed.count) continue;
    await prisma.sessionEvent.create({ data: { sessionId: session.id, source: "SYSTEM", type: "vr.connection_lost", payload: { reason: "No heartbeat for 30 seconds" } } });
    publish(session.id, { type: "vr.status", vrStatus: "DISCONNECTED", vrLastSeenAt: session.vrLastSeenAt?.toISOString() ?? null, vrDeviceName: session.vrDeviceName, vrClientState: null });
  }
}
