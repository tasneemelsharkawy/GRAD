import { prisma } from "../lib/prisma.js";
import { evaluateGate } from "./gate.js";
import { highestLevel } from "./exposure.js";
import type { ExposureSummary } from "./exposure.js";
import { gateRuleFor, historySelect, summaryOf } from "./clinical.js";
import { sceneParameters } from "./scenes.js";
import { approvedLevel, recommendationInclude, serializeRecommendation } from "./recommendations.js";
import { serializeHomework } from "./homework.js";

const mean = (values: number[]) => (values.length ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10 : null);
const present = (values: (number | null | undefined)[]) => values.filter((v): v is number => v != null);

/** What waits for the therapist, and one line of progress per patient. For the dashboard. */
export async function therapistOverview(therapistId: string) {
  const links = await prisma.therapistPatientLink.findMany({ where: { therapistId, status: "ACTIVE" }, orderBy: { respondedAt: "desc" }, include: { patient: { select: { id: true, firstName: true, lastName: true } } } });
  // Patients who withdrew their permission disappear from every number here.
  const patientId = { in: links.map((l) => l.patientId) };
  const [recommendations, reports, commands, sessions, homework] = await Promise.all([
    prisma.exposureRecommendation.count({ where: { therapistId, status: "PENDING", patientId } }),
    prisma.sessionReport.count({ where: { status: "DRAFT", session: { therapistId, patientId } } }),
    prisma.sceneCommand.count({ where: { status: "PROPOSED", session: { therapistId, status: "IN_PROGRESS", patientId } } }),
    prisma.therapySession.findMany({ where: { therapistId, status: "COMPLETED", patientId }, orderBy: { endedAt: "asc" }, select: { patientId: true, endedAt: true, exposureSummary: true } }),
    prisma.homeworkTask.groupBy({ by: ["patientId", "status"], where: { therapistId, status: { not: "CANCELLED" }, patientId }, _count: { _all: true } }),
  ]);
  return {
    approvals: { recommendations, reports, commands, total: recommendations + reports + commands },
    patients: links.map(({ patient }) => {
      const own = sessions.filter((s) => s.patientId === patient.id);
      const results = own.flatMap((s) => (s.exposureSummary ? [s.exposureSummary as unknown as ExposureSummary] : []));
      const peaks = present(results.map((r) => r.peakSuds));
      const tasks = homework.filter((h) => h.patientId === patient.id);
      const done = tasks.find((h) => h.status === "COMPLETED")?._count._all ?? 0;
      return {
        patientId: patient.id, name: `${patient.firstName} ${patient.lastName}`, completedSessions: own.length, lastSessionAt: own[own.length - 1]?.endedAt ?? null,
        peaks: peaks.slice(-8), peakChange: peaks.length > 1 ? peaks[peaks.length - 1]! - peaks[0]! : null,
        highestLevel: Math.max(0, ...results.flatMap((r) => r.levels.map((l) => l.level))) || null,
        lastStopRequests: results[results.length - 1]?.stopRequests.length ?? 0,
        homeworkDone: done, homeworkOpen: tasks.reduce((sum, h) => sum + h._count._all, 0) - done,
      };
    }),
  };
}

/** Everything the progress page ("digital twin") shows about one patient. Only this therapist's own records are used. */
export async function patientProgress(therapistId: string, patientId: string) {
  const [rule, link, sessions, homework, recommendations] = await Promise.all([
    gateRuleFor(therapistId, patientId),
    prisma.therapistPatientLink.findUnique({ where: { therapistId_patientId: { therapistId, patientId } }, select: { respondedAt: true } }),
    prisma.therapySession.findMany({
      where: { therapistId, patientId, status: "COMPLETED" }, orderBy: { endedAt: "asc" },
      select: { ...historySelect, anxietyBefore: true, anxietyPeak: true, anxietyAfter: true, observation: true, feedbackPace: true, feedbackNote: true, scene: { select: { id: true, slug: true, name: true, parameters: true } }, report: { select: { status: true } } },
    }),
    prisma.homeworkTask.findMany({ where: { therapistId, patientId }, orderBy: { createdAt: "desc" } }),
    prisma.exposureRecommendation.findMany({ where: { therapistId, patientId, status: { not: "SUPERSEDED" } }, orderBy: { createdAt: "desc" }, take: 30, include: recommendationInclude }),
  ]);
  const done: { session: (typeof sessions)[number]; summary: ExposureSummary | null }[] = [];
  for (const session of sessions) done.push({ session, summary: await summaryOf(session) });

  /* ---- where the patient stands in each scene ---- */
  const { isDefault: _, ...criteria } = rule;
  const scenes = [...new Set(sessions.flatMap((s) => (s.sceneId ? [s.sceneId] : [])))].map((sceneId) => {
    const own = done.filter((r) => r.session.sceneId === sceneId);
    const scene = own[0]!.session.scene!;
    const summaries = own.flatMap((r) => (r.summary ? [r.summary] : []));
    const top = highestLevel(sceneParameters(scene));
    const { highestPassed } = evaluateGate(summaries, criteria, 1);
    const levels = [...new Set(summaries.flatMap((s) => s.levels.map((l) => l.level)))].sort((a, b) => a - b).map((level) => {
      const visits = summaries.flatMap((s) => s.levels.filter((l) => l.level === level));
      const rated = visits.filter((v) => v.sudsPeak != null);
      return {
        level, visits: visits.length, seconds: visits.reduce((sum, v) => sum + v.seconds, 0), stopRequests: visits.reduce((sum, v) => sum + v.stopRequests, 0),
        firstPeak: rated[0]?.sudsPeak ?? null, latestPeak: rated[rated.length - 1]?.sudsPeak ?? null, latestEnd: rated[rated.length - 1]?.sudsLast ?? null,
      };
    });
    return {
      scene: { id: scene.id, slug: scene.slug, name: scene.name }, sessions: own.length, topLevel: top, highestPassed,
      highestPractised: levels[levels.length - 1]?.level ?? 0, levels, next: highestPassed < top ? evaluateGate(summaries, criteria, highestPassed + 1) : null,
    };
  });

  /* ---- one row per session, and per week ---- */
  const rows = done.map(({ session: s, summary }) => ({
    id: s.id, at: s.endedAt!, scene: s.scene ? { slug: s.scene.slug, name: s.scene.name } : null,
    anxietyBefore: s.anxietyBefore, anxietyPeak: s.anxietyPeak, anxietyAfter: s.anxietyAfter, observation: s.observation, feedbackPace: s.feedbackPace, feedbackNote: s.feedbackNote, reportStatus: s.report?.status ?? null,
    results: summary ? {
      firstSuds: summary.firstSuds, peakSuds: summary.peakSuds, lastSuds: summary.lastSuds, activeSeconds: summary.activeSeconds, stopRequests: summary.stopRequests.length,
      cybersickness: summary.cybersickness, highestLevel: summary.levels[summary.levels.length - 1]?.level ?? null, levels: summary.levels,
    } : null,
  }));
  const weeks = new Map<number, { rows: typeof rows; homework: number }>();
  const week = (at: Date) => {
    const start = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate() - ((at.getUTCDay() + 6) % 7)); // Monday
    let entry = weeks.get(start);
    if (!entry) { entry = { rows: [], homework: 0 }; weeks.set(start, entry); }
    return entry;
  };
  for (const r of rows) week(r.at).rows.push(r);
  for (const h of homework) if (h.completedAt) week(h.completedAt).homework++;
  const weekly = [...weeks].sort(([a], [b]) => a - b).map(([start, w]) => ({
    weekStart: new Date(start), sessions: w.rows.length, homeworkCompleted: w.homework,
    averagePeak: mean(present(w.rows.map((r) => r.results?.peakSuds))), averageEnd: mean(present(w.rows.map((r) => r.results?.lastSuds))),
    stopRequests: w.rows.reduce((sum, r) => sum + (r.results?.stopRequests ?? 0), 0),
  }));

  /* ---- the journey ---- */
  const timeline: { at: Date; kind: string; id?: string; params?: Record<string, string | number> }[] = [];
  if (link?.respondedAt) timeline.push({ at: link.respondedAt, kind: "therapy.started" });
  const best = new Map<string, number>();
  for (const { session: s, summary } of done) {
    const level = summary?.levels[summary.levels.length - 1]?.level;
    const scene = s.scene?.name ?? "";
    timeline.push({ at: s.endedAt!, kind: "session.completed", id: s.id, params: { scene, stops: summary?.stopRequests.length ?? 0, ...(summary?.peakSuds != null ? { peak: summary.peakSuds } : {}), ...(summary?.lastSuds != null ? { end: summary.lastSuds } : {}), ...(level ? { level } : {}) } });
    if (level && s.sceneId && level > (best.get(s.sceneId) ?? 0)) {
      if (best.has(s.sceneId)) timeline.push({ at: s.endedAt!, kind: "level.reached", id: s.id, params: { level, scene } });
      best.set(s.sceneId, level);
    }
  }
  for (const r of recommendations) if (r.decidedAt) timeline.push({ at: r.decidedAt, kind: `recommendation.${r.status.toLowerCase()}`, id: r.id, params: { scene: r.scene.name, level: approvedLevel(r) ?? r.proposedLevel } });
  for (const h of homework) if (h.completedAt) timeline.push({ at: h.completedAt, kind: "homework.completed", id: h.id, params: { title: h.title, ...(h.preSuds != null ? { before: h.preSuds } : {}), ...(h.postSuds != null ? { after: h.postSuds } : {}) } });
  timeline.sort((a, b) => b.at.getTime() - a.at.getTime());

  const peaks = present(rows.map((r) => r.results?.peakSuds));
  const assigned = homework.filter((h) => h.status !== "CANCELLED");
  return {
    rule, scenes, sessions: rows, weekly, timeline,
    snapshot: {
      sessions: rows.length, sessionsWithResults: rows.filter((r) => r.results).length, activeSeconds: rows.reduce((sum, r) => sum + (r.results?.activeSeconds ?? 0), 0),
      firstPeak: peaks[0] ?? null, latestPeak: peaks[peaks.length - 1] ?? null, latestEnd: present(rows.map((r) => r.results?.lastSuds)).pop() ?? null,
      stopRequests: rows.reduce((sum, r) => sum + (r.results?.stopRequests ?? 0), 0),
      homeworkAssigned: assigned.length, homeworkCompleted: assigned.filter((h) => h.status === "COMPLETED").length,
      homeworkAverageChange: mean(homework.flatMap((h) => (h.preSuds != null && h.postSuds != null ? [h.postSuds - h.preSuds] : []))),
    },
    homework: homework.map((h) => serializeHomework(h)), recommendations: recommendations.map(serializeRecommendation),
  };
}
