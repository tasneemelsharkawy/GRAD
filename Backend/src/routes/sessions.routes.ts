import { Router } from "express";
import { createHash, randomInt } from "node:crypto";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { Prisma } from "../generated/prisma/client.js";
import type { SessionStatus } from "../generated/prisma/client.js";
import { HttpError, conflict, defined, forbidden, notFound, param, parse } from "../lib/http.js";
import { authenticate, type AuthRequest } from "../middleware/auth.middleware.js";
import { requirePermission } from "../lib/permissions.js";
import { authorize } from "../middleware/authorize.middleware.js";
import { requireValidLicense, requireVerifiedTherapist } from "../middleware/therapist.middleware.js";
import { notify } from "../services/notify.js";
import { getActiveScene, requireHeadsetScene, sceneParameters } from "../services/scenes.js";
import { sceneSuggestionsFor, recordSuggestionDecision } from "../services/fearProfile.js";
import { recordEvent } from "../services/events.js";
import { realEnd } from "../services/unfinished.js";
import { validateConfig, defaultConfig } from "../scenes/catalog.js";
import type { SceneConfig } from "../scenes/catalog.js";
import { effectiveVrStatus } from "../services/vrStatus.js";
import { publish, subscribe } from "../services/sessionHub.js";
import { AssistantUnavailable, MOOD_PROMPT_VERSION, PROMPT_VERSION, checkProposal, getAssistantProvider, hasPersonalData } from "../services/assistant/index.js";
import type { Mood } from "../services/assistant/index.js";
import { advise, stillValid } from "../services/eirene.js";
import { PROPOSAL_WINDOW_MS, lockSession, patientStoppedSince } from "../services/commands.js";
import { SYSTEM_ACTOR, actorOf, audit, auditView } from "../services/audit.js";
import { hasActiveLink, mayWatch } from "../services/access.js";
import { requireFreeTime } from "../services/booking.js";
import { endSessionNow, revokeHeadsetKey } from "../services/endSession.js";
import { therapistAway, therapistSeen } from "../services/presence.js";
import { log, logError } from "../lib/logger.js";
import { authorizeLevel, createRecommendation, gateFor, liveSummary, recordAuthorization, refreshOutcome } from "../services/clinical.js";
import type { Language } from "../services/clinical.js";
import { exposureLevel, makesHarder, requestedLevel } from "../services/exposure.js";
import { therapistOverview } from "../services/progress.js";
import { planFromRecommendation } from "../services/recommendations.js";

const router = Router();
router.use(authenticate);

export const sessionInclude = {
  scene: { select: { id: true, slug: true, name: true, category: true, headsetAvailable: true, parameters: true } },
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
    // Set when the session was stopped early: KILL_SWITCH, CONSENT_WITHDRAWN or ACCESS_ENDED.
    endReason: s.endReason,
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
      observation: s.observation,
      feedback: s.feedbackAt ? { pace: s.feedbackPace, note: s.feedbackNote, at: s.feedbackAt } : null,
      authorizedLevel: s.authorizedLevel,
      hasResults: s.exposureSummary != null,
      needsReview: s.needsReviewAt != null,
      summaryShared: s.summaryShared,
      durationMinutes: minutesBetween(s.startedAt, s.endedAt),
      vr: {
        status: effectiveVrStatus(s),
        pairingExpiresAt: s.vrStatus === "WAITING" ? s.vrPairingExpiresAt : null,
        connectedAt: s.vrConnectedAt,
        lastSeenAt: s.vrLastSeenAt,
        deviceName: s.vrDeviceName,
        clientState: s.vrClientState,
        therapistConnected: !therapistAway(s),
        // Live video from the headset is not integrated yet (see docs/VR_INTEGRATION.md).
        streamAvailable: false,
      },
    };
  }
  const shared = s.status === "COMPLETED" && s.summaryShared;
  return {
    ...base,
    feedback: s.feedbackAt ? { pace: s.feedbackPace, note: s.feedbackNote, at: s.feedbackAt } : null,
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

/**
 * Like loadOwnSession, and a therapist also needs the patient's current permission. Every route uses it, except those that
 * stop a session (loadForSafety).
 */
async function loadAccessibleSession(req: AuthRequest, id: string) {
  const session = await loadOwnSession(req, id);
  if (req.user!.role === "THERAPIST" && !(await hasActiveLink(session.therapistId, session.patientId))) throw notFound("Session");
  return session;
}
/** The same rule for lists of a therapist's sessions. */
const accessibleTo = (therapistId: string) => ({ therapistId, patient: { linksAsPatient: { some: { therapistId, status: "ACTIVE" } } } }) satisfies Prisma.TherapySessionWhereInput;
const requestLanguage = (req: AuthRequest): Language => (req.acceptsLanguages("en", "ar") === "ar" ? "ar" : "en");
const overrideReason = z.string().trim().min(10, "Explain the reason in at least 10 characters").max(1000).optional();
/** The exposure level a plan starts with. In a plan the stage decides depth and distance, so only the level counts. */
const plannedLevel = (session: { scene: { parameters: unknown } | null; sceneConfig: unknown }) =>
  session.scene ? exposureLevel(sceneParameters(session.scene), session.sceneConfig as SceneConfig | null) : 1;
const gateTarget = (session: { therapistId: string; patientId: string; sceneId: string | null }) => ({ therapistId: session.therapistId, patientId: session.patientId, sceneId: session.sceneId! });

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
    const [profile, overview, unfinished, today, upcoming, activePatients, pendingRequests, completedThisMonth] = await Promise.all([
      prisma.therapistProfile.findUnique({ where: { userId: sub }, select: { verificationStatus: true } }),
      therapistOverview(sub),
      prisma.therapySession.findMany({ where: { therapistId: sub, status: "IN_PROGRESS", needsReviewAt: { not: null } }, orderBy: { startedAt: "asc" }, include: sessionInclude }),
      prisma.therapySession.findMany({ where: { ...accessibleTo(sub), scheduledAt: { gte: safeStart, lt: dayEnd }, status: { in: ["SCHEDULED", "IN_PROGRESS", "COMPLETED"] } }, orderBy: { scheduledAt: "asc" }, include: sessionInclude }),
      prisma.therapySession.findMany({ where: { ...accessibleTo(sub), scheduledAt: { gte: dayEnd }, status: "SCHEDULED" }, orderBy: { scheduledAt: "asc" }, take: 5, include: sessionInclude }),
      prisma.therapistPatientLink.count({ where: { therapistId: sub, status: "ACTIVE" } }),
      prisma.therapistPatientLink.count({ where: { therapistId: sub, status: "PENDING" } }),
      prisma.therapySession.count({ where: { therapistId: sub, status: "COMPLETED", endedAt: { gte: monthStart } } }),
    ]);
    return res.json({
      verificationStatus: profile?.verificationStatus ?? "INCOMPLETE",
      stats: { sessionsToday: today.filter((s) => s.status !== "COMPLETED").length, activePatients, pendingRequests, completedThisMonth },
      approvals: overview.approvals,
      patientProgress: overview.patients,
      unfinished: unfinished.filter((s) => overview.patients.some((p) => p.patientId === s.patientId)).map((s) => serializeSession(s, role)),
      today: today.map((s) => serializeSession(s, role)),
      upcoming: upcoming.map((s) => serializeSession(s, role)),
    });
  }
  if (role === "PATIENT") {
    const [profile, openHomework, upcoming, completed, pendingRequests, therapists] = await Promise.all([
      prisma.patientProfile.findUnique({ where: { userId: sub }, select: { patientCode: true } }),
      prisma.homeworkTask.findMany({ where: { patientId: sub, status: { in: ["ASSIGNED", "IN_PROGRESS"] } }, orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }], take: 3, select: { id: true, title: true, category: true, status: true, dueAt: true } }),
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
      homework: openHomework,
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
  const where: Prisma.TherapySessionWhereInput = role === "THERAPIST" ? accessibleTo(sub) : { patientId: sub };
  if (role === "THERAPIST" && typeof req.query.patientId === "string") where.patientId = req.query.patientId;
  let orderBy: Prisma.TherapySessionOrderByWithRelationInput = { scheduledAt: "desc" };
  if (scope === "upcoming") { where.status = { in: ["SCHEDULED", "IN_PROGRESS"] }; orderBy = { scheduledAt: "asc" }; }
  else if (scope === "past") where.status = "COMPLETED";
  else if (scope === "cancelled") where.status = "CANCELLED";
  const sessions = await prisma.therapySession.findMany({ where, orderBy, take: Math.min(Number(req.query.limit) || 100, 200), include: sessionInclude });
  res.json({ sessions: sessions.map((s) => serializeSession(s, role)) });
});

router.get("/sessions/:id", authorize("THERAPIST", "PATIENT"), async (req: AuthRequest, res) => {
  const session = await loadAccessibleSession(req, param(req, "id"));
  res.json({ session: serializeSession(session, req.user!.role) });
});

/* --------------------------------- create --------------------------------- */

const futureDate = z.string().datetime({ offset: true, message: "Choose a valid date and time" }).transform((v) => new Date(v));
export const createSchema = z.object({
  patientId: z.string().uuid(),
  sceneId: z.string().uuid().nullable().optional(),
  scheduledAt: futureDate,
  plannedMinutes: z.number().int().min(5).max(180).optional(),
  goal: z.string().trim().max(500).nullable().optional(),
  sceneConfig: z.record(z.string(), z.unknown()).optional(),
  // An approved recommendation to start the plan from.
  recommendationId: z.string().uuid().optional(),
  // The page showed scene suggestions, so the choice is recorded next to them.
  suggestionsShown: z.boolean().optional(),
}).strict();

const DEFAULT_MINUTES = 20;
const therapistOnly = [authorize("THERAPIST"), requireVerifiedTherapist];

router.post("/sessions", ...therapistOnly, requireValidLicense, async (req: AuthRequest, res) => {
  const input = parse(createSchema, req.body);
  if (input.scheduledAt.getTime() < Date.now() - 15 * 60_000) throw new HttpError(400, "Choose a time in the future", "VALIDATION_ERROR");
  const link = await prisma.therapistPatientLink.findUnique({ where: { therapistId_patientId: { therapistId: req.user!.sub, patientId: input.patientId } } });
  if (link?.status !== "ACTIVE") throw forbidden("You can schedule sessions only with patients who accepted your request.", "PATIENT_NOT_LINKED");
  let sceneConfig: SceneConfig | undefined;
  const recommendation = input.recommendationId ? await planFromRecommendation(req.user!.sub, input.patientId, input.recommendationId) : null;
  if (recommendation) {
    if (input.sceneId && input.sceneId !== recommendation.sceneId) throw new HttpError(400, "The recommendation is for a different scene", "VALIDATION_ERROR");
    input.sceneId = recommendation.sceneId;
    sceneConfig = configFor(requireHeadsetScene(await getActiveScene(recommendation.sceneId)), input.sceneConfig, recommendation.config);
  } else if (input.sceneId) sceneConfig = configFor(requireHeadsetScene(await getActiveScene(input.sceneId)), input.sceneConfig);
  // Worked out again here, so the record never depends on what the page claims was suggested.
  const offered = input.suggestionsShown && input.sceneId && !recommendation ? await sceneSuggestionsFor(req.user!.sub, input.patientId) : null;
  const session = await prisma.$transaction(async (tx) => {
    await requireFreeTime(tx, { therapistId: req.user!.sub, patientId: input.patientId, scheduledAt: input.scheduledAt, plannedMinutes: input.plannedMinutes ?? DEFAULT_MINUTES });
    const created = await tx.therapySession.create({
    data: {
      therapistId: req.user!.sub, patientId: input.patientId, scheduledAt: input.scheduledAt,
      ...(input.sceneId && sceneConfig ? { sceneId: input.sceneId, sceneConfig } : {}),
      plannedMinutes: input.plannedMinutes ?? DEFAULT_MINUTES,
      ...(input.goal ? { goal: input.goal } : {}),
      ...(recommendation?.authorizedLevel ? { authorizedLevel: recommendation.authorizedLevel } : {}),
    },
    include: sessionInclude,
    });
    if (recommendation) {
      const applied = await tx.exposureRecommendation.updateMany({ where: { id: recommendation.id, appliedSessionId: null }, data: { appliedSessionId: created.id } });
      if (!applied.count) throw conflict("This recommendation was already used in a session.", "ALREADY_APPLIED");
    }
    if (offered?.suggestions.length) await recordSuggestionDecision(tx, actorOf(req), { therapistId: req.user!.sub, patientId: input.patientId, sceneId: input.sceneId!, offered, decision: "CHOSEN", sessionId: created.id });
    await audit(tx, actorOf(req), { action: "session.created", entityType: "TherapySession", entityId: created.id, patientId: created.patientId, ...(recommendation ? { metadata: { recommendationId: recommendation.id } } : {}) });
    return created;
  });
  await recordEvent(session.id, "THERAPIST", "session.created");
  await notify(input.patientId, "session.scheduled", "New session scheduled", `${fullName(session.therapist)} scheduled a session for ${session.scheduledAt.toISOString()}.`, `/patient/sessions/${session.id}`, { name: fullName(session.therapist), at: session.scheduledAt.toISOString() });
  res.status(201).json({ session: serializeSession(session, "THERAPIST") });
});

/* --------------------------------- update --------------------------------- */

const anxiety = z.number().int().min(0).max(10).nullable();
export const updateSchema = z.object({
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
  observation: z.enum(["CALM", "COPING", "AVOIDANT", "OVERWHELMED"]).nullable().optional(),
  overrideReason,
}).strict();

router.patch("/sessions/:id", ...therapistOnly, async (req: AuthRequest, res) => {
  const session = await loadAccessibleSession(req, param(req, "id"));
  const input = parse(updateSchema, req.body);
  requireStatus(session, ["SCHEDULED", "IN_PROGRESS", "COMPLETED"], "edit");
  const planning = ["scheduledAt", "plannedMinutes", "goal", "sceneId", "sceneConfig"].filter((k) => k in input);
  const preparation = ["checklist", "anxietyBefore"].filter((k) => k in input);
  const results = ["anxietyPeak", "anxietyAfter", "notes", "realWaterTest", "nextStep", "summaryShared", "observation"].filter((k) => k in input);
  if (planning.length && session.status !== "SCHEDULED") throw conflict("The plan and scene settings can be changed only before the session starts. During a session, send scene changes to the VR application instead.", "INVALID_STATUS");
  if (session.status === "IN_PROGRESS" && input.checklist?.consent === false) throw conflict("If the patient withdraws consent during the session, end it with “Consent withdrawn”.", "CONSENT_IN_USE");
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
      if (scene.id !== session.sceneId) requireHeadsetScene(scene);
      data.scene = { connect: { id: scene.id } };
      data.sceneConfig = configFor(scene, input.sceneConfig, scene.id === session.sceneId ? (session.sceneConfig as SceneConfig | null) : null);
    }
  } else if (input.sceneConfig) {
    if (!session.scene) throw new HttpError(400, "Choose a scene first", "NO_SCENE");
    data.sceneConfig = configFor(session.scene, input.sceneConfig, session.sceneConfig as SceneConfig | null);
  }
  if (input.checklist) data.checklist = input.checklist;
  for (const key of ["anxietyBefore", "anxietyPeak", "anxietyAfter", "notes", "realWaterTest", "nextStep", "summaryShared", "observation"] as const) {
    if (input[key] !== undefined) (data as Record<string, unknown>)[key] = input[key];
  }
  // Another scene has its own levels, so an earlier authorisation no longer applies.
  if (input.sceneId !== undefined && input.sceneId !== session.sceneId) data.authorizedLevel = null;
  // A headset loads the plan when it pairs, so once one is waiting or connected a higher level must pass the gate now.
  const level = data.sceneConfig && data.sceneConfig !== Prisma.DbNull
    ? plannedLevel({ scene: input.sceneId ? await getActiveScene(input.sceneId) : session.scene, sceneConfig: data.sceneConfig }) : null;
  const authorization = level != null && ["WAITING", "CONNECTED"].includes(effectiveVrStatus(session))
    ? await authorizeLevel({ ...gateTarget({ ...session, sceneId: input.sceneId ?? session.sceneId }), level, authorizedLevel: data.authorizedLevel === null ? null : session.authorizedLevel, overrideReason: input.overrideReason }) : null;
  const updated = await prisma.$transaction(async (tx) => {
    if (input.scheduledAt || input.plannedMinutes) await requireFreeTime(tx, { sessionId: session.id, therapistId: session.therapistId, patientId: session.patientId, scheduledAt: input.scheduledAt ?? session.scheduledAt, plannedMinutes: input.plannedMinutes ?? session.plannedMinutes });
    await tx.therapySession.update({ where: { id: session.id }, data });
    if (authorization) await recordAuthorization(tx, actorOf(req), session, authorization, "plan");
    // Which fields changed, never their content.
    await audit(tx, actorOf(req), { action: "session.updated", entityType: "TherapySession", entityId: session.id, patientId: session.patientId, metadata: { fields: Object.keys(input).filter((k) => k !== "overrideReason") } });
    return tx.therapySession.findUniqueOrThrow({ where: { id: session.id }, include: sessionInclude });
  });
  if (input.observation !== undefined && updated.status === "COMPLETED") await refreshPendingRecommendation(updated.id);
  if (input.scheduledAt && input.scheduledAt.getTime() !== session.scheduledAt.getTime()) {
    await notify(session.patientId, "session.rescheduled", "Session rescheduled", `Your session with ${fullName(session.therapist)} moved to ${input.scheduledAt.toISOString()}.`, `/patient/sessions/${session.id}`, { name: fullName(session.therapist), at: input.scheduledAt.toISOString() });
  }
  if (input.summaryShared && !session.summaryShared && updated.status === "COMPLETED") {
    await notify(session.patientId, "session.summary", "Session summary available", `${fullName(session.therapist)} shared the summary of your session.`, `/patient/sessions/${session.id}`, { name: fullName(session.therapist) });
  }
  res.json({ session: serializeSession(updated, "THERAPIST") });
});

/** New information about a session (observation, the patient's feedback) updates its recommendation while it is undecided. */
async function refreshPendingRecommendation(sessionId: string) {
  const pending = await prisma.exposureRecommendation.findFirst({ where: { sourceSessionId: sessionId, status: "PENDING" } });
  if (pending) await createRecommendation(pending.therapistId, pending.patientId, pending.sceneId, SYSTEM_ACTOR);
}

export const postSessionsFeedbackBody = z.object({ pace: z.enum(["SLOWER", "SAME", "FASTER"]), note: z.string().trim().max(1000).nullable().optional() }).strict();
/* The patient's own feedback on a finished session. */
router.post("/sessions/:id/feedback", requirePermission("feedback:give"), async (req: AuthRequest, res) => {
  const session = await loadAccessibleSession(req, param(req, "id"));
  requireStatus(session, ["COMPLETED"], "give feedback on");
  const input = parse(postSessionsFeedbackBody, req.body);
  const updated = await prisma.$transaction(async (tx) => {
    await audit(tx, actorOf(req), { action: "feedback.given", entityType: "TherapySession", entityId: session.id, patientId: session.patientId });
    return tx.therapySession.update({ where: { id: session.id }, data: { feedbackPace: input.pace, feedbackNote: input.note || null, feedbackAt: new Date() }, include: sessionInclude });
  });
  if (await hasActiveLink(session.therapistId, session.patientId)) {
    await refreshPendingRecommendation(session.id);
    if (!session.feedbackAt) await notify(session.therapistId, "feedback.received", "Session feedback received", `${fullName(session.patient)} gave feedback on their session.`, `/therapist/sessions/${session.id}`, { name: fullName(session.patient) });
  }
  res.json({ session: serializeSession(updated, "PATIENT") });
});

/* -------------------------------- lifecycle -------------------------------- */

export const postSessionsStartBody = z.object({ overrideReason }).strict();
router.post("/sessions/:id/start", ...therapistOnly, requireValidLicense, async (req: AuthRequest, res) => {
  const session = await loadAccessibleSession(req, param(req, "id"));
  requireStatus(session, ["SCHEDULED"], "start");
  if (!session.scene) throw new HttpError(400, "Choose a scene before starting the session.", "NO_SCENE");
  requireHeadsetScene(session.scene);
  const checklist = session.checklist as Record<string, boolean> | null;
  if (!checklist?.consent || !checklist.healthScreening || !checklist.stopSignal) {
    throw new HttpError(400, "Confirm consent, health screening and the stop signal before starting.", "CHECKLIST_INCOMPLETE");
  }
  const input = parse(postSessionsStartBody, req.body ?? {});
  const authorization = await authorizeLevel({ ...gateTarget(session), level: plannedLevel(session), authorizedLevel: session.authorizedLevel, overrideReason: input.overrideReason });
  const updated = await prisma.$transaction(async (tx) => {
    const started = await tx.therapySession.updateMany({ where: { id: session.id, status: "SCHEDULED" }, data: { status: "IN_PROGRESS", startedAt: new Date(), therapistSeenAt: new Date() } });
    if (!started.count) throw conflict("This session was already started.", "INVALID_STATUS");
    await recordAuthorization(tx, actorOf(req), session, authorization, "start");
    await audit(tx, actorOf(req), { action: "session.started", entityType: "TherapySession", entityId: session.id, patientId: session.patientId, metadata: { level: plannedLevel(session) } });
    return tx.therapySession.findUniqueOrThrow({ where: { id: session.id }, include: sessionInclude });
  });
  await recordEvent(session.id, "THERAPIST", "session.started");
  publish(session.id, { type: "session.updated", status: "IN_PROGRESS" });
  res.json({ session: serializeSession(updated, "THERAPIST") });
});

export const completeSchema = z.object({
  anxietyPeak: anxiety.optional(),
  anxietyAfter: anxiety.optional(),
  notes: z.string().trim().max(5000).nullable().optional(),
  // Result of a behavioural test in real water after VR treatment (research brief 6.4). Private to the therapist.
  realWaterTest: z.string().trim().max(2000).nullable().optional(),
  nextStep: z.enum(["REPEAT", "RAISE", "LOWER", "OTHER"]).nullable().optional(),
  summaryShared: z.boolean().optional(),
  observation: z.enum(["CALM", "COPING", "AVOIDANT", "OVERWHELMED"]).nullable().optional(),
}).strict();

router.post("/sessions/:id/complete", ...therapistOnly, async (req: AuthRequest, res) => {
  const session = await loadAccessibleSession(req, param(req, "id"));
  requireStatus(session, ["IN_PROGRESS"], "complete");
  const input = parse(completeSchema, req.body ?? {});
  // A session that was left open did not last until now.
  const endedAt = session.needsReviewAt ? await realEnd(session) : new Date();
  const updated = await prisma.$transaction(async (tx) => {
    const closed = await tx.therapySession.updateMany({
      // An emergency stop at the same moment wins.
      where: { id: session.id, status: "IN_PROGRESS" },
      data: {
        ...defined(input), status: "COMPLETED", endedAt, needsReviewAt: null, therapistDisconnectedAt: null,
        // End the VR link: issued VR tokens stop working.
        vrTokenVersion: { increment: 1 }, vrPairingCodeHash: null, vrPairingExpiresAt: null,
        vrStatus: session.vrStatus === "CONNECTED" ? "DISCONNECTED" : "NOT_CONNECTED", vrClientState: null,
      },
    });
    if (!closed.count) throw conflict("This session has already ended.", "INVALID_STATUS");
    await tx.sceneCommand.updateMany({ where: { sessionId: session.id, status: { in: ["PROPOSED", "APPROVED", "DELIVERED", "UNCONFIRMED"] } }, data: { status: "EXPIRED", completedAt: new Date() } });
    await audit(tx, actorOf(req), { action: "session.completed", entityType: "TherapySession", entityId: session.id, patientId: session.patientId });
    return tx.therapySession.findUniqueOrThrow({ where: { id: session.id }, include: sessionInclude });
  });
  await recordEvent(session.id, "THERAPIST", "session.completed");
  // Results, report draft and recommendation. A failure here must not undo the completed session; all three can be made again.
  if (await hasActiveLink(session.therapistId, session.patientId)) {
    await refreshOutcome(session.id, requestLanguage(req)).catch(logError("results.prepare_failed"));
  }
  publish(session.id, { type: "session.updated", status: "COMPLETED" });
  publish(session.id, { type: "vr.status", vrStatus: effectiveVrStatus(updated), vrLastSeenAt: updated.vrLastSeenAt?.toISOString() ?? null, vrDeviceName: updated.vrDeviceName, vrClientState: null });
  if (updated.summaryShared) await notify(session.patientId, "session.summary", "Session summary available", `${fullName(session.therapist)} shared the summary of your session.`, `/patient/sessions/${session.id}`, { name: fullName(session.therapist) });
  res.json({ session: serializeSession(updated, "THERAPIST") });
});

export const postSessionsCancelBody = z.object({ reason: z.string().trim().max(300).optional() }).strict();
router.post("/sessions/:id/cancel", authorize("THERAPIST", "PATIENT"), async (req: AuthRequest, res) => {
  const session = await loadAccessibleSession(req, param(req, "id"));
  requireStatus(session, ["SCHEDULED"], "cancel");
  const { reason } = parse(postSessionsCancelBody, req.body ?? {});
  const byTherapist = req.user!.role === "THERAPIST";
  const updated = await prisma.$transaction(async (tx) => {
    // A start at the same moment wins.
    const cancelled = await tx.therapySession.updateMany({ where: { id: session.id, status: "SCHEDULED" }, data: {
      status: "CANCELLED", cancelledAt: new Date(), cancelledById: req.user!.sub,
      cancelReason: reason || (byTherapist ? "Cancelled by therapist" : "Cancelled by patient"),
      vrTokenVersion: { increment: 1 }, vrPairingCodeHash: null, vrPairingExpiresAt: null, vrStatus: "NOT_CONNECTED",
    } });
    if (!cancelled.count) throw conflict("This session has already started or was cancelled.", "INVALID_STATUS");
    await audit(tx, actorOf(req), { action: "session.cancelled", entityType: "TherapySession", entityId: session.id, patientId: session.patientId });
    return tx.therapySession.findUniqueOrThrow({ where: { id: session.id }, include: sessionInclude });
  });
  await recordEvent(session.id, byTherapist ? "THERAPIST" : "SYSTEM", "session.cancelled", { by: req.user!.role });
  await notify(
    byTherapist ? session.patientId : session.therapistId, "session.cancelled", "Session cancelled",
    byTherapist ? `${fullName(session.therapist)} cancelled your session.` : `${fullName(session.patient)} cancelled their session.`,
    byTherapist ? `/patient/sessions/${session.id}` : `/therapist/sessions/${session.id}`,
    { name: fullName(byTherapist ? session.therapist : session.patient), by: req.user!.role },
  );
  res.json({ session: serializeSession(updated, req.user!.role) });
});

/* ------------------------------ stopping at once ------------------------------ */

/** The session for a safety action. Being its therapist is enough: neither a missing link nor a missing verification may block a stop. */
async function loadForSafety(req: AuthRequest, id: string) {
  const session = await prisma.therapySession.findUnique({ where: { id } });
  const { sub, role } = req.user!;
  if (!session || (role === "THERAPIST" && session.therapistId !== sub) || (role === "PATIENT" && session.patientId !== sub)) throw notFound("Session");
  return session;
}
/** An administrator gets the outcome, never the session: it holds clinical content. Nor does a therapist whose access has ended. */
const stopAnswer = async (req: AuthRequest, id: string, r: Awaited<ReturnType<typeof endSessionNow>>) => ({
  ended: r.ended, status: r.status, endReason: r.endReason, headsetReachable: r.headsetReachable, expiredCommands: r.expiredCommands,
  ...(req.user!.role === "ADMIN" || (req.user!.role === "THERAPIST" && !(await hasActiveLink(r.therapistId, r.patientId))) ? {} : { session: serializeSession(await prisma.therapySession.findUniqueOrThrow({ where: { id }, include: sessionInclude }), req.user!.role) }),
});

export const postSessionsKillBody = z.object({ reason: z.string().trim().max(500).optional() }).strict();
/* The emergency stop. It never waits for the headset, and pressing it twice is not an error. */
router.post("/sessions/:id/kill", requirePermission("sessions:kill"), async (req: AuthRequest, res) => {
  const session = await loadForSafety(req, param(req, "id"));
  const { reason } = parse(postSessionsKillBody, req.body ?? {});
  const result = await endSessionNow(session.id, "KILL_SWITCH", actorOf(req), reason);
  if (result.ended) {
    if (result.status === "COMPLETED" && await hasActiveLink(session.therapistId, session.patientId)) await refreshOutcome(session.id, requestLanguage(req)).catch(logError("results.prepare_failed"));
    if (req.user!.role === "ADMIN") await notify(session.therapistId, "session.killed", "Session stopped by an administrator", "An administrator used the emergency stop on one of your sessions.", `/therapist/sessions/${session.id}`);
  }
  res.json(await stopAnswer(req, session.id, result));
});

export const postSessionsWithdrawConsentBody = z.object({}).strict();
/* The patient withdraws consent, on their own page or by telling the therapist. No reason is ever asked for. */
router.post("/sessions/:id/withdraw-consent", requirePermission("consent:withdraw"), async (req: AuthRequest, res) => {
  const session = await loadForSafety(req, param(req, "id"));
  parse(postSessionsWithdrawConsentBody, req.body ?? {});
  const result = await endSessionNow(session.id, "CONSENT_WITHDRAWN", actorOf(req));
  if (result.ended && req.user!.role === "PATIENT") {
    const me = await prisma.user.findUniqueOrThrow({ where: { id: session.patientId }, select: { firstName: true, lastName: true } });
    await notify(session.therapistId, "consent.withdrawn", "Consent withdrawn", `${fullName(me)} withdrew consent, so the session ended.`, `/therapist/sessions/${session.id}`, { name: fullName(me) });
  }
  res.json(await stopAnswer(req, session.id, result));
});

export const postSessionsVrRevokeBody = z.object({ reason: z.string().trim().min(3).max(500) }).strict();
/* A lost or stolen headset: its key stops working at once. The therapist can pair another one. */
router.post("/sessions/:id/vr/revoke", requirePermission("headset:revoke"), async (req: AuthRequest, res) => {
  const session = await loadForSafety(req, param(req, "id"));
  const { reason } = parse(postSessionsVrRevokeBody, req.body);
  if (!session.vrConnectedAt) throw conflict("No headset was ever connected to this session.", "VR_NOT_CONNECTED");
  await revokeHeadsetKey(session.id, actorOf(req), reason);
  if (req.user!.role === "ADMIN") await notify(session.therapistId, "headset.revoked", "Headset key revoked", "An administrator revoked the key of the headset in one of your sessions.", `/therapist/sessions/${session.id}`);
  res.json({ ok: true });
});

export const postSessionsPresenceBody = z.object({}).strict();
/* The therapist's page answers each keep-alive of its live stream with this (see services/presence.ts). */
router.post("/sessions/:id/presence", requirePermission("sessions:attend"), async (req: AuthRequest, res) => {
  const session = await loadAccessibleSession(req, param(req, "id"));
  parse(postSessionsPresenceBody, req.body ?? {});
  await therapistSeen(session.id);
  res.json({ ok: true });
});

/* ------------------------------ VR connection ------------------------------ */

const PAIRING_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const hashPairingCode = (code: string) => createHash("sha256").update(code.toUpperCase()).digest("hex");

export const postSessionsVrPairingBody = z.object({ overrideReason }).strict();
router.post("/sessions/:id/vr/pairing", ...therapistOnly, async (req: AuthRequest, res) => {
  const session = await loadAccessibleSession(req, param(req, "id"));
  requireStatus(session, ["SCHEDULED", "IN_PROGRESS"], "connect a headset to");
  if (!session.scene) throw new HttpError(400, "Choose a scene before connecting the VR application.", "NO_SCENE");
  requireHeadsetScene(session.scene);
  if (effectiveVrStatus(session) === "CONNECTED") throw conflict("A VR application is already connected to this session. Disconnect it first.", "VR_ALREADY_CONNECTED");
  // The headset loads the plan as soon as it pairs, so the gate is checked here as well as at the start.
  const input = parse(postSessionsVrPairingBody, req.body ?? {});
  const authorization = await authorizeLevel({ ...gateTarget(session), level: plannedLevel(session), authorizedLevel: session.authorizedLevel, overrideReason: input.overrideReason });
  const code = Array.from({ length: 6 }, () => PAIRING_ALPHABET[randomInt(PAIRING_ALPHABET.length)]).join("");
  const expiresAt = new Date(Date.now() + 10 * 60_000);
  const updated = await prisma.$transaction(async (tx) => {
    await recordAuthorization(tx, actorOf(req), session, authorization, "pairing");
    await audit(tx, actorOf(req), { action: "vr.pairing_code_issued", entityType: "TherapySession", entityId: session.id, patientId: session.patientId });
    return tx.therapySession.update({
      where: { id: session.id },
      data: { vrPairingCodeHash: hashPairingCode(code), vrPairingExpiresAt: expiresAt, vrStatus: "WAITING", vrTokenVersion: { increment: 1 } },
      include: sessionInclude,
    });
  });
  await recordEvent(session.id, "THERAPIST", "vr.pairing_code_issued");
  publish(session.id, { type: "vr.status", vrStatus: "WAITING", vrLastSeenAt: null, vrDeviceName: null, vrClientState: null });
  // The plain code is returned once and never stored.
  res.status(201).json({ pairingCode: code, expiresAt, session: serializeSession(updated, "THERAPIST") });
});

router.delete("/sessions/:id/vr", ...therapistOnly, async (req: AuthRequest, res) => {
  const session = await loadAccessibleSession(req, param(req, "id"));
  const wasConnected = effectiveVrStatus(session) === "CONNECTED";
  const updated = await prisma.therapySession.update({
    where: { id: session.id },
    data: { vrTokenVersion: { increment: 1 }, vrPairingCodeHash: null, vrPairingExpiresAt: null, vrStatus: wasConnected ? "DISCONNECTED" : "NOT_CONNECTED", vrClientState: null },
    include: sessionInclude,
  });
  await recordEvent(session.id, "THERAPIST", "vr.disconnected_by_therapist");
  await audit(prisma, actorOf(req), { action: "vr.disconnected", entityType: "TherapySession", entityId: session.id, patientId: session.patientId });
  publish(session.id, { type: "vr.status", vrStatus: effectiveVrStatus(updated), vrLastSeenAt: updated.vrLastSeenAt?.toISOString() ?? null, vrDeviceName: updated.vrDeviceName, vrClientState: null });
  res.json({ session: serializeSession(updated, "THERAPIST") });
});

router.get("/sessions/:id/events", requirePermission("telemetry:read"), async (req: AuthRequest, res) => {
  const session = await loadAccessibleSession(req, param(req, "id"));
  await auditView(req, { action: "telemetry.viewed", entityType: "TherapySession", entityId: session.id, patientId: session.patientId });
  const events = await prisma.sessionEvent.findMany({ where: { sessionId: session.id }, orderBy: { createdAt: "desc" }, take: 500 });
  res.json({ events: events.reverse(), purgedAt: session.telemetryPurgedAt });
});

/*
 * The whole session in the order in which it happened, for looking back at it. The same access rule as the live page:
 * only the therapist of the session, and only while the patient gives access.
 */
router.get("/sessions/:id/replay", requirePermission("telemetry:read"), async (req: AuthRequest, res) => {
  const session = await loadAccessibleSession(req, param(req, "id"));
  requireStatus(session, ["COMPLETED"], "replay");
  await auditView(req, { action: "session.replayed", entityType: "TherapySession", entityId: session.id, patientId: session.patientId });
  const rows = await prisma.sessionEvent.findMany({ where: { sessionId: session.id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 5000 });
  // Ratings given offline arrive late; what counts is when they were given.
  const at = (e: (typeof rows)[number]) => { const t = Date.parse(String((e.payload as { occurredAt?: string } | null)?.occurredAt ?? "")); return Number.isNaN(t) ? e.createdAt.getTime() : t; };
  const start = session.startedAt?.getTime() ?? (rows[0] ? at(rows[0]) : 0);
  res.json({
    startedAt: session.startedAt, endedAt: session.endedAt, purgedAt: session.telemetryPurgedAt,
    events: rows.map((e) => ({ id: e.id, source: e.source, type: e.type, payload: e.payload, at: new Date(at(e)), seconds: Math.round((at(e) - start) / 1000) })).sort((a, b) => a.at.getTime() - b.at.getTime()),
  });
});

// Live updates for the therapist's session page (Server-Sent Events).
router.get("/sessions/:id/stream", requirePermission("telemetry:read"), async (req: AuthRequest, res) => {
  const session = await loadAccessibleSession(req, param(req, "id"));
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
  res.write(`event: vr.status\ndata: ${JSON.stringify({ type: "vr.status", vrStatus: effectiveVrStatus(session), vrLastSeenAt: session.vrLastSeenAt?.toISOString() ?? null, vrDeviceName: session.vrDeviceName, vrClientState: session.vrClientState })}\n\n`);
  const unsubscribe = subscribe(session.id, res);
  // Each keep-alive also checks that the therapist still has access, in case the revocation message was missed.
  const keepAlive = setInterval(() => {
    res.write("event: ping\ndata: {}\n\n"); // the page treats silence as an interruption
    mayWatch(session.therapistId, session.patientId).then((allowed) => { if (!allowed) res.end(); }, () => {});
  }, 10_000);
  req.on("close", () => { clearInterval(keepAlive); unsubscribe(); });
});

/* ------------------------------ scene commands ------------------------------ */

const serializeCommand = (c: { id: string; origin: string; instruction: string | null; changes: unknown; status: string; createdAt: Date; approvedAt: Date | null; deliveredAt: Date | null; completedAt: Date | null; failureReason: string | null }) => ({
  id: c.id, origin: c.origin, instruction: c.instruction, changes: c.changes, status: c.status, createdAt: c.createdAt,
  approvedAt: c.approvedAt, deliveredAt: c.deliveredAt, completedAt: c.completedAt, failureReason: c.failureReason,
  // Counted here, because the clock of the therapist's computer may be wrong.
  ...(c.status === "PROPOSED" ? { expiresInSeconds: Math.max(0, Math.ceil((c.createdAt.getTime() + PROPOSAL_WINDOW_MS - Date.now()) / 1000)) } : {}),
});

router.get("/sessions/:id/commands", authorize("THERAPIST"), async (req: AuthRequest, res) => {
  const session = await loadAccessibleSession(req, param(req, "id"));
  const commands = await prisma.sceneCommand.findMany({ where: { sessionId: session.id }, orderBy: { createdAt: "desc" }, take: 50 });
  // A proposal says which of its changes make the scene harder, so that nobody approves one by mistake.
  const parameters = session.scene ? sceneParameters(session.scene) : [];
  const marked = (changes: unknown) => (changes as { parameter: string; value: unknown; previous: unknown }[]).map((c) => {
    const def = parameters.find((p) => p.key === c.parameter);
    return { ...c, harder: def ? makesHarder(def, c.previous, c.value) : false };
  });
  res.json({ commands: commands.map((c) => serializeCommand(c.status === "PROPOSED" ? { ...c, changes: marked(c.changes) } : c)) });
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

/** The gate for a change during the session. It also counts how the current session has gone so far. */
async function authorizeChanges(session: SessionWithRelations, changes: Record<string, unknown>, reason: string | undefined) {
  const parameters = sceneParameters(session.scene!);
  const current = (session.sceneConfig as SceneConfig | null) ?? defaultConfig(parameters);
  const level = requestedLevel(parameters, changes, current);
  // Easing is always possible, and staying at the running level needs no new permission.
  if (level == null || level <= exposureLevel(parameters, current)) return null;
  return authorizeLevel({ ...gateTarget(session), level, authorizedLevel: session.authorizedLevel, overrideReason: reason, live: session });
}
const changesSchema = z.record(z.string(), z.unknown());

export const postSessionsCommandsBody = z.object({
  changes: changesSchema, overrideReason, idempotencyKey: z.string().regex(/^[\w-]{8,64}$/).optional(),
  // Set when the therapist confirmed a suggestion of Eirene: the values it was made for.
  eirene: z.object({ previous: changesSchema }).strict().optional(),
}).strict();
router.post("/sessions/:id/commands", ...therapistOnly, async (req: AuthRequest, res) => {
  const session = await loadAccessibleSession(req, param(req, "id"));
  // The page makes one key per change it wants. The same request sent again (a retry, a double click) finds the first command.
  const input = parse(postSessionsCommandsBody, req.body);
  const earlier = async () => {
    const found = input.idempotencyKey ? await prisma.sceneCommand.findUnique({ where: { sessionId_idempotencyKey: { sessionId: session.id, idempotencyKey: input.idempotencyKey } } }) : null;
    if (!found) return null;
    const same = JSON.stringify(Object.fromEntries((found.changes as { parameter: string; value: unknown }[]).map((c) => [c.parameter, c.value]))) === JSON.stringify(input.changes);
    if (!same) throw conflict("This key was already used for another change.", "IDEMPOTENCY_KEY_REUSED");
    return found;
  };
  const repeated = await earlier();
  if (repeated) return res.json({ command: serializeCommand(repeated) });
  requireLiveVr(session);
  await therapistSeen(session.id);
  const changes = buildChanges(session, input.changes);
  if (input.eirene) {
    const parameters = sceneParameters(session.scene!);
    const fresh = await adviceFor(session, null);
    if (!stillValid(input.changes, input.eirene.previous, (session.sceneConfig as SceneConfig | null) ?? defaultConfig(parameters), parameters, () => fresh)) throw conflict("This suggestion no longer fits. Look at the newest one.", "PROPOSAL_OUTDATED");
  }
  const authorization = await authorizeChanges(session, input.changes, input.overrideReason);
  const command = await prisma.$transaction(async (tx) => {
    if (authorization) await recordAuthorization(tx, actorOf(req), session, authorization, "live");
    const created = await tx.sceneCommand.create({
      data: { sessionId: session.id, createdById: req.user!.sub, origin: "THERAPIST", changes: changes as Prisma.InputJsonValue, status: "APPROVED", approvedAt: new Date(), approvedById: req.user!.sub, ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}) },
    });
    await audit(tx, actorOf(req), { action: "command.sent", entityType: "SceneCommand", entityId: created.id, patientId: session.patientId, metadata: { sessionId: session.id, changes, ...(input.eirene ? { suggestedBy: "EIRENE" } : {}) } as Prisma.InputJsonValue });
    return created;
  }).catch(async (error) => {
    // Two copies arrived together: the database let one through.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return { duplicateOf: await earlier() };
    throw error;
  });
  if ("duplicateOf" in command) {
    if (!command.duplicateOf) throw conflict("Something went wrong. Please try again.");
    return res.json({ command: serializeCommand(command.duplicateOf) });
  }
  await recordEvent(session.id, "THERAPIST", "command.approved", { commandId: command.id });
  publish(session.id, { type: "command.updated", command: { id: command.id, status: command.status } });
  res.status(201).json({ command: serializeCommand(command) });
});

export const postSessionsCommandsDecisionBody = z.object({ changes: changesSchema.optional(), overrideReason, note: z.string().trim().max(1000).optional() }).strict();
/* The therapist's decision on a change the assistant proposed: approve it, change it and then approve it, or reject it. */
router.post("/sessions/:id/commands/:commandId/:decision", ...therapistOnly, async (req: AuthRequest, res) => {
  const decision = req.params.decision;
  if (decision !== "approve" && decision !== "reject" && decision !== "modify") throw notFound();
  const session = await loadAccessibleSession(req, param(req, "id"));
  const input = parse(postSessionsCommandsDecisionBody, req.body ?? {});
  if (decision === "modify" && !input.changes) throw new HttpError(400, "No changes to send", "VALIDATION_ERROR");
  const command = await prisma.sceneCommand.findFirst({ where: { id: param(req, "commandId"), sessionId: session.id, status: { in: ["PROPOSED", "EXPIRED"] }, origin: "AI_ASSISTANT" } });
  if (!command) throw notFound("Proposed change");
  // The age is checked here too: the job that marks old proposals runs only every few seconds.
  if (command.status === "EXPIRED" || (decision !== "reject" && Date.now() - command.createdAt.getTime() > PROPOSAL_WINDOW_MS)) throw conflict("This suggestion is no longer valid. Ask the assistant again, or change the scene by hand.", "PROPOSAL_OUTDATED");
  let changes: ReturnType<typeof buildChanges> | null = null;
  let authorization: Awaited<ReturnType<typeof authorizeChanges>> = null;
  if (decision !== "reject") {
    requireLiveVr(session);
    // The therapist judged "from 5 to 7 m". When the scene has moved on, the same value can mean something else.
    if (decision === "approve") {
      const now = (session.sceneConfig as SceneConfig | null) ?? (session.scene ? defaultConfig(sceneParameters(session.scene)) : {});
      if ((command.changes as { parameter: string; previous: unknown }[]).some((c) => (now[c.parameter] ?? null) !== c.previous)) throw conflict("The scene has changed since this was suggested. Ask the assistant again.", "PROPOSAL_OUTDATED");
    }
    const requested = decision === "modify" ? input.changes! : Object.fromEntries((command.changes as { parameter: string; value: unknown }[]).map((c) => [c.parameter, c.value]));
    changes = buildChanges(session, requested); // validated against the current configuration
    authorization = await authorizeChanges(session, requested, input.overrideReason);
  }
  const updated = await prisma.$transaction(async (tx) => {
    await lockSession(tx, session.id); // a patient's stop at this moment either comes first and wins, or cancels this change
    // Only one decision counts, even when two arrive together.
    const decided = await tx.sceneCommand.updateMany({
      where: { id: command.id, status: "PROPOSED" },
      data: changes ? { status: "APPROVED", approvedAt: new Date(), approvedById: req.user!.sub, changes: changes as Prisma.InputJsonValue } : { status: "REJECTED", completedAt: new Date() },
    });
    if (!decided.count) throw notFound("Proposed change");
    if (authorization) await recordAuthorization(tx, actorOf(req), session, authorization, "live");
    await audit(tx, actorOf(req), {
      action: decision === "reject" ? "command.rejected" : decision === "modify" ? "command.modified" : "command.approved", entityType: "SceneCommand", entityId: command.id, patientId: session.patientId, reason: input.note || null,
      metadata: { sessionId: session.id, origin: command.origin, proposed: command.changes, ...(changes ? { final: changes } : {}) } as Prisma.InputJsonValue,
    });
    return tx.sceneCommand.findUniqueOrThrow({ where: { id: command.id } });
  });
  await recordEvent(session.id, "THERAPIST", changes ? "command.approved" : "command.rejected", { commandId: command.id });
  publish(session.id, { type: "command.updated", command: { id: updated.id, status: updated.status } });
  res.json({ command: serializeCommand(updated) });
});

/* ------------------------------- AI assistant ------------------------------- */

router.get("/assistant/status", authorize("THERAPIST"), async (_req, res) => {
  const provider = await getAssistantProvider();
  res.json({ configured: Boolean(provider), provider: provider?.name ?? null });
});

export const postSessionsAssistantBody = z.object({ instruction: z.string().trim().min(3).max(500) }).strict();
router.post("/sessions/:id/assistant", ...therapistOnly, async (req: AuthRequest, res) => {
  const session = await loadAccessibleSession(req, param(req, "id"));
  const { instruction } = parse(postSessionsAssistantBody, req.body);
  const provider = await getAssistantProvider();
  if (!provider) {
    return res.status(503).json({ code: "AI_NOT_CONFIGURED", message: "The AI scene assistant is not connected yet. No change was made." });
  }
  if (!session.scene) throw new HttpError(400, "Choose a scene first", "NO_SCENE");
  requireLiveVr(session); // otherwise nobody could approve the proposal
  if (hasPersonalData(instruction, session.patient)) throw new HttpError(400, "Leave out names, numbers and addresses that identify the patient. Nothing was sent to the assistant.", "PERSONAL_DATA");
  const parameters = sceneParameters(session.scene);
  const configOf = (row: SessionWithRelations) => (row.sceneConfig as SceneConfig | null) ?? defaultConfig(parameters);
  const askedAt = new Date();
  const answer = await provider.interpret(instruction, { scene: { slug: session.scene.slug, name: session.scene.name, parameters }, currentConfig: configOf(session), sessionStatus: session.status })
    .catch((error: unknown) => {
      if (!(error instanceof AssistantUnavailable)) throw error;
      log("warn", "assistant.no_answer", { provider: provider.name, model: provider.model, error });
      throw new HttpError(503, "The assistant has no suggestion right now. No change was made. Please adjust the scene by hand.", "AI_UNAVAILABLE");
    });
  if (answer.kind !== "proposal") return res.json({ result: answer });
  const modelVersion = await provider.modelVersion();
  // The model took its time: the session may have ended, the headset may be gone, or the scene may have changed.
  const now = await loadAccessibleSession(req, session.id);
  requireLiveVr(now);
  if (now.sceneId !== session.sceneId) throw conflict("The scene has changed since this was suggested. Ask the assistant again.", "PROPOSAL_OUTDATED");
  const current = configOf(now);
  const checked = checkProposal(parameters, current, answer);
  if ("refusal" in checked) {
    log("info", "assistant.proposal_discarded", { provider: provider.name, model: provider.model });
    return res.json({ result: checked.refusal });
  }
  const changes = buildChanges(now, checked.changes);
  const harder = parameters.filter((p) => p.key in checked.changes && makesHarder(p, current[p.key] ?? p.default, checked.changes[p.key])).map((p) => p.key);
  // Proposals always wait for the therapist's approval. A new one replaces those still waiting.
  const { command, replaced } = await prisma.$transaction(async (tx) => {
    await lockSession(tx, session.id);
    if (await patientStoppedSince(tx, session.id, askedAt)) throw conflict("The patient stopped or paused in the meantime, so the suggestion was discarded.", "PROPOSAL_OUTDATED");
    const waiting = await tx.sceneCommand.findMany({ where: { sessionId: session.id, status: "PROPOSED" }, select: { id: true } });
    await tx.sceneCommand.updateMany({ where: { id: { in: waiting.map((c) => c.id) }, status: "PROPOSED" }, data: { status: "EXPIRED", completedAt: new Date() } });
    const created = await tx.sceneCommand.create({
      data: { sessionId: session.id, createdById: req.user!.sub, origin: "AI_ASSISTANT", instruction, changes: changes as Prisma.InputJsonValue, status: "PROPOSED" },
    });
    await audit(tx, actorOf(req), { action: "command.proposed", entityType: "SceneCommand", entityId: created.id, patientId: session.patientId, metadata: { sessionId: session.id, provider: provider.name, model: provider.model, modelVersion, promptVersion: PROMPT_VERSION, intent: answer.intent, harder, changes } as Prisma.InputJsonValue });
    return { command: created, replaced: waiting };
  });
  for (const c of replaced) publish(session.id, { type: "command.updated", command: { id: c.id, status: "EXPIRED" } });
  publish(session.id, { type: "command.updated", command: { id: command.id, status: command.status } });
  res.status(201).json({ result: { kind: "proposal", intent: answer.intent }, command: serializeCommand(command) });
});

/* ---------------------------------- Eirene ---------------------------------- */

/** Eirene's view of the running session. Easing suggestions may also follow from what the therapist wrote (`mood`). */
async function adviceFor(session: SessionWithRelations, mood: Mood | null) {
  const parameters = sceneParameters(session.scene!);
  const config = (session.sceneConfig as SceneConfig | null) ?? defaultConfig(parameters);
  const level = exposureLevel(parameters, config);
  const [summary, gate, latest] = await Promise.all([
    liveSummary(session), gateFor(session.therapistId, session.patientId, session.scene!.id, level + 1, session),
    prisma.sessionEvent.groupBy({ by: ["type"], where: { sessionId: session.id, type: { in: ["vr.suds.reported", "vr.patient.stop_requested"] } }, _max: { createdAt: true } }),
  ]);
  const age = (type: string) => { const at = latest.find((e) => e.type === type)?._max.createdAt; return at ? (Date.now() - at.getTime()) / 1000 : null; };
  return advise({
    parameters, config, level, rule: gate.rule, nextLevelOpen: gate.allowed, mood,
    atLevel: summary?.levels.find((l) => l.level === level) ?? null, sick: summary?.cybersickness === "strong",
    ratingAgeSeconds: age("vr.suds.reported"), stopAgeSeconds: age("vr.patient.stop_requested"),
  });
}
/** Eirene is off wherever the assistant is off, so never on in production. */
async function requireEirene(session: SessionWithRelations) {
  const provider = await getAssistantProvider();
  if (!provider) throw new HttpError(503, "Eirene isn't switched on. No change was made.", "AI_NOT_CONFIGURED");
  if (!session.scene) throw new HttpError(400, "Choose a scene first", "NO_SCENE");
  requireLiveVr(session);
  return provider;
}

router.get("/sessions/:id/eirene", ...therapistOnly, async (req: AuthRequest, res) => {
  const session = await loadAccessibleSession(req, param(req, "id"));
  await requireEirene(session);
  res.json({ advice: await adviceFor(session, null) });
});

/** A message that the model reads, or one of the page's buttons, whose meaning is known: those need no model and answer at once. */
export const postSessionsEireneBody = z.union([
  z.object({ message: z.string().trim().min(2).max(500) }).strict(),
  z.object({ feeling: z.enum(["comfortable", "coping", "struggling"]) }).strict(),
]);
router.post("/sessions/:id/eirene", ...therapistOnly, async (req: AuthRequest, res) => {
  const session = await loadAccessibleSession(req, param(req, "id"));
  const input = parse(postSessionsEireneBody, req.body);
  const provider = await requireEirene(session);
  if ("feeling" in input) {
    const advice = await adviceFor(session, input.feeling);
    await audit(prisma, actorOf(req), { action: "eirene.suggested", entityType: "TherapySession", entityId: session.id, patientId: session.patientId, metadata: { mood: input.feeling, state: advice.state, suggestions: advice.suggestions } as Prisma.InputJsonValue });
    return res.json({ advice, understood: true });
  }
  const { message } = input;
  if (hasPersonalData(message, session.patient)) throw new HttpError(400, "Leave out names, numbers and addresses that identify the patient. Nothing was sent to the assistant.", "PERSONAL_DATA");
  const mood = await provider.readMood(message).catch((error: unknown) => {
    if (!(error instanceof AssistantUnavailable)) throw error;
    log("warn", "eirene.no_answer", { provider: provider.name, model: provider.model, error });
    return null; // her rules work without it
  });
  const modelVersion = await provider.modelVersion();
  const now = await loadAccessibleSession(req, session.id); // the model took its time
  await requireEirene(now);
  const advice = await adviceFor(now, mood);
  await audit(prisma, actorOf(req), { action: "eirene.suggested", entityType: "TherapySession", entityId: session.id, patientId: session.patientId, metadata: { provider: provider.name, model: provider.model, modelVersion, promptVersion: MOOD_PROMPT_VERSION, mood, state: advice.state, suggestions: advice.suggestions } as Prisma.InputJsonValue });
  res.json({ advice, understood: mood != null });
});

export default router;
