import { prisma } from "../lib/prisma.js";
import type { Prisma } from "../generated/prisma/client.js";
import { HttpError } from "../lib/http.js";
import { defaultConfig } from "../scenes/catalog.js";
import type { SceneConfig } from "../scenes/catalog.js";
import { sceneParameters } from "./scenes.js";
import { exposureLevel, summarizeExposure } from "./exposure.js";
import type { ExposureSummary } from "./exposure.js";
import { DEFAULT_RULE, RULES_VERSION, closeAfterStop, evaluateGate } from "./gate.js";
import type { Gate, GateRule } from "./gate.js";
import { ENGINE, recommend } from "./adaptive.js";
import type { Preferences } from "./adaptive.js";
import { buildReport, REPORT_ENGINE } from "./report.js";
import { audit, SYSTEM_ACTOR } from "./audit.js";
import type { Actor } from "./audit.js";

type Tx = Prisma.TransactionClient;
type SceneRow = { id: string; parameters: unknown };
export type GateSession = { id: string; therapistId: string; patientId: string; sceneId: string | null; authorizedLevel: number | null; startedAt: Date | null; sceneConfig: unknown; scene: SceneRow | null };
export const json = (value: unknown) => value as Prisma.InputJsonValue;

/* ------------------------------- results ------------------------------- */

// Events about the connection itself; a session that has only these has no results.
const CONNECTION_EVENTS = ["vr.connected", "vr.reconnected", "vr.disconnected", "vr.state_changed", "command.applied", "command.failed"];

/** Computes the results of a session from its stored headset events. Returns null when the headset sent none. */
async function computeSummary(session: { id: string; endedAt: Date | null; sceneConfig: unknown; scene: SceneRow | null }): Promise<ExposureSummary | null> {
  // Only headset events are read. Therapist notes are never part of this query, or of anything built on it.
  const events = await prisma.sessionEvent.findMany({ where: { sessionId: session.id, source: "VR_CLIENT", type: { notIn: CONNECTION_EVENTS } }, orderBy: { createdAt: "asc" }, select: { type: true, payload: true, createdAt: true } });
  if (!events.length) return null;
  const parameters = session.scene ? sceneParameters(session.scene) : [];
  let config = session.sceneConfig as SceneConfig | null;
  return summarizeExposure(events, exposureLevel(parameters, config), session.endedAt, (applied) => {
    config = { ...(config ?? defaultConfig(parameters)), ...applied } as SceneConfig;
    return exposureLevel(parameters, config);
  });
}

/** How the running session has gone so far. */
export const liveSummary = (session: GateSession) => computeSummary({ ...session, endedAt: new Date() });

type SummarySource = { id: string; status: string; endedAt: Date | null; exposureSummary: unknown; telemetryPurgedAt: Date | null; sceneConfig: unknown; scene: SceneRow | null };
/** The stored summary of a completed session, computed once if it is missing. It outlives the raw events. */
export async function summaryOf(session: SummarySource): Promise<ExposureSummary | null> {
  if (session.exposureSummary) return session.exposureSummary as ExposureSummary;
  if (session.status !== "COMPLETED" || session.telemetryPurgedAt) return null;
  const summary = await computeSummary(session);
  if (summary) await prisma.therapySession.update({ where: { id: session.id }, data: { exposureSummary: json(summary) } });
  return summary;
}

export const historySelect = { id: true, status: true, startedAt: true, endedAt: true, exposureSummary: true, telemetryPurgedAt: true, sceneConfig: true, sceneId: true, scene: { select: { id: true, parameters: true } } } as const;

/** Results of this pair's completed sessions in one scene, oldest first. Other therapists' sessions are never used. */
async function sceneHistory(therapistId: string, patientId: string, sceneId: string) {
  const sessions = await prisma.therapySession.findMany({ where: { therapistId, patientId, sceneId, status: "COMPLETED" }, orderBy: { endedAt: "asc" }, select: historySelect });
  const results: { id: string; summary: ExposureSummary }[] = [];
  for (const s of sessions) { const summary = await summaryOf(s); if (summary) results.push({ id: s.id, summary }); }
  return results;
}

/* ------------------------------ stage gate ------------------------------ */

export async function gateRuleFor(therapistId: string, patientId: string): Promise<GateRule & { isDefault: boolean }> {
  const row = await prisma.stageGateRule.findUnique({ where: { therapistId_patientId: { therapistId, patientId } } });
  if (!row) return { ...DEFAULT_RULE, isDefault: true };
  const { maxEndSuds, maxPeakSuds, minStageSeconds, minSuccessfulVisits, maxStopRequests, maxLevelJump, levelCeiling } = row;
  return { maxEndSuds, maxPeakSuds, minStageSeconds, minSuccessfulVisits, maxStopRequests, maxLevelJump, levelCeiling, isDefault: false };
}

export async function gateFor(therapistId: string, patientId: string, sceneId: string, targetLevel: number, live?: GateSession): Promise<Gate> {
  const [{ isDefault: _, ...rule }, history] = await Promise.all([gateRuleFor(therapistId, patientId), sceneHistory(therapistId, patientId, sceneId)]);
  const summaries = history.map((h) => h.summary);
  const now = live ? await computeSummary({ ...live, endedAt: new Date() }) : null;
  if (now) summaries.push(now);
  const gate = evaluateGate(summaries, rule, targetLevel);
  return now ? closeAfterStop(gate, now) : gate;
}

export type Authorization = { level: number; override: { reason: string; gate: Gate } | null };

/**
 * Lets a level through when its criteria are met, or when the therapist gives a reason. Otherwise answers 409 with the
 * criteria, so the page can show what is missing and ask for the reason. Nothing else in the system can open a level.
 */
export async function authorizeLevel(args: { therapistId: string; patientId: string; sceneId: string; level: number; authorizedLevel?: number | null; overrideReason?: string | undefined; live?: GateSession }): Promise<Authorization> {
  const { level, authorizedLevel } = args;
  if (authorizedLevel != null && level <= authorizedLevel) return { level: authorizedLevel, override: null };
  if (level <= 1) return { level: 1, override: null };
  const gate = await gateFor(args.therapistId, args.patientId, args.sceneId, level, args.live);
  if (gate.allowed) return { level, override: null };
  if (!args.overrideReason) throw new HttpError(409, `Level ${level} is not open for this patient yet. Meet the criteria or record a reason to override them.`, "STAGE_GATE_BLOCKED", gate);
  return { level, override: { reason: args.overrideReason, gate } };
}

/** Writes an override and its reason to the audit log, inside the transaction that makes the change. */
export async function auditOverride(tx: Tx, actor: Actor, authorization: Authorization, target: { entityType: string; entityId: string; patientId: string; at: string }) {
  if (!authorization.override) return;
  const { reason, gate } = authorization.override;
  await audit(tx, actor, {
    action: "gate.overridden", entityType: target.entityType, entityId: target.entityId, patientId: target.patientId, reason,
    metadata: json({ at: target.at, level: authorization.level, allowedLevel: gate.maxAllowedLevel, unmet: gate.criteria.filter((c) => !c.met) }),
  });
}
export async function recordAuthorization(tx: Tx, actor: Actor, session: { id: string; patientId: string }, authorization: Authorization, at: string) {
  await tx.therapySession.update({ where: { id: session.id }, data: { authorizedLevel: authorization.level } });
  await auditOverride(tx, actor, authorization, { entityType: "TherapySession", entityId: session.id, patientId: session.patientId, at });
}

/* ------------------------------ after a session ------------------------------ */

export async function createRecommendation(therapistId: string, patientId: string, sceneId: string, actor: Actor) {
  const history = await sceneHistory(therapistId, patientId, sceneId);
  const last = history[history.length - 1];
  if (!last) throw new HttpError(409, "There are no headset results for this scene yet, so there is nothing to base a recommendation on.", "NO_RESULTS");
  const [session, { isDefault: _, ...rule }, profile, homework] = await Promise.all([
    // An explicit list of columns: private notes are never loaded here.
    prisma.therapySession.findUniqueOrThrow({ where: { id: last.id }, select: { sceneConfig: true, anxietyBefore: true, anxietyAfter: true, observation: true, feedbackPace: true, scene: { select: { parameters: true } } } }),
    gateRuleFor(therapistId, patientId),
    prisma.patientProfile.findUnique({ where: { userId: patientId }, select: { exposurePreferences: true } }),
    prisma.homeworkTask.findFirst({ where: { therapistId, patientId, category: "REAL_WORLD", status: "COMPLETED", preSuds: { not: null }, postSuds: { not: null } }, orderBy: { completedAt: "desc" }, select: { preSuds: true, postSuds: true } }),
  ]);
  const parameters = sceneParameters(session.scene!);
  const result = recommend({
    parameters, config: (session.sceneConfig as SceneConfig | null) ?? defaultConfig(parameters), history: history.map((h) => h.summary), rule,
    anxietyBefore: session.anxietyBefore, anxietyAfter: session.anxietyAfter, observation: session.observation, feedbackPace: session.feedbackPace,
    preferences: (profile?.exposurePreferences as Preferences | null) ?? {}, homework: homework ? { preSuds: homework.preSuds!, postSuds: homework.postSuds! } : null,
  });
  return prisma.$transaction(async (tx) => {
    // One open recommendation per patient and scene: a newer one replaces the undecided one.
    await tx.exposureRecommendation.updateMany({ where: { therapistId, patientId, sceneId, status: "PENDING" }, data: { status: "SUPERSEDED" } });
    const created = await tx.exposureRecommendation.create({
      data: { therapistId, patientId, sceneId, sourceSessionId: last.id, engine: ENGINE, direction: result.direction, currentLevel: result.currentLevel, proposedLevel: result.proposedLevel, changes: json(result.changes), factors: json(result.factors) },
    });
    await audit(tx, actor, { action: "recommendation.created", entityType: "ExposureRecommendation", entityId: created.id, patientId, metadata: { engine: ENGINE, direction: result.direction, proposedLevel: result.proposedLevel } });
    return created;
  });
}

export type Language = "en" | "ar";
export async function draftReport(sessionId: string, language: Language, actor: Actor) {
  const session = await prisma.therapySession.findUniqueOrThrow({
    where: { id: sessionId },
    // An explicit list of columns: the private notes are never loaded for a report.
    select: { ...historySelect, patientId: true, plannedMinutes: true, scene: { select: { id: true, slug: true, name: true, parameters: true } } },
  });
  const summary = await summaryOf(session);
  if (!summary) throw new HttpError(409, "The headset sent no results for this session, so there is nothing to report.", "NO_RESULTS");
  const { facts, sections } = buildReport({ scene: session.scene, startedAt: session.startedAt, endedAt: session.endedAt, plannedMinutes: session.plannedMinutes, summary }, language);
  return prisma.$transaction(async (tx) => {
    const data = { language, engine: REPORT_ENGINE, rulesVersion: RULES_VERSION, facts: json(facts), sections: json(sections), editedAt: null };
    const updated = await tx.sessionReport.updateMany({ where: { sessionId, status: "DRAFT" }, data });
    if (!updated.count) {
      if (await tx.sessionReport.findUnique({ where: { sessionId }, select: { id: true } })) throw new HttpError(409, "This report was approved and can no longer be changed.", "REPORT_APPROVED");
      await tx.sessionReport.create({ data: { sessionId, ...data } });
    }
    const report = await tx.sessionReport.findUniqueOrThrow({ where: { sessionId } });
    await audit(tx, actor, { action: "report.drafted", entityType: "SessionReport", entityId: report.id, patientId: session.patientId, metadata: { language, engine: REPORT_ENGINE } });
    return report;
  });
}

/** Refreshes results, the report draft and the recommendation of a completed session. Also runs when late telemetry arrives. */
export async function refreshOutcome(sessionId: string, language: Language = "en") {
  const session = await prisma.therapySession.findUniqueOrThrow({ where: { id: sessionId }, select: { ...historySelect, therapistId: true, patientId: true, report: { select: { status: true, editedAt: true, language: true } } } });
  if (session.status !== "COMPLETED" || session.telemetryPurgedAt) return;
  const summary = await computeSummary(session);
  if (!summary) return;
  await prisma.therapySession.update({ where: { id: session.id }, data: { exposureSummary: json(summary) } });
  // Never overwrite what the therapist wrote or decided.
  if (!session.report || (session.report.status === "DRAFT" && !session.report.editedAt)) await draftReport(session.id, (session.report?.language as Language | undefined) ?? language, SYSTEM_ACTOR);
  const decided = await prisma.exposureRecommendation.count({ where: { sourceSessionId: session.id, status: { in: ["APPROVED", "MODIFIED", "REJECTED"] } } });
  if (session.sceneId && !decided) await createRecommendation(session.therapistId, session.patientId, session.sceneId, SYSTEM_ACTOR);
}
