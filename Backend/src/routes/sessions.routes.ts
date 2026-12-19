import { Router } from "express";
import { createHash, randomInt } from "node:crypto";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { Prisma } from "../generated/prisma/client.js";
import type { SessionStatus } from "../generated/prisma/client.js";
import { HttpError, conflict, defined, forbidden, notFound, param, parse } from "../lib/http.js";
import { authenticate, type AuthRequest } from "../middleware/auth.middleware.js";
import { authorize } from "../middleware/authorize.middleware.js";
import { requireVerifiedTherapist } from "../middleware/therapist.middleware.js";
import { notify } from "../services/notify.js";
import { getActiveScene, sceneParameters } from "../services/scenes.js";
import { validateConfig, defaultConfig } from "../scenes/catalog.js";
import type { SceneConfig } from "../scenes/catalog.js";
import { effectiveVrStatus } from "../services/vrStatus.js";
import { publish, subscribe } from "../services/sessionHub.js";
import { getAssistantProvider } from "../services/assistant/index.js";

const router = Router();
router.use(authenticate);

export const sessionInclude = {
  scene: { select: { id: true, slug: true, name: true, category: true, parameters: true } },
  therapist: { select: { id: true, firstName: true, lastName: true, therapistProfile: { select: { professionalTitle: true } } } },
  patient: { select: { id: true, firstName: true, lastName: true, patientProfile: { select: { patientCode: true } } } },
} satisfies Prisma.TherapySessionInclude;

type SessionWithRelations = Prisma.TherapySessionGetPayload<{ include: typeof sessionInclude }>;
const fullName = (u: { firstName: string; lastName: string }) => `${u.firstName} ${u.lastName}`;
const minutesBetween = (a: Date | null, b: Date | null) => (a && b ? Math.max(0, Math.round((b.getTime() - a.getTime()) / 60000)) : null);

/** Role-aware view of a session. Patients never see therapist notes, plans or VR pairing details. */
export function serializeSession(s: SessionWithRelations, role: string) {
  const base = {
    id: s.id,
    status: s.status,
    scheduledAt: s.scheduledAt,
    plannedMinutes: s.plannedMinutes,
    startedAt: s.startedAt,
    endedAt: s.endedAt,
    cancelledAt: s.cancelledAt,
    cancelReason: s.cancelReason,
    scene: s.scene ? { id: s.scene.id, slug: s.scene.slug, name: s.scene.name, category: s.scene.category } : null,
    therapist: { id: s.therapist.id, name: fullName(s.therapist), professionalTitle: s.therapist.therapistProfile?.professionalTitle ?? null },
  };
  if (role === "THERAPIST") {
    return {
      ...base,
      patient: { id: s.patient.id, name: fullName(s.patient), patientCode: s.patient.patientProfile?.patientCode ?? null },
      goal: s.goal,
      sceneConfig: (s.sceneConfig as SceneConfig | null) ?? (s.scene ? defaultConfig(sceneParameters(s.scene)) : null),
      sceneParameters: s.scene ? sceneParameters(s.scene) : [],
      checklist: (s.checklist as Record<string, boolean> | null) ?? { consent: false, healthScreening: false, stopSignal: false },
      anxietyBefore: s.anxietyBefore,
      anxietyPeak: s.anxietyPeak,
      anxietyAfter: s.anxietyAfter,
      notes: s.notes,
      realWaterTest: s.realWaterTest,
      nextStep: s.nextStep,
      summaryShared: s.summaryShared,
      durationMinutes: minutesBetween(s.startedAt, s.endedAt),
      vr: {
        status: effectiveVrStatus(s),
        pairingExpiresAt: s.vrStatus === "WAITING" ? s.vrPairingExpiresAt : null,
        connectedAt: s.vrConnectedAt,
        lastSeenAt: s.vrLastSeenAt,
        deviceName: s.vrDeviceName,
        clientState: s.vrClientState,
        // Live video from the headset is not integrated yet (see docs/VR_INTEGRATION.md).
        streamAvailable: false,
      },
    };
  }
  const shared = s.status === "COMPLETED" && s.summaryShared;
  return {
    ...base,
    summary: shared
      ? { durationMinutes: minutesBetween(s.startedAt, s.endedAt), anxietyBefore: s.anxietyBefore, anxietyAfter: s.anxietyAfter, anxietyPeak: s.anxietyPeak }
      : null,
  };
}

async function loadOwnSession(req: AuthRequest, id: string) {
  const session = await prisma.therapySession.findUnique({ where: { id }, include: sessionInclude });
  const { sub, role } = req.user!;
  if (!session || (role === "THERAPIST" && session.therapistId !== sub) || (role === "PATIENT" && session.patientId !== sub) || role === "ADMIN") {
    throw notFound("Session");
  }
  return session;
}

async function recordEvent(sessionId: string, source: "THERAPIST" | "VR_CLIENT" | "SYSTEM", type: string, payload?: Prisma.InputJsonValue) {
  const event = await prisma.sessionEvent.create({ data: { sessionId, source, type, ...(payload !== undefined ? { payload } : {}) } });
  publish(sessionId, { type: "session.event", event: { id: event.id, source: event.source, type: event.type, payload: event.payload, createdAt: event.createdAt.toISOString() } });
  return event;
}
export { recordEvent };

const requireStatus = (session: { status: SessionStatus }, allowed: SessionStatus[], action: string) => {
  if (!allowed.includes(session.status)) throw conflict(`You can't ${action} a session that is ${session.status.toLowerCase().replace("_", " ")}.`, "INVALID_STATUS");
};

function configFor(scene: { parameters: unknown }, changes: Record<string, unknown> | undefined, base?: SceneConfig | null): SceneConfig {
  const result = validateConfig(sceneParameters(scene), changes ?? {}, base);
  if (!result.ok) throw new HttpError(400, "Some scene settings are not valid", "INVALID_SCENE_CONFIG", result.errors.map((message) => ({ path: "sceneConfig", message })));
  return result.config;
}

/* --------------------------------- dashboard --------------------------------- */

router.get("/dashboard", async (req: AuthRequest, res) => {
  const { sub, role } = req.user!;
  const now = new Date();
  const dayStart = req.query.dayStart ? new Date(String(req.query.dayStart)) : new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const safeStart = Number.isNaN(dayStart.getTime()) ? new Date(now.getFullYear(), now.getMonth(), now.getDate()) : dayStart;
  const dayEnd = new Date(safeStart.getTime() + 24 * 3600_000);
  if (role === "THERAPIST") {
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const [profile, today, upcoming, activePatients, pendingRequests, completedThisMonth] = await Promise.all([
      prisma.therapistProfile.findUnique({ where: { userId: sub }, select: { verificationStatus: true } }),
      prisma.therapySession.findMany({ where: { therapistId: sub, scheduledAt: { gte: safeStart, lt: dayEnd }, status: { in: ["SCHEDULED", "IN_PROGRESS", "COMPLETED"] } }, orderBy: { scheduledAt: "asc" }, include: sessionInclude }),
      prisma.therapySession.findMany({ where: { therapistId: sub, scheduledAt: { gte: dayEnd }, status: "SCHEDULED" }, orderBy: { scheduledAt: "asc" }, take: 5, include: sessionInclude }),
      prisma.therapistPatientLink.count({ where: { therapistId: sub, status: "ACTIVE" } }),
      prisma.therapistPatientLink.count({ where: { therapistId: sub, status: "PENDING" } }),
      prisma.therapySession.count({ where: { therapistId: sub, status: "COMPLETED", endedAt: { gte: monthStart } } }),
    ]);
    return res.json({
      verificationStatus: profile?.verificationStatus ?? "INCOMPLETE",
      stats: { sessionsToday: today.filter((s) => s.status !== "COMPLETED").length, activePatients, pendingRequests, completedThisMonth },
      today: today.map((s) => serializeSession(s, role)),
      upcoming: upcoming.map((s) => serializeSession(s, role)),
    });
  }
  if (role === "PATIENT") {
    const [profile, upcoming, completed, pendingRequests, therapists] = await Promise.all([
      prisma.patientProfile.findUnique({ where: { userId: sub }, select: { patientCode: true } }),
      prisma.therapySession.findMany({ where: { patientId: sub, status: { in: ["SCHEDULED", "IN_PROGRESS"] }, scheduledAt: { gte: new Date(now.getTime() - 3 * 3600_000) } }, orderBy: { scheduledAt: "asc" }, take: 5, include: sessionInclude }),
      prisma.therapySession.findMany({ where: { patientId: sub, status: "COMPLETED" }, orderBy: { endedAt: "desc" }, include: sessionInclude }),
      prisma.therapistPatientLink.count({ where: { patientId: sub, status: "PENDING" } }),
      prisma.therapistPatientLink.count({ where: { patientId: sub, status: "ACTIVE" } }),
    ]);
    const shared = completed.filter((s) => s.summaryShared && s.anxietyBefore != null && s.anxietyAfter != null);
    return res.json({
      patientCode: profile?.patientCode ?? null,
      pendingRequests,
      activeTherapists: therapists,
      upcoming: upcoming.map((s) => serializeSession(s, role)),
      recent: completed.slice(0, 3).map((s) => serializeSession(s, role)),
      progress: {
        completedSessions: completed.length,
        // Only from summaries the therapist chose to share.
        sharedSummaries: shared.length,
        latestAnxietyChange: shared[0] ? shared[0].anxietyAfter! - shared[0].anxietyBefore! : null,
        trend: shared.slice(0, 8).reverse().map((s) => ({ date: s.endedAt, before: s.anxietyBefore, after: s.anxietyAfter })),
      },
    });
  }
  throw forbidden();
});

/* ---------------------------------- list ---------------------------------- */

router.get("/sessions", authorize("THERAPIST", "PATIENT"), async (req: AuthRequest, res) => {
  const { sub, role } = req.user!;
  const scope = String(req.query.scope || "upcoming");
  const where: Prisma.TherapySessionWhereInput = role === "THERAPIST" ? { therapistId: sub } : { patientId: sub };
  if (role === "THERAPIST" && typeof req.query.patientId === "string") where.patientId = req.query.patientId;
  let orderBy: Prisma.TherapySessionOrderByWithRelationInput = { scheduledAt: "desc" };
  if (scope === "upcoming") { where.status = { in: ["SCHEDULED", "IN_PROGRESS"] }; orderBy = { scheduledAt: "asc" }; }
  else if (scope === "past") where.status = "COMPLETED";
  else if (scope === "cancelled") where.status = "CANCELLED";
  const sessions = await prisma.therapySession.findMany({ where, orderBy, take: Math.min(Number(req.query.limit) || 100, 200), include: sessionInclude });
  res.json({ sessions: sessions.map((s) => serializeSession(s, role)) });
});

router.get("/sessions/:id", authorize("THERAPIST", "PATIENT"), async (req: AuthRequest, res) => {
  const session = await loadOwnSession(req, param(req, "id"));
  res.json({ session: serializeSession(session, req.user!.role) });
});

/* --------------------------------- create --------------------------------- */

const futureDate = z.string().datetime({ offset: true, message: "Choose a valid date and time" }).transform((v) => new Date(v));
const createSchema = z.object({
  patientId: z.string().uuid(),
  sceneId: z.string().uuid().nullable().optional(),
  scheduledAt: futureDate,
  plannedMinutes: z.number().int().min(5).max(180).optional(),
  goal: z.string().trim().max(500).nullable().optional(),
  sceneConfig: z.record(z.string(), z.unknown()).optional(),
}).strict();

const therapistOnly = [authorize("THERAPIST"), requireVerifiedTherapist];

router.post("/sessions", ...therapistOnly, async (req: AuthRequest, res) => {
  const input = parse(createSchema, req.body);
  if (input.scheduledAt.getTime() < Date.now() - 15 * 60_000) throw new HttpError(400, "Choose a time in the future", "VALIDATION_ERROR");
  const link = await prisma.therapistPatientLink.findUnique({ where: { therapistId_patientId: { therapistId: req.user!.sub, patientId: input.patientId } } });
  if (link?.status !== "ACTIVE") throw forbidden("You can schedule sessions only with patients who accepted your request.", "PATIENT_NOT_LINKED");
  let sceneConfig: SceneConfig | undefined;
  if (input.sceneId) sceneConfig = configFor(await getActiveScene(input.sceneId), input.sceneConfig);
  const session = await prisma.therapySession.create({
    data: {
      therapistId: req.user!.sub, patientId: input.patientId, scheduledAt: input.scheduledAt,
      ...(input.sceneId && sceneConfig ? { sceneId: input.sceneId, sceneConfig } : {}),
      ...(input.plannedMinutes ? { plannedMinutes: input.plannedMinutes } : {}),
      ...(input.goal ? { goal: input.goal } : {}),
    },
    include: sessionInclude,
  });
  await recordEvent(session.id, "THERAPIST", "session.created");
  await notify(input.patientId, "session.scheduled", "New session scheduled", `${fullName(session.therapist)} scheduled a session for ${session.scheduledAt.toISOString()}.`, `/patient/sessions/${session.id}`);
  res.status(201).json({ session: serializeSession(session, "THERAPIST") });
});

/* --------------------------------- update --------------------------------- */

const anxiety = z.number().int().min(0).max(10).nullable();
const updateSchema = z.object({
  scheduledAt: futureDate.optional(),
  plannedMinutes: z.number().int().min(5).max(180).optional(),
  goal: z.string().trim().max(500).nullable().optional(),
  sceneId: z.string().uuid().nullable().optional(),
  sceneConfig: z.record(z.string(), z.unknown()).optional(),
  checklist: z.object({ consent: z.boolean(), healthScreening: z.boolean(), stopSignal: z.boolean() }).strict().optional(),
  anxietyBefore: anxiety.optional(),
  anxietyPeak: anxiety.optional(),
  anxietyAfter: anxiety.optional(),
  notes: z.string().trim().max(5000).nullable().optional(),
  // Result of a behavioural test in real water after VR treatment (research brief 6.4). Private to the therapist.
  realWaterTest: z.string().trim().max(2000).nullable().optional(),
  nextStep: z.enum(["REPEAT", "RAISE", "LOWER", "OTHER"]).nullable().optional(),
  summaryShared: z.boolean().optional(),
}).strict();

router.patch("/sessions/:id", ...therapistOnly, async (req: AuthRequest, res) => {
  const session = await loadOwnSession(req, param(req, "id"));
  const input = parse(updateSchema, req.body);
  requireStatus(session, ["SCHEDULED", "IN_PROGRESS", "COMPLETED"], "edit");
  const planning = ["scheduledAt", "plannedMinutes", "goal", "sceneId", "sceneConfig"].filter((k) => k in input);
  const preparation = ["checklist", "anxietyBefore"].filter((k) => k in input);
  const results = ["anxietyPeak", "anxietyAfter", "notes", "realWaterTest", "nextStep", "summaryShared"].filter((k) => k in input);
  if (planning.length && session.status !== "SCHEDULED") throw conflict("The plan and scene settings can be changed only before the session starts. During a session, send scene changes to the VR application instead.", "INVALID_STATUS");
  if (preparation.length && session.status === "COMPLETED") throw conflict("Preparation can't be changed after the session ended.", "INVALID_STATUS");
  if (results.length && session.status === "SCHEDULED") throw conflict("Results can be recorded once the session has started.", "INVALID_STATUS");

  const data: Prisma.TherapySessionUpdateInput = {};
  if (input.scheduledAt) data.scheduledAt = input.scheduledAt;
  if (input.plannedMinutes) data.plannedMinutes = input.plannedMinutes;
  if (input.goal !== undefined) data.goal = input.goal;
  if (input.sceneId !== undefined) {
    if (input.sceneId === null) { data.scene = { disconnect: true }; data.sceneConfig = Prisma.DbNull; }
    else {
      const scene = await getActiveScene(input.sceneId);
      data.scene = { connect: { id: scene.id } };
      data.sceneConfig = configFor(scene, input.sceneConfig, scene.id === session.sceneId ? (session.sceneConfig as SceneConfig | null) : null);
    }
  } else if (input.sceneConfig) {
    if (!session.scene) throw new HttpError(400, "Choose a scene first", "NO_SCENE");
    data.sceneConfig = configFor(session.scene, input.sceneConfig, session.sceneConfig as SceneConfig | null);
  }
  if (input.checklist) data.checklist = input.checklist;
  for (const key of ["anxietyBefore", "anxietyPeak", "anxietyAfter", "notes", "realWaterTest", "nextStep", "summaryShared"] as const) {
    if (input[key] !== undefined) (data as Record<string, unknown>)[key] = input[key];
  }
  const updated = await prisma.therapySession.update({ where: { id: session.id }, data, include: sessionInclude });
  if (input.scheduledAt && input.scheduledAt.getTime() !== session.scheduledAt.getTime()) {
    await notify(session.patientId, "session.rescheduled", "Session rescheduled", `Your session with ${fullName(session.therapist)} moved to ${input.scheduledAt.toISOString()}.`, `/patient/sessions/${session.id}`);
  }
  if (input.summaryShared && !session.summaryShared && updated.status === "COMPLETED") {
    await notify(session.patientId, "session.summary", "Session summary available", `${fullName(session.therapist)} shared the summary of your session.`, `/patient/sessions/${session.id}`);
  }
  res.json({ session: serializeSession(updated, "THERAPIST") });
});

/* -------------------------------- lifecycle -------------------------------- */

router.post("/sessions/:id/start", ...therapistOnly, async (req: AuthRequest, res) => {
  const session = await loadOwnSession(req, param(req, "id"));
  requireStatus(session, ["SCHEDULED"], "start");
  if (!session.sceneId) throw new HttpError(400, "Choose a scene before starting the session.", "NO_SCENE");
  const checklist = session.checklist as Record<string, boolean> | null;
  if (!checklist?.consent || !checklist.healthScreening || !checklist.stopSignal) {
    throw new HttpError(400, "Confirm consent, health screening and the stop signal before starting.", "CHECKLIST_INCOMPLETE");
  }
  const updated = await prisma.therapySession.update({ where: { id: session.id }, data: { status: "IN_PROGRESS", startedAt: new Date() }, include: sessionInclude });
  await recordEvent(session.id, "THERAPIST", "session.started");
  publish(session.id, { type: "session.updated", status: "IN_PROGRESS" });
  res.json({ session: serializeSession(updated, "THERAPIST") });
});

const completeSchema = z.object({
  anxietyPeak: anxiety.optional(),
  anxietyAfter: anxiety.optional(),
  notes: z.string().trim().max(5000).nullable().optional(),
  // Result of a behavioural test in real water after VR treatment (research brief 6.4). Private to the therapist.
  realWaterTest: z.string().trim().max(2000).nullable().optional(),
  nextStep: z.enum(["REPEAT", "RAISE", "LOWER", "OTHER"]).nullable().optional(),
  summaryShared: z.boolean().optional(),
}).strict();

router.post("/sessions/:id/complete", ...therapistOnly, async (req: AuthRequest, res) => {
  const session = await loadOwnSession(req, param(req, "id"));
  requireStatus(session, ["IN_PROGRESS"], "complete");
  const input = parse(completeSchema, req.body ?? {});
  const [updated] = await prisma.$transaction([
    prisma.therapySession.update({
      where: { id: session.id },
      data: {
        ...defined(input), status: "COMPLETED", endedAt: new Date(),
        // End the VR link: issued VR tokens stop working.
        vrTokenVersion: { increment: 1 }, vrPairingCodeHash: null, vrPairingExpiresAt: null,
        vrStatus: session.vrStatus === "CONNECTED" ? "DISCONNECTED" : "NOT_CONNECTED", vrClientState: null,
      },
      include: sessionInclude,
    }),
    prisma.sceneCommand.updateMany({ where: { sessionId: session.id, status: { in: ["PROPOSED", "APPROVED", "DELIVERED"] } }, data: { status: "EXPIRED", completedAt: new Date() } }),
  ]);
  await recordEvent(session.id, "THERAPIST", "session.completed");
  publish(session.id, { type: "session.updated", status: "COMPLETED" });
  publish(session.id, { type: "vr.status", vrStatus: effectiveVrStatus(updated), vrLastSeenAt: updated.vrLastSeenAt?.toISOString() ?? null, vrDeviceName: updated.vrDeviceName, vrClientState: null });
  if (updated.summaryShared) await notify(session.patientId, "session.summary", "Session summary available", `${fullName(session.therapist)} shared the summary of your session.`, `/patient/sessions/${session.id}`);
  res.json({ session: serializeSession(updated, "THERAPIST") });
});

router.post("/sessions/:id/cancel", authorize("THERAPIST", "PATIENT"), async (req: AuthRequest, res) => {
  const session = await loadOwnSession(req, param(req, "id"));
  requireStatus(session, ["SCHEDULED"], "cancel");
  const { reason } = parse(z.object({ reason: z.string().trim().max(300).optional() }).strict(), req.body ?? {});
  const byTherapist = req.user!.role === "THERAPIST";
  const updated = await prisma.therapySession.update({
    where: { id: session.id },
    data: {
      status: "CANCELLED", cancelledAt: new Date(), cancelledById: req.user!.sub,
      cancelReason: reason || (byTherapist ? "Cancelled by therapist" : "Cancelled by patient"),
      vrTokenVersion: { increment: 1 }, vrPairingCodeHash: null, vrPairingExpiresAt: null, vrStatus: "NOT_CONNECTED",
    },
    include: sessionInclude,
  });
  await recordEvent(session.id, byTherapist ? "THERAPIST" : "SYSTEM", "session.cancelled", { by: req.user!.role });
  await notify(
    byTherapist ? session.patientId : session.therapistId, "session.cancelled", "Session cancelled",
    byTherapist ? `${fullName(session.therapist)} cancelled your session.` : `${fullName(session.patient)} cancelled their session.`,
    byTherapist ? `/patient/sessions/${session.id}` : `/therapist/sessions/${session.id}`,
  );
  res.json({ session: serializeSession(updated, req.user!.role) });
});

/* ------------------------------ VR connection ------------------------------ */

const PAIRING_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const hashPairingCode = (code: string) => createHash("sha256").update(code.toUpperCase()).digest("hex");

router.post("/sessions/:id/vr/pairing", ...therapistOnly, async (req: AuthRequest, res) => {
  const session = await loadOwnSession(req, param(req, "id"));
  requireStatus(session, ["SCHEDULED", "IN_PROGRESS"], "connect a headset to");
  if (!session.sceneId) throw new HttpError(400, "Choose a scene before connecting the VR application.", "NO_SCENE");
  if (effectiveVrStatus(session) === "CONNECTED") throw conflict("A VR application is already connected to this session. Disconnect it first.", "VR_ALREADY_CONNECTED");
  const code = Array.from({ length: 6 }, () => PAIRING_ALPHABET[randomInt(PAIRING_ALPHABET.length)]).join("");
  const expiresAt = new Date(Date.now() + 10 * 60_000);
  const updated = await prisma.therapySession.update({
    where: { id: session.id },
    data: { vrPairingCodeHash: hashPairingCode(code), vrPairingExpiresAt: expiresAt, vrStatus: "WAITING", vrTokenVersion: { increment: 1 } },
    include: sessionInclude,
  });
  await recordEvent(session.id, "THERAPIST", "vr.pairing_code_issued");
  publish(session.id, { type: "vr.status", vrStatus: "WAITING", vrLastSeenAt: null, vrDeviceName: null, vrClientState: null });
  // The plain code is returned once and never stored.
  res.status(201).json({ pairingCode: code, expiresAt, session: serializeSession(updated, "THERAPIST") });
});

router.delete("/sessions/:id/vr", ...therapistOnly, async (req: AuthRequest, res) => {
  const session = await loadOwnSession(req, param(req, "id"));
  const wasConnected = effectiveVrStatus(session) === "CONNECTED";
  const updated = await prisma.therapySession.update({
    where: { id: session.id },
    data: { vrTokenVersion: { increment: 1 }, vrPairingCodeHash: null, vrPairingExpiresAt: null, vrStatus: wasConnected ? "DISCONNECTED" : "NOT_CONNECTED", vrClientState: null },
    include: sessionInclude,
  });
  await recordEvent(session.id, "THERAPIST", "vr.disconnected_by_therapist");
  publish(session.id, { type: "vr.status", vrStatus: effectiveVrStatus(updated), vrLastSeenAt: updated.vrLastSeenAt?.toISOString() ?? null, vrDeviceName: updated.vrDeviceName, vrClientState: null });
  res.json({ session: serializeSession(updated, "THERAPIST") });
});

router.get("/sessions/:id/events", authorize("THERAPIST"), async (req: AuthRequest, res) => {
  const session = await loadOwnSession(req, param(req, "id"));
  const events = await prisma.sessionEvent.findMany({ where: { sessionId: session.id }, orderBy: { createdAt: "desc" }, take: 100 });
  res.json({ events: events.reverse() });
});

// Live updates for the therapist's session page (Server-Sent Events).
router.get("/sessions/:id/stream", authorize("THERAPIST"), async (req: AuthRequest, res) => {
  const session = await loadOwnSession(req, param(req, "id"));
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
  res.write(`event: vr.status\ndata: ${JSON.stringify({ type: "vr.status", vrStatus: effectiveVrStatus(session), vrLastSeenAt: session.vrLastSeenAt?.toISOString() ?? null, vrDeviceName: session.vrDeviceName, vrClientState: session.vrClientState })}\n\n`);
  const unsubscribe = subscribe(session.id, res);
  const keepAlive = setInterval(() => res.write(": keep-alive\n\n"), 25_000);
  req.on("close", () => { clearInterval(keepAlive); unsubscribe(); });
});

/* ------------------------------ scene commands ------------------------------ */

const serializeCommand = (c: { id: string; origin: string; instruction: string | null; changes: unknown; status: string; createdAt: Date; approvedAt: Date | null; deliveredAt: Date | null; completedAt: Date | null; failureReason: string | null }) => ({
  id: c.id, origin: c.origin, instruction: c.instruction, changes: c.changes, status: c.status, createdAt: c.createdAt,
  approvedAt: c.approvedAt, deliveredAt: c.deliveredAt, completedAt: c.completedAt, failureReason: c.failureReason,
});

router.get("/sessions/:id/commands", authorize("THERAPIST"), async (req: AuthRequest, res) => {
  const session = await loadOwnSession(req, param(req, "id"));
  const commands = await prisma.sceneCommand.findMany({ where: { sessionId: session.id }, orderBy: { createdAt: "desc" }, take: 50 });
  res.json({ commands: commands.map(serializeCommand) });
});

function requireLiveVr(session: SessionWithRelations) {
  if (session.status !== "IN_PROGRESS") throw conflict("Scene changes can be sent only during a session in progress.", "INVALID_STATUS");
  if (effectiveVrStatus(session) !== "CONNECTED") throw conflict("No VR application is connected to this session, so nothing can be sent.", "VR_NOT_CONNECTED");
}

function buildChanges(session: SessionWithRelations, requested: Record<string, unknown>) {
  if (!session.scene) throw new HttpError(400, "This session has no scene", "NO_SCENE");
  const current = (session.sceneConfig as SceneConfig | null) ?? defaultConfig(sceneParameters(session.scene));
  configFor(session.scene, requested, current); // validates
  const changes = Object.entries(requested).map(([parameter, value]) => ({ parameter, value, previous: current[parameter] ?? null }));
  if (!changes.length) throw new HttpError(400, "No changes to send", "VALIDATION_ERROR");
  return changes;
}

router.post("/sessions/:id/commands", ...therapistOnly, async (req: AuthRequest, res) => {
  const session = await loadOwnSession(req, param(req, "id"));
  const { changes } = parse(z.object({ changes: z.record(z.string(), z.unknown()) }).strict(), req.body);
  requireLiveVr(session);
  const command = await prisma.sceneCommand.create({
    data: { sessionId: session.id, createdById: req.user!.sub, origin: "THERAPIST", changes: buildChanges(session, changes) as Prisma.InputJsonValue, status: "APPROVED", approvedAt: new Date() },
  });
  await recordEvent(session.id, "THERAPIST", "command.approved", { commandId: command.id });
  publish(session.id, { type: "command.updated", command: { id: command.id, status: command.status } });
  res.status(201).json({ command: serializeCommand(command) });
});

router.post("/sessions/:id/commands/:commandId/:decision", ...therapistOnly, async (req: AuthRequest, res) => {
  const decision = req.params.decision;
  if (decision !== "approve" && decision !== "reject") throw notFound();
  const session = await loadOwnSession(req, param(req, "id"));
  const command = await prisma.sceneCommand.findFirst({ where: { id: param(req, "commandId"), sessionId: session.id, status: "PROPOSED" } });
  if (!command) throw notFound("Proposed change");
  if (decision === "approve") {
    requireLiveVr(session);
    const requested = Object.fromEntries((command.changes as { parameter: string; value: unknown }[]).map((c) => [c.parameter, c.value]));
    buildChanges(session, requested); // re-validate against the current configuration
  }
  const updated = await prisma.sceneCommand.update({
    where: { id: command.id },
    data: decision === "approve" ? { status: "APPROVED", approvedAt: new Date() } : { status: "REJECTED", completedAt: new Date() },
  });
  await recordEvent(session.id, "THERAPIST", decision === "approve" ? "command.approved" : "command.rejected", { commandId: command.id });
  publish(session.id, { type: "command.updated", command: { id: updated.id, status: updated.status } });
  res.json({ command: serializeCommand(updated) });
});

/* ------------------------------- AI assistant ------------------------------- */

router.get("/assistant/status", authorize("THERAPIST"), (_req, res) => {
  const provider = getAssistantProvider();
  res.json({ configured: Boolean(provider), provider: provider?.name ?? null });
});

router.post("/sessions/:id/assistant", ...therapistOnly, async (req: AuthRequest, res) => {
  const session = await loadOwnSession(req, param(req, "id"));
  const { instruction } = parse(z.object({ instruction: z.string().trim().min(3).max(500) }).strict(), req.body);
  const provider = getAssistantProvider();
  if (!provider) {
    return res.status(503).json({ code: "AI_NOT_CONFIGURED", message: "The AI scene assistant is not connected yet. No change was made." });
  }
  if (!session.scene) throw new HttpError(400, "Choose a scene first", "NO_SCENE");
  const parameters = sceneParameters(session.scene);
  const currentConfig = (session.sceneConfig as SceneConfig | null) ?? defaultConfig(parameters);
  const result = await provider.interpret(instruction, { scene: { slug: session.scene.slug, name: session.scene.name, parameters }, currentConfig, sessionStatus: session.status });
  if (result.kind !== "proposal") return res.json({ result });
  const requested = Object.fromEntries(result.changes.map((c) => [c.parameter, c.value]));
  const validation = validateConfig(parameters, requested, currentConfig);
  if (!validation.ok) return res.json({ result: { kind: "unsupported", message: validation.errors.join(" ") } });
  // Proposals always wait for the therapist's approval.
  const command = await prisma.sceneCommand.create({
    data: { sessionId: session.id, createdById: req.user!.sub, origin: "AI_ASSISTANT", instruction, changes: buildChanges(session, requested) as Prisma.InputJsonValue, status: "PROPOSED" },
  });
  publish(session.id, { type: "command.updated", command: { id: command.id, status: command.status } });
  res.status(201).json({ result, command: serializeCommand(command) });
});

export default router;
