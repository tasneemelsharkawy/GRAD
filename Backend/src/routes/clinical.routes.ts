import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { HttpError, conflict, notFound, param, parse } from "../lib/http.js";
import { requirePermission } from "../lib/permissions.js";
import { authenticate, type AuthRequest } from "../middleware/auth.middleware.js";
import { requireVerifiedTherapist } from "../middleware/therapist.middleware.js";
import { requireActiveLink } from "../services/access.js";
import { actorOf, audit, auditView } from "../services/audit.js";
import { createRecommendation, draftReport, gateFor, gateRuleFor, json } from "../services/clinical.js";
import { fearProfileFor, recordSuggestionDecision, sceneSuggestionsFor } from "../services/fearProfile.js";
import { FEARS, MOTION_SICKNESS, TRIGGERS } from "../scenes/pathways.js";
import { patientProgress } from "../services/progress.js";
import { decideRecommendation, planFromRecommendation, recommendationInclude, serializeRecommendation } from "../services/recommendations.js";
import { REPORT_SECTIONS } from "../services/report.js";
import { getActiveScene } from "../services/scenes.js";
import { publish } from "../services/sessionHub.js";

/*
 * The therapist's clinical tools: progress, stage gate, recommendations, reports and the decision log.
 * Every route checks the permission, the verified profile (for changes) and the patient's active access grant.
 */
const router = Router();
router.use(authenticate);

/* ------------------------------ progress and gate ------------------------------ */

router.get("/therapist/patients/:patientId/progress", requirePermission("progress:read"), async (req: AuthRequest, res) => {
  const patientId = param(req, "patientId");
  await requireActiveLink(req.user!.sub, patientId);
  await auditView(req, { action: "progress.viewed", entityType: "User", entityId: patientId, patientId });
  res.json(await patientProgress(req.user!.sub, patientId));
});

export const getPatientsGateQuery = z.object({ sceneId: z.string().uuid(), level: z.coerce.number().int().min(1).max(20) });
/* Is a level open? For the plan and the live controls, before anything is saved or sent. */
router.get("/therapist/patients/:patientId/gate", requirePermission("progress:read"), async (req: AuthRequest, res) => {
  const patientId = param(req, "patientId");
  await requireActiveLink(req.user!.sub, patientId);
  const { sceneId, level } = parse(getPatientsGateQuery, req.query);
  res.json({ gate: await gateFor(req.user!.sub, patientId, sceneId, level) });
});

export const ruleSchema = z.object({
  maxEndSuds: z.number().int().min(0).max(100), maxPeakSuds: z.number().int().min(0).max(100), minStageSeconds: z.number().int().min(0).max(3600),
  minSuccessfulVisits: z.number().int().min(1).max(10), maxStopRequests: z.number().int().min(0).max(10), maxLevelJump: z.number().int().min(1).max(3),
  levelCeiling: z.number().int().min(1).max(11).nullable(), reason: z.string().trim().max(1000).optional(),
}).strict();
router.put("/therapist/patients/:patientId/gate-rule", requirePermission("gate:manage"), requireVerifiedTherapist, async (req: AuthRequest, res) => {
  const patientId = param(req, "patientId");
  const therapistId = req.user!.sub;
  await requireActiveLink(therapistId, patientId);
  const { reason, ...rule } = parse(ruleSchema, req.body);
  const { isDefault: _, ...before } = await gateRuleFor(therapistId, patientId);
  await prisma.$transaction(async (tx) => {
    await tx.stageGateRule.upsert({ where: { therapistId_patientId: { therapistId, patientId } }, create: { therapistId, patientId, ...rule }, update: rule });
    await audit(tx, actorOf(req), { action: "gate.rule_changed", entityType: "StageGateRule", entityId: patientId, patientId, reason: reason || null, metadata: json({ before, after: rule }) });
  });
  res.json({ rule: await gateRuleFor(therapistId, patientId) });
});

/* The therapist's own decisions about this patient, from the audit log. */
router.get("/therapist/patients/:patientId/decisions", requirePermission("progress:read"), async (req: AuthRequest, res) => {
  const patientId = param(req, "patientId");
  await requireActiveLink(req.user!.sub, patientId);
  const entries = await prisma.auditLog.findMany({
    where: { patientId, actorId: req.user!.sub, OR: ["gate.", "recommendation.", "suggestion.", "fear_profile.", "command.", "report.approved"].map((prefix) => ({ action: { startsWith: prefix } })) },
    orderBy: { createdAt: "desc" }, take: 100, select: { id: true, action: true, reason: true, metadata: true, createdAt: true },
  });
  res.json({ decisions: entries });
});

/* ----------------------- fear profile and scene suggestions ----------------------- */

const strength = z.number().int().min(0).max(100);
export const fearProfileSchema = z.object({
  fears: z.object({ pools: strength, openSea: strength, deepWater: strength, sharks: strength, heights: strength }).strict(),
  triggers: z.array(z.enum(TRIGGERS)).max(TRIGGERS.length).transform((v) => [...new Set(v)]),
  motionSickness: z.enum(MOTION_SICKNESS), goal: z.enum(FEARS).nullable(), goalNote: z.string().trim().max(500).nullable().optional(),
}).strict();
router.get("/therapist/patients/:patientId/fear-profile", requirePermission("progress:read"), async (req: AuthRequest, res) => {
  const patientId = param(req, "patientId");
  await requireActiveLink(req.user!.sub, patientId);
  res.json({ profile: await fearProfileFor(req.user!.sub, patientId) });
});
router.put("/therapist/patients/:patientId/fear-profile", requirePermission("recommendations:decide"), requireVerifiedTherapist, async (req: AuthRequest, res) => {
  const patientId = param(req, "patientId");
  const therapistId = req.user!.sub;
  await requireActiveLink(therapistId, patientId);
  const { goalNote, ...input } = parse(fearProfileSchema, req.body);
  const data = { ...input, goalNote: goalNote || null };
  await prisma.$transaction(async (tx) => {
    const saved = await tx.fearProfile.upsert({ where: { therapistId_patientId: { therapistId, patientId } }, create: { therapistId, patientId, ...data }, update: data });
    // The log says that it changed; what the patient fears stays in the clinical record.
    await audit(tx, actorOf(req), { action: "fear_profile.saved", entityType: "FearProfile", entityId: saved.id, patientId });
  });
  res.json({ profile: await fearProfileFor(therapistId, patientId) });
});

/* Scenes that fit the patient, with reasons. A suggestion changes nothing: the therapist picks the scene. */
router.get("/therapist/patients/:patientId/scene-suggestions", requirePermission("progress:read"), async (req: AuthRequest, res) => {
  const patientId = param(req, "patientId");
  await requireActiveLink(req.user!.sub, patientId);
  res.json(await sceneSuggestionsFor(req.user!.sub, patientId));
});
export const postPatientsSceneSuggestionsRejectBody = z.object({ sceneId: z.string().uuid(), reason: z.string().trim().max(500).optional() }).strict();
/* "Not suitable": hides a suggested scene until the next completed session or a change of the fear profile. */
router.post("/therapist/patients/:patientId/scene-suggestions/reject", requirePermission("recommendations:decide"), requireVerifiedTherapist, async (req: AuthRequest, res) => {
  const patientId = param(req, "patientId");
  const therapistId = req.user!.sub;
  await requireActiveLink(therapistId, patientId);
  const { sceneId, reason } = parse(postPatientsSceneSuggestionsRejectBody, req.body);
  const offered = await sceneSuggestionsFor(therapistId, patientId);
  if (!offered.suggestions.some((s) => s.scene.id === sceneId)) throw conflict("This scene is no longer suggested.", "NOT_SUGGESTED");
  await prisma.$transaction((tx) => recordSuggestionDecision(tx, actorOf(req), { therapistId, patientId, sceneId, offered, decision: "REJECTED", reason: reason || undefined }));
  res.json(await sceneSuggestionsFor(therapistId, patientId));
});

/* -------------------------------- approvals -------------------------------- */

router.get("/therapist/approvals", requirePermission("recommendations:decide"), async (req: AuthRequest, res) => {
  const therapistId = req.user!.sub;
  const links = await prisma.therapistPatientLink.findMany({ where: { therapistId, status: "ACTIVE" }, select: { patientId: true } });
  const patientId = { in: links.map((l) => l.patientId) };
  const patient = { select: { id: true, firstName: true, lastName: true } } as const;
  const [recommendations, recent, reports, commands] = await Promise.all([
    prisma.exposureRecommendation.findMany({ where: { therapistId, status: "PENDING", patientId }, orderBy: { createdAt: "desc" }, include: recommendationInclude }),
    prisma.exposureRecommendation.findMany({ where: { therapistId, status: { in: ["APPROVED", "MODIFIED", "REJECTED"] }, patientId }, orderBy: { decidedAt: "desc" }, take: 10, include: recommendationInclude }),
    prisma.sessionReport.findMany({ where: { status: "DRAFT", session: { therapistId, patientId } }, orderBy: { createdAt: "desc" }, select: { id: true, sessionId: true, createdAt: true, editedAt: true, session: { select: { endedAt: true, scene: { select: { slug: true, name: true } }, patient } } } }),
    prisma.sceneCommand.findMany({ where: { status: "PROPOSED", session: { therapistId, status: "IN_PROGRESS", patientId } }, orderBy: { createdAt: "desc" }, select: { id: true, sessionId: true, instruction: true, createdAt: true, session: { select: { patient } } } }),
  ]);
  const who = (p: { id: string; firstName: string; lastName: string }) => ({ id: p.id, name: `${p.firstName} ${p.lastName}` });
  res.json({
    recommendations: recommendations.map(serializeRecommendation), recent: recent.map(serializeRecommendation),
    reports: reports.map(({ session, ...r }) => ({ ...r, endedAt: session.endedAt, scene: session.scene, patient: who(session.patient) })),
    commands: commands.map(({ session, ...c }) => ({ ...c, patient: who(session.patient) })),
  });
});

export const postPatientsRecommendationsBody = z.object({ sceneId: z.string().uuid() }).strict();
/* Asks for a new recommendation from the latest results. It stays a proposal until it is decided below. */
router.post("/therapist/patients/:patientId/recommendations", requirePermission("recommendations:decide"), requireVerifiedTherapist, async (req: AuthRequest, res) => {
  const patientId = param(req, "patientId");
  await requireActiveLink(req.user!.sub, patientId);
  const { sceneId } = parse(postPatientsRecommendationsBody, req.body);
  const created = await createRecommendation(req.user!.sub, patientId, sceneId, actorOf(req));
  const row = await prisma.exposureRecommendation.findUniqueOrThrow({ where: { id: created.id }, include: recommendationInclude });
  res.status(201).json({ recommendation: serializeRecommendation(row) });
});

export const postRecommendationsDecisionBody = z.object({
  decision: z.enum(["approve", "modify", "reject"]), changes: z.record(z.string(), z.unknown()).optional(),
  note: z.string().trim().max(1000).optional(), overrideReason: z.string().trim().min(10, "Explain the reason in at least 10 characters").max(1000).optional(),
}).strict().refine((v) => v.decision !== "modify" || v.changes, { message: "Send the settings you want instead", path: ["changes"] });
router.post("/therapist/recommendations/:id/decision", requirePermission("recommendations:decide"), requireVerifiedTherapist, async (req: AuthRequest, res) => {
  const input = parse(postRecommendationsDecisionBody, req.body);
  res.json({ recommendation: serializeRecommendation(await decideRecommendation(actorOf(req), param(req, "id"), input)) });
});

export const postRecommendationsApplyBody = z.object({ sessionId: z.string().uuid() }).strict();
/* Uses an approved recommendation in a session that is already scheduled. */
router.post("/therapist/recommendations/:id/apply", requirePermission("recommendations:decide"), requireVerifiedTherapist, async (req: AuthRequest, res) => {
  const therapistId = req.user!.sub;
  const { sessionId } = parse(postRecommendationsApplyBody, req.body);
  const session = await prisma.therapySession.findFirst({ where: { id: sessionId, therapistId } });
  if (!session) throw notFound("Session");
  await requireActiveLink(therapistId, session.patientId);
  if (session.status !== "SCHEDULED") throw conflict("The plan and scene settings can be changed only before the session starts. During a session, send scene changes to the VR application instead.", "INVALID_STATUS");
  // A waiting or connected headset may already have loaded the plan.
  if (session.vrStatus === "WAITING" || session.vrStatus === "CONNECTED") throw conflict("Disconnect the headset before you change the plan.", "VR_ALREADY_CONNECTED");
  const plan = await planFromRecommendation(therapistId, session.patientId, param(req, "id"));
  await getActiveScene(plan.sceneId);
  await prisma.$transaction(async (tx) => {
    const used = await tx.exposureRecommendation.updateMany({ where: { id: plan.id, appliedSessionId: null }, data: { appliedSessionId: session.id } });
    if (!used.count) throw conflict("This recommendation was already used in a session.", "ALREADY_APPLIED");
    await tx.therapySession.update({ where: { id: session.id }, data: { sceneId: plan.sceneId, sceneConfig: plan.config, authorizedLevel: plan.authorizedLevel } });
    await audit(tx, actorOf(req), { action: "recommendation.applied", entityType: "ExposureRecommendation", entityId: plan.id, patientId: session.patientId, metadata: { sessionId: session.id } });
  });
  publish(session.id, { type: "session.updated", status: session.status });
  res.json({ ok: true, sessionId: session.id });
});

/* --------------------------------- reports --------------------------------- */

async function loadReportSession(req: AuthRequest) {
  const session = await prisma.therapySession.findFirst({ where: { id: param(req, "id"), therapistId: req.user!.sub }, select: { id: true, patientId: true, status: true, report: true } });
  if (!session) throw notFound("Session");
  await requireActiveLink(req.user!.sub, session.patientId);
  return session;
}

router.get("/sessions/:id/report", requirePermission("reports:manage"), async (req: AuthRequest, res) => {
  const session = await loadReportSession(req);
  if (session.report) await auditView(req, { action: "report.viewed", entityType: "SessionReport", entityId: session.report.id, patientId: session.patientId });
  res.json({ report: session.report });
});

export const postSessionsReportBody = z.object({ language: z.enum(["en", "ar"]).default("en") }).strict();
/* Writes the draft again from the telemetry. Edits to the previous draft are lost, so the page asks first. */
router.post("/sessions/:id/report", requirePermission("reports:manage"), requireVerifiedTherapist, async (req: AuthRequest, res) => {
  const session = await loadReportSession(req);
  if (session.status !== "COMPLETED") throw conflict("A report can be written once the session is completed.", "INVALID_STATUS");
  const { language } = parse(postSessionsReportBody, req.body ?? {});
  res.status(201).json({ report: await draftReport(session.id, language, actorOf(req)) });
});

const sections = z.object(Object.fromEntries(REPORT_SECTIONS.map((key) => [key, z.string().trim().max(5000)])) as Record<(typeof REPORT_SECTIONS)[number], z.ZodString>).strict();
export const patchSessionsReportBody = z.object({ sections }).strict();
router.patch("/sessions/:id/report", requirePermission("reports:manage"), requireVerifiedTherapist, async (req: AuthRequest, res) => {
  const session = await loadReportSession(req);
  const input = parse(patchSessionsReportBody, req.body);
  if (!session.report) throw notFound("Report");
  const reportId = session.report.id;
  const report = await prisma.$transaction(async (tx) => {
    const updated = await tx.sessionReport.updateMany({ where: { id: reportId, status: "DRAFT" }, data: { sections: input.sections, editedAt: new Date() } });
    if (!updated.count) throw conflict("This report was approved and can no longer be changed.", "REPORT_APPROVED");
    await audit(tx, actorOf(req), { action: "report.edited", entityType: "SessionReport", entityId: reportId, patientId: session.patientId });
    return tx.sessionReport.findUniqueOrThrow({ where: { id: reportId } });
  });
  res.json({ report });
});

export const postSessionsReportApproveBody = z.object({ sections }).strict();
router.post("/sessions/:id/report/approve", requirePermission("reports:manage"), requireVerifiedTherapist, async (req: AuthRequest, res) => {
  const session = await loadReportSession(req);
  // The page sends the text the therapist sees, so an approval always covers exactly that text.
  const input = parse(postSessionsReportApproveBody, req.body);
  if (!session.report) throw notFound("Report");
  if (REPORT_SECTIONS.every((key) => !input.sections[key])) throw new HttpError(400, "The report is empty", "VALIDATION_ERROR");
  const reportId = session.report.id;
  const report = await prisma.$transaction(async (tx) => {
    const updated = await tx.sessionReport.updateMany({ where: { id: reportId, status: "DRAFT" }, data: { sections: input.sections, status: "APPROVED", approvedAt: new Date(), approvedById: req.user!.sub } });
    if (!updated.count) throw conflict("This report was approved and can no longer be changed.", "REPORT_APPROVED");
    await audit(tx, actorOf(req), { action: "report.approved", entityType: "SessionReport", entityId: reportId, patientId: session.patientId });
    return tx.sessionReport.findUniqueOrThrow({ where: { id: reportId } });
  });
  res.json({ report });
});

export default router;
