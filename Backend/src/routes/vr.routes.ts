import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { createHash } from "node:crypto";
import jwt from "jsonwebtoken";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { HttpError, conflict, notFound, param, parse } from "../lib/http.js";
import { JWT_SECRET_VALUE } from "../utils/jwt.js";
import { hashPairingCode } from "./sessions.routes.js";
import { recordEvent } from "../services/events.js";
import { publish } from "../services/sessionHub.js";
import { cancelWaitingIncreases, expireProposals, lockSession, takeCommands } from "../services/commands.js";
import { audit } from "../services/audit.js";
import { therapistAway } from "../services/presence.js";
import { noteRating } from "../services/crisis.js";
import { logError } from "../lib/logger.js";
import { TELEMETRY_TYPES } from "../scenes/telemetry.js";
import { refreshOutcome } from "../services/clinical.js";
import { sceneParameters } from "../services/scenes.js";
import { defaultConfig, validateConfig } from "../scenes/catalog.js";
import type { SceneConfig } from "../scenes/catalog.js";
import { HEARTBEAT_INTERVAL_SECONDS } from "../services/vrStatus.js";
import type { Prisma } from "../generated/prisma/client.js";

/*
 * API for the Unity VR application (see docs/VR_INTEGRATION.md).
 * The VR app pairs with one session using the 6-character code the therapist sees, and receives
 * a token scoped to that session only. It never receives therapist notes or other patients' data.
 */
const router = Router();
const VR_AUDIENCE = "mindwell-vr";

const connectLimiter = rateLimit({ windowMs: 60_000, limit: 10, standardHeaders: "draft-8", legacyHeaders: false, message: { message: "Too many pairing attempts. Wait a minute and try again.", code: "RATE_LIMITED" } });

type VrRequest = Request & { vr?: { sessionId: string; late: boolean } };
// After a session ends, the headset may still deliver events it queued while it was offline, and nothing else.
const LATE_TELEMETRY_MS = 15 * 60_000;

const vrSessionView = async (sessionId: string) => {
  const s = await prisma.therapySession.findUniqueOrThrow({ where: { id: sessionId }, include: { scene: true } });
  const parameters = s.scene ? sceneParameters(s.scene) : [];
  return {
    sessionId: s.id,
    status: s.status,
    plannedMinutes: s.plannedMinutes,
    scene: s.scene ? { slug: s.scene.slug, name: s.scene.name, parameters } : null,
    sceneConfig: (s.sceneConfig as SceneConfig | null) ?? (s.scene ? defaultConfig(parameters) : null),
  };
};

const publishStatus = (s: { id: string; vrStatus: string; vrLastSeenAt: Date | null; vrDeviceName: string | null; vrClientState: string | null }) =>
  publish(s.id, { type: "vr.status", vrStatus: s.vrStatus, vrLastSeenAt: s.vrLastSeenAt?.toISOString() ?? null, vrDeviceName: s.vrDeviceName, vrClientState: s.vrClientState });

export const postConnectBody = z.object({
  pairingCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{6}$/, "Pairing codes have 6 characters"),
  deviceName: z.string().trim().max(80).optional(),
  clientVersion: z.string().trim().max(40).optional(),
}).strict();
/* POST /api/vr/connect — exchange a pairing code for a session-scoped VR token. */
router.post("/connect", connectLimiter, async (req, res) => {
  const input = parse(postConnectBody, req.body);
  const session = await prisma.therapySession.findUnique({ where: { vrPairingCodeHash: hashPairingCode(input.pairingCode) } });
  if (!session || !session.vrPairingExpiresAt || session.vrPairingExpiresAt < new Date() || !["SCHEDULED", "IN_PROGRESS"].includes(session.status)) {
    throw new HttpError(401, "This pairing code is not valid or has expired. Ask the therapist for a new code.", "INVALID_PAIRING_CODE");
  }
  const now = new Date();
  // The code is single-use: of two headsets that send it together, only one gets in.
  const claimed = await prisma.therapySession.updateMany({ where: { id: session.id, vrPairingCodeHash: hashPairingCode(input.pairingCode) }, data: { vrPairingCodeHash: null } });
  if (!claimed.count) throw new HttpError(401, "This pairing code is not valid or has expired. Ask the therapist for a new code.", "INVALID_PAIRING_CODE");
  // A proposal was meant for the headset that was there before.
  for (const id of await prisma.$transaction((tx) => expireProposals(tx, session.id))) publish(session.id, { type: "command.updated", command: { id, status: "EXPIRED" } });
  const updated = await prisma.therapySession.update({
    where: { id: session.id },
    data: { vrPairingCodeHash: null, vrPairingExpiresAt: null, vrStatus: "CONNECTED", vrConnectedAt: now, vrLastSeenAt: now, vrDeviceName: input.deviceName ?? "VR headset", vrClientState: "CONNECTED" },
  });
  const token = jwt.sign({ ver: updated.vrTokenVersion }, JWT_SECRET_VALUE, { subject: session.id, audience: VR_AUDIENCE, expiresIn: "4h", algorithm: "HS256" });
  await audit(prisma, { id: null, role: "VR_CLIENT", ip: req.ip }, { action: "vr.connected", entityType: "TherapySession", entityId: session.id, patientId: session.patientId, metadata: { deviceName: updated.vrDeviceName } });
  await recordEvent(session.id, "VR_CLIENT", "vr.connected", { deviceName: updated.vrDeviceName, clientVersion: input.clientVersion ?? null });
  publishStatus(updated);
  res.status(200).json({ token, tokenType: "Bearer", expiresInSeconds: 4 * 3600, heartbeatIntervalSeconds: HEARTBEAT_INTERVAL_SECONDS, session: await vrSessionView(session.id) });
});

/* Authenticates VR requests: Bearer token bound to one session and its current token version. */
export async function authenticateVr(req: VrRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : "";
  try {
    const decoded = jwt.verify(token, JWT_SECRET_VALUE, { algorithms: ["HS256"], audience: VR_AUDIENCE });
    if (typeof decoded !== "object" || typeof decoded.sub !== "string" || typeof decoded.ver !== "number") throw new Error("bad token");
    const session = await prisma.therapySession.findUnique({ where: { id: decoded.sub }, select: { vrTokenVersion: true, status: true, endedAt: true, telemetryPurgedAt: true, endReason: true, vrRevokedVersion: true } });
    const live = session && session.vrTokenVersion === decoded.ver && ["SCHEDULED", "IN_PROGRESS"].includes(session.status);
    // Completing a session raises the token version by one, so only the headset that was connected at that moment qualifies.
    // After a withdrawal of consent nothing more is accepted.
    const late = session && !live && session.endReason !== "CONSENT_WITHDRAWN" && req.baseUrl.endsWith("/telemetry") && session.status === "COMPLETED" && session.vrTokenVersion === decoded.ver + 1
      && session.endedAt != null && !session.telemetryPurgedAt && Date.now() - session.endedAt.getTime() < LATE_TELEMETRY_MS;
    if (!live && !late) {
      // An emergency stop, withdrawn consent or a revoked key: the headset must go to its calm state by itself, now.
      const revoked = session?.vrRevokedVersion != null && decoded.ver <= session.vrRevokedVersion;
      if (session && (session.endReason || revoked)) {
        return res.status(401).json({ message: "This session was stopped.", code: "VR_SESSION_ENDED", forceSafeState: true, reason: session.endReason ?? "KEY_REVOKED" });
      }
      return res.status(401).json({ message: "This VR connection has ended. Pair again with a new code.", code: "VR_SESSION_ENDED" });
    }
    req.vr = { sessionId: decoded.sub, late: Boolean(late) };
    return next();
  } catch {
    return res.status(401).json({ message: "Invalid or expired VR token", code: "UNAUTHENTICATED" });
  }
}

router.use(["/session", "/heartbeat", "/telemetry", "/commands", "/disconnect"], authenticateVr);

/* GET /api/vr/session — scene, parameters and current configuration. */
router.get("/session", async (req: VrRequest, res) => {
  res.json({ session: await vrSessionView(req.vr!.sessionId) });
});

/* POST /api/vr/heartbeat — keeps the connection CONNECTED; send every heartbeatIntervalSeconds. */
const CLIENT_STATES = ["LOADING", "READY", "RUNNING", "PAUSED", "STOPPED"] as const;
export const postHeartbeatBody = z.object({ state: z.enum(CLIENT_STATES).optional() }).strict();
router.post("/heartbeat", async (req: VrRequest, res) => {
  const { state } = parse(postHeartbeatBody, req.body ?? {});
  const before = await prisma.therapySession.findUniqueOrThrow({ where: { id: req.vr!.sessionId }, select: { vrStatus: true, vrClientState: true } });
  const updated = await prisma.therapySession.update({
    where: { id: req.vr!.sessionId },
    data: { vrStatus: "CONNECTED", vrLastSeenAt: new Date(), needsReviewAt: null, ...(state ? { vrClientState: state } : {}) },
  });
  if (before.vrStatus !== "CONNECTED") await recordEvent(updated.id, "VR_CLIENT", "vr.reconnected");
  if (state && state !== before.vrClientState) await recordEvent(updated.id, "VR_CLIENT", "vr.state_changed", { state });
  publishStatus(updated);
  const pendingCommands = await prisma.sceneCommand.count({ where: { sessionId: updated.id, status: "APPROVED" } });
  // The headset tells the patient when nobody is watching, and when the therapist is back.
  res.json({ ok: true, sessionStatus: updated.status, pendingCommands, therapistConnected: !therapistAway(updated) });
});

/* POST /api/vr/telemetry — supported session events reported by the VR app. */
/*
 * A headset's clock can be wrong by hours, and results mix its times with the server's (the end of the session, for
 * example). The headset therefore says what its clock shows when it sends, and the difference to the moment the
 * server received the batch is taken off every event in it. Without sentAt (older apps) at least nothing may lie in
 * the future. Small differences are only the time on the network and are left alone.
 */
const CLOCK_TOLERANCE_MS = 5_000;
export function clockCorrection(receivedAt: number, sentAt: string | undefined, occurred: (string | undefined)[]) {
  const times = occurred.flatMap((t) => (t ? [Date.parse(t)] : []));
  const offset = sentAt ? receivedAt - Date.parse(sentAt) : Math.min(0, receivedAt - Math.max(-Infinity, ...times));
  return Number.isFinite(offset) && Math.abs(offset) > CLOCK_TOLERANCE_MS ? offset : 0;
}

/*
 * The VR app reports the settings it actually runs with, so the stored configuration (and the therapist's page) show
 * the real scene, including changes the patient made (an exit lowers the stage) or that a stage implies.
 * Only keys of the session's scene are kept; anything invalid is ignored and the stored configuration is unchanged.
 */
async function syncAppliedConfig(tx: Prisma.TransactionClient | typeof prisma, sessionId: string, applied: Record<string, unknown>) {
  const session = await tx.therapySession.findUniqueOrThrow({ where: { id: sessionId }, include: { scene: true } });
  if (!session.scene) return false;
  const parameters = sceneParameters(session.scene);
  const keys = new Set(parameters.map((p) => p.key));
  const changes = Object.fromEntries(Object.entries(applied).filter(([k]) => keys.has(k)));
  if (!Object.keys(changes).length) return false;
  const merged = validateConfig(parameters, changes, session.sceneConfig as SceneConfig | null);
  if (!merged.ok) return false;
  await tx.therapySession.update({ where: { id: session.id }, data: { sceneConfig: merged.config } });
  return true;
}

export const postTelemetryBody = z.object({
  // What the headset's clock shows while it sends this.
  sentAt: z.string().datetime({ offset: true }).optional(),
  events: z.array(z.object({
    type: z.enum(TELEMETRY_TYPES),
    // Optional id made by the headset, so that an event sent twice is stored once.
    eventId: z.string().min(8).max(64).optional(),
    occurredAt: z.string().datetime({ offset: true }).optional(),
    data: z.record(z.string(), z.union([z.string().max(500), z.number(), z.boolean(), z.null()])).optional(),
  }).strict()).min(1).max(50),
}).strict();
router.post("/telemetry", async (req: VrRequest, res) => {
  const receivedAt = Date.now();
  const { events, sentAt } = parse(postTelemetryBody, req.body);
  const { sessionId, late } = req.vr!;
  const correction = clockCorrection(receivedAt, sentAt, events.map((e) => e.occurredAt));
  let configChanged = false;
  let duplicates = 0;
  let highest = -1;
  for (const event of events) {
    // A headset that got no answer sends the same batch again. Its events are recognised by id, or by their exact time and content.
    const dedupeKey = event.eventId ? `id:${event.eventId}` : event.occurredAt ? createHash("sha256").update(JSON.stringify([event.type, event.occurredAt, event.data ?? null])).digest("hex") : undefined;
    let cancelled: string[] = [];
    // After a stop request, earlier permission for higher levels no longer holds: going up must pass the gate again.
    // The assistant's proposals go too, also when the patient only paused: nobody should approve one by habit now.
    const paused = event.type === "scene.paused" && event.data?.by === "patient" && !late ? async (tx: Prisma.TransactionClient) => {
      await lockSession(tx, sessionId);
      cancelled = await expireProposals(tx, sessionId);
    } : undefined;
    const stop = event.type === "patient.stop_requested" && !late ? async (tx: Prisma.TransactionClient) => {
      await tx.therapySession.update({ where: { id: sessionId }, data: { authorizedLevel: null } });
      cancelled = [...await cancelWaitingIncreases(tx, sessionId), ...await expireProposals(tx, sessionId)];
    } : paused;
    const stored = await recordEvent(sessionId, "VR_CLIENT", `vr.${event.type}`, { ...(event.data ?? {}), ...(event.occurredAt ? { occurredAt: correction ? new Date(Date.parse(event.occurredAt) + correction).toISOString() : event.occurredAt } : {}) } as Prisma.InputJsonValue, dedupeKey, stop);
    for (const id of cancelled) publish(sessionId, { type: "command.updated", command: { id, status: "EXPIRED" } });
    // Before duplicates are skipped: the server may have failed after storing the rating. The notice itself is given once.
    if (event.type === "suds.reported" && typeof event.data?.suds === "number") highest = Math.max(highest, event.data.suds);
    if (!stored) { duplicates++; continue; }
    if (!late && event.type === "parameter.applied" && event.data) configChanged = (await syncAppliedConfig(prisma, req.vr!.sessionId, event.data)) || configChanged;
  }
  if (highest >= 0) {
    const { patientId, therapistId } = await prisma.therapySession.findUniqueOrThrow({ where: { id: sessionId }, select: { patientId: true, therapistId: true } });
    await noteRating({ patientId, therapistId, source: "SESSION", sourceId: sessionId, value: Math.round(highest) }).catch(logError("crisis.failed"));
  }
  if (late) {
    // Late data can change the safety review as well: the job looks again.
    if (duplicates < events.length) await prisma.therapySession.update({ where: { id: sessionId }, data: { safetyReviewedAt: null } });
    // The results, the unedited report draft and the undecided recommendation follow the complete data.
    if (duplicates < events.length) await refreshOutcome(sessionId).catch(logError("results.refresh_failed"));
    return res.status(202).json({ accepted: events.length, duplicates });
  }
  const touched = await prisma.therapySession.update({ where: { id: sessionId }, data: { vrLastSeenAt: new Date() } });
  if (configChanged) publish(touched.id, { type: "session.updated", status: touched.status });
  res.status(202).json({ accepted: events.length, duplicates });
});

/* GET /api/vr/commands — approved scene changes waiting for the VR app, and easing ones it never answered. Marks them DELIVERED. */
router.get("/commands", async (req: VrRequest, res) => {
  const commands = await takeCommands(req.vr!.sessionId);
  // ageSeconds lets the headset refuse an exposure increase that waited while it was offline (it never replays those).
  const now = Date.now();
  res.json({
    commands: commands.map((c) => ({
      id: c.id,
      changes: (c.changes as { parameter: string; value: unknown }[]).map(({ parameter, value }) => ({ parameter, value })),
      ageSeconds: Math.max(0, Math.round((now - (c.approvedAt ?? c.createdAt).getTime()) / 1000)),
    })),
  });
});

export const postCommandsResultBody = z.object({
  status: z.enum(["APPLIED", "FAILED"]),
  message: z.string().trim().max(500).optional(),
  // Optional: every setting as the VR app now runs it (a stage also changes distance, depth and float settings).
  appliedConfig: z.record(z.string(), z.union([z.number(), z.boolean(), z.string().max(40)])).optional(),
}).strict();
/* POST /api/vr/commands/:id/result — the VR app reports whether it applied a change. */
router.post("/commands/:commandId/result", async (req: VrRequest, res) => {
  const { status, message, appliedConfig } = parse(postCommandsResultBody, req.body);
  const command = await prisma.sceneCommand.findFirst({ where: { id: param(req, "commandId"), sessionId: req.vr!.sessionId } });
  if (!command) throw notFound("Command");
  // A result that arrives late still counts.
  if (command.status !== "DELIVERED" && command.status !== "UNCONFIRMED") throw conflict("This command is not waiting for a result.", "INVALID_STATUS");
  await prisma.$transaction(async (tx) => {
    await tx.sceneCommand.update({ where: { id: command.id }, data: { status, completedAt: new Date(), ...(status === "FAILED" ? { failureReason: message ?? "Not applied" } : {}) } });
    if (status === "APPLIED") {
      // The stored configuration follows what the VR app actually applied.
      const session = await tx.therapySession.findUniqueOrThrow({ where: { id: command.sessionId }, include: { scene: true } });
      if (session.scene) {
        const requested = Object.fromEntries((command.changes as { parameter: string; value: unknown }[]).map((c) => [c.parameter, c.value]));
        const merged = validateConfig(sceneParameters(session.scene), requested, session.sceneConfig as SceneConfig | null);
        if (merged.ok) await tx.therapySession.update({ where: { id: session.id }, data: { sceneConfig: merged.config } });
      }
      if (appliedConfig) await syncAppliedConfig(tx, command.sessionId, appliedConfig);
    }
  });
  await recordEvent(command.sessionId, "VR_CLIENT", status === "APPLIED" ? "command.applied" : "command.failed", { commandId: command.id, ...(message ? { message } : {}) });
  publish(command.sessionId, { type: "command.updated", command: { id: command.id, status } });
  res.json({ ok: true });
});

/* POST /api/vr/disconnect — the VR app is closing; the token stops working. */
router.post("/disconnect", async (req: VrRequest, res) => {
  const updated = await prisma.therapySession.update({ where: { id: req.vr!.sessionId }, data: { vrStatus: "DISCONNECTED", vrClientState: null, vrTokenVersion: { increment: 1 } } });
  await recordEvent(updated.id, "VR_CLIENT", "vr.disconnected");
  publishStatus(updated);
  res.json({ ok: true });
});

export default router;
