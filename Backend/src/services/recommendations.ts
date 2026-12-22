import { prisma } from "../lib/prisma.js";
import { HttpError, conflict, notFound } from "../lib/http.js";
import { defaultConfig, validateConfig } from "../scenes/catalog.js";
import type { SceneConfig } from "../scenes/catalog.js";
import type { Prisma } from "../generated/prisma/client.js";
import { sceneParameters } from "./scenes.js";
import { exposureLevel } from "./exposure.js";
import { auditOverride, authorizeLevel, json } from "./clinical.js";
import { hasActiveLink } from "./access.js";
import { audit } from "./audit.js";
import type { Actor } from "./audit.js";
import type { Change } from "./adaptive.js";

export const recommendationInclude = {
  scene: { select: { id: true, slug: true, name: true, parameters: true } },
  patient: { select: { id: true, firstName: true, lastName: true } },
  sourceSession: { select: { id: true, endedAt: true, sceneConfig: true } },
} satisfies Prisma.ExposureRecommendationInclude;
type Row = Prisma.ExposureRecommendationGetPayload<{ include: typeof recommendationInclude }>;

/** The level of the plan the therapist decided on, which may differ from the proposed one. Null until a plan is approved. */
export function approvedLevel(r: { finalChanges: unknown; scene: Row["scene"]; sourceSession: { sceneConfig: unknown } | null }): number | null {
  if (!r.finalChanges) return null;
  const parameters = sceneParameters(r.scene);
  return exposureLevel(parameters, { ...defaultConfig(parameters), ...(r.sourceSession?.sceneConfig as SceneConfig | null | undefined), ...(r.finalChanges as SceneConfig) });
}

export const serializeRecommendation = (r: Row) => ({
  id: r.id, status: r.status, engine: r.engine, direction: r.direction, currentLevel: r.currentLevel, proposedLevel: r.proposedLevel, approvedLevel: approvedLevel(r),
  changes: r.changes, factors: r.factors, finalChanges: r.finalChanges, decisionNote: r.decisionNote, overrideReason: r.overrideReason,
  decidedAt: r.decidedAt, createdAt: r.createdAt, appliedSessionId: r.appliedSessionId,
  patient: { id: r.patient.id, name: `${r.patient.firstName} ${r.patient.lastName}` },
  scene: { id: r.scene.id, slug: r.scene.slug, name: r.scene.name, parameters: sceneParameters(r.scene) },
  sourceSession: r.sourceSession ? { id: r.sourceSession.id, endedAt: r.sourceSession.endedAt } : null,
  // The settings the proposal starts from, for the "change it" form.
  baseConfig: { ...defaultConfig(sceneParameters(r.scene)), ...((r.sourceSession?.sceneConfig as SceneConfig | null | undefined) ?? {}) },
});

/** The settings the source session ended with, plus the given changes. */
function planConfig(r: Row, changes: Record<string, unknown>) {
  const parameters = sceneParameters(r.scene);
  const result = validateConfig(parameters, changes, (r.sourceSession?.sceneConfig as SceneConfig | null | undefined) ?? defaultConfig(parameters));
  if (!result.ok) throw new HttpError(400, "Some scene settings are not valid", "INVALID_SCENE_CONFIG", result.errors.map((message) => ({ path: "changes", message })));
  return result.config;
}

/** Loads a recommendation of this therapist whose patient still allows access. */
export async function loadRecommendation(therapistId: string, id: string) {
  const row = await prisma.exposureRecommendation.findFirst({ where: { id, therapistId }, include: recommendationInclude });
  if (!row || !(await hasActiveLink(therapistId, row.patientId))) throw notFound("Recommendation");
  return row;
}

export type Decision = { decision: "approve" | "modify" | "reject"; changes?: Record<string, unknown> | undefined; note?: string | undefined; overrideReason?: string | undefined };
/** Records the therapist's decision. A plan above the open level needs an override reason, also when the engine proposed it. */
export async function decideRecommendation(actor: Actor, id: string, input: Decision) {
  const row = await loadRecommendation(actor.id!, id);
  if (row.status !== "PENDING") throw conflict("This recommendation was already decided or replaced by a newer one.", "ALREADY_DECIDED");
  const proposed = Object.fromEntries((row.changes as unknown as Change[]).map((c) => [c.parameter, c.value]));
  const final = input.decision === "modify" ? input.changes ?? {} : proposed;
  const authorization = input.decision === "reject" ? null : await authorizeLevel({
    therapistId: row.therapistId, patientId: row.patientId, sceneId: row.sceneId, level: exposureLevel(sceneParameters(row.scene), planConfig(row, final)), overrideReason: input.overrideReason,
  });
  const status = input.decision === "approve" ? "APPROVED" : input.decision === "modify" ? "MODIFIED" : "REJECTED";
  await prisma.$transaction(async (tx) => {
    // Only one decision counts, even when two arrive together or a newer recommendation just replaced this one.
    const decided = await tx.exposureRecommendation.updateMany({
      where: { id, status: "PENDING" },
      data: { status, decidedAt: new Date(), decidedById: actor.id, decisionNote: input.note || null, overrideReason: authorization?.override?.reason ?? null, ...(authorization ? { finalChanges: json(final) } : {}) },
    });
    if (!decided.count) throw conflict("This recommendation was already decided or replaced by a newer one.", "ALREADY_DECIDED");
    if (authorization) await auditOverride(tx, actor, authorization, { entityType: "ExposureRecommendation", entityId: id, patientId: row.patientId, at: "recommendation" });
    await audit(tx, actor, {
      action: `recommendation.${status.toLowerCase()}`, entityType: "ExposureRecommendation", entityId: id, patientId: row.patientId, reason: input.note || null,
      metadata: json({ engine: row.engine, direction: row.direction, proposed, ...(authorization ? { final, level: authorization.level } : {}) }),
    });
  });
  return loadRecommendation(actor.id!, id);
}

/** The plan of an approved recommendation, for a new session or one that is already scheduled. */
export async function planFromRecommendation(therapistId: string, patientId: string, id: string) {
  const row = await loadRecommendation(therapistId, id);
  if (row.patientId !== patientId) throw notFound("Recommendation");
  if (row.status !== "APPROVED" && row.status !== "MODIFIED") throw conflict("Approve this recommendation before you use it in a plan.", "NOT_APPROVED");
  if (row.appliedSessionId) throw conflict("This recommendation was already used in a session.", "ALREADY_APPLIED");
  const config = planConfig(row, (row.finalChanges as Record<string, unknown> | null) ?? {});
  // An override recorded with the decision also covers the session made from it.
  return { id, sceneId: row.sceneId, config, authorizedLevel: row.overrideReason ? exposureLevel(sceneParameters(row.scene), config) : null };
}
