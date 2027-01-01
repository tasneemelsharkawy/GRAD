import type { Response } from "express";
import pg from "pg";
import { log } from "../lib/logger.js";

/*
 * Real-time fan-out of session updates to the therapist's browser, shared by every API instance.
 *
 * publish() sends the message through PostgreSQL LISTEN/NOTIFY, so it reaches the browser whichever instance holds the
 * browser's Server-Sent Events stream and whichever instance the headset talks to. No sticky sessions and no extra
 * service are needed. Publishers call publish(sessionId, message) and never wait for it.
 *
 * - One connection per instance both listens and notifies, so an instance's messages keep their order.
 * - If that connection drops, messages still reach this instance's own subscribers, it reconnects with back-off, and
 *   every open page is then told to reload (hub.resync), because messages from other instances were missed.
 * - The connection must not go through a transaction-mode pooler (e.g. PgBouncer): set MESSAGING_DATABASE_URL to a
 *   direct connection in that case.
 */

export type HubMessage =
  | { type: "vr.status"; vrStatus: string; vrLastSeenAt: string | null; vrDeviceName: string | null; vrClientState: string | null }
  | { type: "session.event"; event: { id: string; source: string; type: string; payload: unknown; createdAt: string } }
  | { type: "command.updated"; command: { id: string; status: string } }
  | { type: "session.updated"; status: string }
  // The therapist's page stopped answering, or answers again.
  | { type: "therapist.status"; connected: boolean }
  // The patient ended the therapist's access: streams for this session are closed.
  | { type: "access.revoked" }
  | { type: "hub.resync" };

const CHANNEL = "mindscene_session";
const MAX_NOTIFY_BYTES = 7900; // PostgreSQL limits a notification to 8000 bytes
const subscribers = new Map<string, Set<Response>>();

let client: pg.Client | null = null;
let ready = false;
let stopped = false;
let retryMs = 500;
let retryTimer: NodeJS.Timeout | null = null;
let connecting: Promise<void> | null = null;
let sending: Promise<unknown> = Promise.resolve();
/** For /ready: without this connection, other instances' updates don't arrive. */
export const hubReady = () => ready;

function deliver(sessionId: string, message: HubMessage) {
  const set = subscribers.get(sessionId);
  if (!set) return;
  const frame = `event: ${message.type}\ndata: ${JSON.stringify(message)}\n\n`;
  for (const res of set) {
    res.write(frame);
    if (message.type === "access.revoked") res.end();
  }
}

function lost(failed: pg.Client, error?: Error) {
  if (client !== failed) return;
  client = null;
  ready = false;
  failed.removeAllListeners();
  failed.on("error", () => { /* already handled */ });
  void failed.end().catch(() => {});
  if (stopped) return;
  log("error", "messaging.disconnected", { retryMs, error: error ?? "connection closed" });
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = setTimeout(() => { retryTimer = null; void startSessionHub(); }, retryMs);
  retryTimer.unref();
  retryMs = Math.min(retryMs * 2, 15_000);
}

/** Connects this instance to the shared channel. Safe to call more than once. */
export function startSessionHub(): Promise<void> {
  stopped = false;
  if (ready) return Promise.resolve();
  connecting ??= connect().finally(() => { connecting = null; });
  return connecting;
}

async function connect() {
  const connectionString = process.env.MESSAGING_DATABASE_URL || process.env.DATABASE_URL;
  const next = new pg.Client({ connectionString, keepAlive: true, application_name: "mindscene-messaging" });
  client = next;
  next.on("error", (error) => lost(next, error));
  next.on("end", () => lost(next));
  next.on("notification", ({ channel, payload }) => {
    if (channel !== CHANNEL || !payload) return;
    try {
      const { sessionId, message } = JSON.parse(payload) as { sessionId: string; message: HubMessage };
      deliver(sessionId, message);
    } catch (error) { log("error", "messaging.unreadable", { error }); }
  });
  try {
    await next.connect();
    await next.query(`LISTEN ${CHANNEL}`);
  } catch (error) { lost(next, error as Error); return; }
  ready = true;
  retryMs = 500;
  for (const sessionId of subscribers.keys()) deliver(sessionId, { type: "hub.resync" });
}

export async function stopSessionHub() {
  stopped = true;
  ready = false;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  const current = client;
  client = null;
  current?.removeAllListeners();
  await current?.end().catch(() => {});
}

export function subscribe(sessionId: string, res: Response) {
  let set = subscribers.get(sessionId);
  if (!set) { set = new Set(); subscribers.set(sessionId, set); }
  const own = set;
  own.add(res);
  return () => {
    own.delete(res);
    if (own.size === 0 && subscribers.get(sessionId) === own) subscribers.delete(sessionId);
  };
}

export function publish(sessionId: string, message: HubMessage) {
  const current = client;
  if (!ready || !current) { deliver(sessionId, message); return; }
  let payload = JSON.stringify({ sessionId, message });
  if (Buffer.byteLength(payload) > MAX_NOTIFY_BYTES && message.type === "session.event") {
    // Too large for a notification: send the event without its data. The page loads the full event over HTTPS.
    payload = JSON.stringify({ sessionId, message: { ...message, event: { ...message.event, payload: null } } });
  }
  // One at a time, so that messages keep their order.
  sending = sending.then(() => current.query("SELECT pg_notify($1, $2)", [CHANNEL, payload])).catch((error: Error) => {
    log("error", "messaging.not_shared", { error });
    deliver(sessionId, message);
  });
}
