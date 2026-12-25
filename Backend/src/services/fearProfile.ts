import { prisma } from "../lib/prisma.js";
import type { Prisma } from "../generated/prisma/client.js";
import type { Fear, MotionSickness, Trigger } from "../scenes/pathways.js";
import { gateRuleFor, historySelect, json, summaryOf } from "./clinical.js";
import { highestLevel } from "./exposure.js";
import type { ExposureSummary } from "./exposure.js";
import { sceneParameters } from "./scenes.js";
import { audit } from "./audit.js";
import type { Actor } from "./audit.js";
import { SUGGESTION_ENGINE, suggestScenes } from "./sceneSuggestions.js";

type Tx = Prisma.TransactionClient;

export async function fearProfileFor(therapistId: string, patientId: string) {
  const row = await prisma.fearProfile.findUnique({ where: { therapistId_patientId: { therapistId, patientId } } });
  if (!row) return null;
  return { fears: row.fears as Record<Fear, number>, triggers: row.triggers as Trigger[], motionSickness: row.motionSickness as MotionSickness, goal: row.goal as Fear | null, goalNote: row.goalNote, updatedAt: row.updatedAt };
}

/** Suggestions for the next session, worked out fresh each time from this therapist's own records of the patient. */
export async function sceneSuggestionsFor(therapistId: string, patientId: string) {
  const [profile, scenes, sessions, { isDefault: _, ...rule }, homework, rejections] = await Promise.all([
    fearProfileFor(therapistId, patientId),
    prisma.scene.findMany({ where: { isActive: true }, orderBy: { sortOrder: "asc" } }),
    // An explicit list of columns: private notes are never loaded here.
    prisma.therapySession.findMany({ where: { therapistId, patientId, status: "COMPLETED" }, orderBy: { endedAt: "asc" }, select: { ...historySelect, observation: true, feedbackPace: true } }),
    gateRuleFor(therapistId, patientId),
    prisma.homeworkTask.findFirst({ where: { therapistId, patientId, category: "REAL_WORLD", status: "COMPLETED", preSuds: { not: null }, postSuds: { not: null } }, orderBy: { completedAt: "desc" }, select: { preSuds: true, postSuds: true } }),
    prisma.sceneSuggestionDecision.findMany({ where: { therapistId, patientId, decision: "REJECTED" }, select: { sceneId: true, createdAt: true } }),
  ]);
  const slugOf = new Map(scenes.map((s) => [s.id, s.slug]));
  const history: Record<string, ExposureSummary[]> = {};
  let latest: Parameters<typeof suggestScenes>[0]["latest"] = null;
  for (const s of sessions) {
    const summary = await summaryOf(s);
    const slug = (s.sceneId && slugOf.get(s.sceneId)) || null;
    if (summary && slug) (history[slug] ??= []).push(summary);
    latest = { slug, summary, observation: s.observation, feedbackPace: s.feedbackPace };
  }
  // A rejection holds until there is something new to go on.
  const news = Math.max(sessions[sessions.length - 1]?.endedAt?.getTime() ?? 0, profile?.updatedAt.getTime() ?? 0);
  const rejected = rejections.filter((r) => r.createdAt.getTime() > news).flatMap((r) => slugOf.get(r.sceneId) ?? []);
  const result = suggestScenes({
    scenes: scenes.map((s) => ({ slug: s.slug, name: s.name, topLevel: highestLevel(sceneParameters(s)), headsetAvailable: s.headsetAvailable })),
    profile, history, used: sessions.flatMap((s) => (s.sceneId && slugOf.get(s.sceneId)) || []), latest, rule, homework: homework ? { preSuds: homework.preSuds!, postSuds: homework.postSuds! } : null, rejected,
  });
  const sceneBySlug = new Map(scenes.map((s) => [s.slug, { id: s.id, slug: s.slug, name: s.name }]));
  return {
    engine: SUGGESTION_ENGINE, profile, basis: result.basis,
    suggestions: result.suggestions.map(({ slug, ...s }) => ({ ...s, scene: sceneBySlug.get(slug)! })),
    heldBack: result.heldBack.map(({ slug, reason }) => ({ reason, scene: sceneBySlug.get(slug)! })),
  };
}
export type Suggestions = Awaited<ReturnType<typeof sceneSuggestionsFor>>;

/** Records what the therapist did with the suggestions, in the same transaction as the choice itself. */
export async function recordSuggestionDecision(tx: Tx, actor: Actor, args: { therapistId: string; patientId: string; sceneId: string; offered: Suggestions; decision: "CHOSEN" | "REJECTED"; sessionId?: string; reason?: string | undefined }) {
  const { offered } = args;
  const decision = args.decision === "REJECTED" ? "REJECTED" : offered.suggestions.some((s) => s.scene.id === args.sceneId) ? "ACCEPTED" : "OTHER_SCENE";
  const suggested = offered.suggestions.map((s) => ({ slug: s.scene.slug, startLevel: s.startLevel }));
  const row = await tx.sceneSuggestionDecision.create({ data: { therapistId: args.therapistId, patientId: args.patientId, sceneId: args.sceneId, sessionId: args.sessionId ?? null, decision, engine: offered.engine, suggested: json(suggested), reason: args.reason ?? null } });
  await audit(tx, actor, {
    action: { ACCEPTED: "suggestion.accepted", OTHER_SCENE: "suggestion.other_scene", REJECTED: "suggestion.rejected" }[decision],
    entityType: "SceneSuggestionDecision", entityId: row.id, patientId: args.patientId, reason: args.reason ?? null, metadata: json({ engine: offered.engine, sceneId: args.sceneId, suggested }),
  });
}
