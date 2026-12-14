import type { Response } from "express";

/*
 * Real-time fan-out of session updates to the therapist's browser.
 *
 * Transport-independent: publishers call publish(sessionId, message); subscribers are
 * Server-Sent Events responses today. A WebSocket gateway can subscribe the same way
 * (see docs/VR_INTEGRATION.md), so publishers never change. In-memory: run one API
 * instance, or replace this module with a shared broker (e.g. Redis pub/sub) to scale out.
 */

export type HubMessage =
  | { type: "vr.status"; vrStatus: string; vrLastSeenAt: string | null; vrDeviceName: string | null; vrClientState: string | null }
  | { type: "session.event"; event: { id: string; source: string; type: string; payload: unknown; createdAt: string } }
  | { type: "command.updated"; command: { id: string; status: string } }
  | { type: "session.updated"; status: string };

const subscribers = new Map<string, Set<Response>>();

export function subscribe(sessionId: string, res: Response) {
  let set = subscribers.get(sessionId);
  if (!set) { set = new Set(); subscribers.set(sessionId, set); }
  set.add(res);
  return () => {
    set!.delete(res);
    if (set!.size === 0) subscribers.delete(sessionId);
  };
}

export function publish(sessionId: string, message: HubMessage) {
  const set = subscribers.get(sessionId);
  if (!set) return;
  const frame = `event: ${message.type}\ndata: ${JSON.stringify(message)}\n\n`;
  for (const res of set) res.write(frame);
}
