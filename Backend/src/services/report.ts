import type { ExposureSummary } from "./exposure.js";

/*
 * Post-session report drafts. Written from headset telemetry only: the input type has no field for the therapist's
 * private notes, and the caller never loads them. Sentences are templates, not a language model, so a draft cannot
 * contain anything that was not measured. The therapist edits and approves the draft before it becomes the record.
 */
export const REPORT_ENGINE = "telemetry-report-v1";

export type ReportInput = { scene: { slug: string; name: string } | null; startedAt: Date | null; endedAt: Date | null; plannedMinutes: number; summary: ExposureSummary };
export const REPORT_SECTIONS = ["overview", "stages", "distress", "responses", "stopRequests"] as const;
export type ReportSections = Record<(typeof REPORT_SECTIONS)[number], string>;

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
const total = (counts: Record<string, number>) => Object.values(counts).reduce((a, b) => a + b, 0);

export function buildReport({ scene, startedAt, endedAt, plannedMinutes, summary: s }: ReportInput, language: "en" | "ar") {
  const facts: Facts = {
    sceneSlug: scene?.slug ?? null, sceneName: scene?.name ?? null, startedAt, endedAt, plannedMinutes, activeSeconds: s.activeSeconds,
    levels: s.levels, suds: s.suds, firstSuds: s.firstSuds, peakSuds: s.peakSuds, lastSuds: s.lastSuds,
    stopRequests: s.stopRequests, pauses: s.pauses, cybersickness: s.cybersickness, interactions: s.interactions,
  };
  return { facts, sections: language === "ar" ? arabic(facts) : english(facts) };
}
type Facts = Pick<ExposureSummary, "levels" | "suds" | "firstSuds" | "peakSuds" | "lastSuds" | "stopRequests" | "pauses" | "cybersickness" | "interactions" | "activeSeconds">
  & { sceneSlug: string | null; sceneName: string | null; startedAt: Date | null; endedAt: Date | null; plannedMinutes: number };

function english(f: Facts): ReportSections {
  const change = f.firstSuds != null && f.lastSuds != null ? f.lastSuds - f.firstSuds : null;
  const interactions = total(f.interactions);
  return {
    overview: `${f.sceneName ? `The session used the scene “${f.sceneName}”. ` : ""}Active exposure lasted ${clock(f.activeSeconds)} (minutes:seconds) of ${f.plannedMinutes} planned minutes.${f.levels.length ? ` The highest level practised was ${Math.max(...f.levels.map((l) => l.level))}.` : ""}${f.pauses ? ` The scene was paused ${f.pauses === 1 ? "once" : `${f.pauses} times`}.` : ""}`,
    stages: f.levels.length ? f.levels.map((l) => `Level ${l.level}: ${clock(l.seconds)}${l.sudsFirst != null && l.sudsLast != null ? `; distress ${l.sudsFirst} at first, ${l.sudsPeak ?? l.sudsLast} at its peak, ${l.sudsLast} at the end` : "; no distress rating"}${l.stopRequests ? `; ${l.stopRequests} stop request${l.stopRequests === 1 ? "" : "s"}` : ""}.`).join("\n") : "The headset reported no time per level.",
    distress: f.peakSuds == null ? "No distress (SUDS) ratings were recorded." : `Distress (SUDS, 0–100) started at ${f.firstSuds ?? "—"}, peaked at ${f.peakSuds} and ended at ${f.lastSuds ?? "—"}.${change == null ? "" : change < 0 ? ` It fell by ${-change} points.` : change > 0 ? ` It rose by ${change} points.` : " It ended where it started."}`,
    responses: `${interactions ? `The patient interacted with the scene ${interactions === 1 ? "once" : `${interactions} times`}.` : "No interactions with the scene were recorded."} ${f.cybersickness == null ? "Cybersickness was not rated." : f.cybersickness === "none" ? "No cybersickness was reported." : f.cybersickness === "mild" ? "Mild cybersickness was reported." : "Strong cybersickness was reported."}`,
    stopRequests: f.stopRequests.length ? f.stopRequests.map((r) => `Stop request at ${clock(r.t)}, at level ${r.level}.`).join("\n") : "The patient made no stop requests.",
  };
}

// Scene names as the website shows them in Arabic.
export const SCENES_AR: Record<string, string> = {
  "aquaphobia-poolside": "رهاب الماء: المسبح", "aquaphobia-sea": "رهاب الماء: البحر", "thalassophobia-deep-sea": "رهاب أعماق البحر",
  "squalophobia-sharks": "رهاب أسماك القرش", "acrophobia-heights": "رهاب المرتفعات",
};
function arabic(f: Facts): ReportSections {
  const change = f.firstSuds != null && f.lastSuds != null ? f.lastSuds - f.firstSuds : null;
  const interactions = total(f.interactions);
  const scene = f.sceneSlug ? SCENES_AR[f.sceneSlug] ?? f.sceneName : null;
  return {
    overview: `${scene ? `استُخدم في الجلسة مشهد «${scene}». ` : ""}مدة التعرّض الفعلي ${clock(f.activeSeconds)} (دقيقة:ثانية)، والمدة المخططة بالدقائق ${f.plannedMinutes}.${f.levels.length ? ` أعلى مستوى تم التدرّب عليه: ${Math.max(...f.levels.map((l) => l.level))}.` : ""}${f.pauses ? ` عدد مرات إيقاف المشهد مؤقتًا: ${f.pauses}.` : ""}`,
    stages: f.levels.length ? f.levels.map((l) => `المستوى ${l.level}: المدة ${clock(l.seconds)}${l.sudsFirst != null && l.sudsLast != null ? `؛ الضيق ${l.sudsFirst} في البداية، و${l.sudsPeak ?? l.sudsLast} عند الذروة، و${l.sudsLast} في النهاية` : "؛ بلا تقييم للضيق"}${l.stopRequests ? `؛ طلبات التوقف: ${l.stopRequests}` : ""}.`).join("\n") : "لم ترسل النظارة أي مدة لكل مستوى.",
    distress: f.peakSuds == null ? "لم تُسجَّل أي تقييمات للضيق (SUDS)." : `بدأ مستوى الضيق (مقياس SUDS من 0 إلى 100) عند ${f.firstSuds ?? "—"}، وبلغ ذروته عند ${f.peakSuds}، وانتهى عند ${f.lastSuds ?? "—"}.${change == null ? "" : change < 0 ? ` مقدار الانخفاض: ${-change}.` : change > 0 ? ` مقدار الارتفاع: ${change}.` : " وانتهى كما بدأ."}`,
    responses: `${interactions ? `عدد مرات تفاعل المريض مع المشهد: ${interactions}.` : "لم يُسجَّل أي تفاعل مع المشهد."} ${f.cybersickness == null ? "لم يُقيَّم دوار الواقع الافتراضي." : f.cybersickness === "none" ? "لم يُبلَّغ عن دوار الواقع الافتراضي." : f.cybersickness === "mild" ? "أُبلغ عن دوار خفيف من الواقع الافتراضي." : "أُبلغ عن دوار شديد من الواقع الافتراضي."}`,
    stopRequests: f.stopRequests.length ? f.stopRequests.map((r) => `طلب توقف عند ${clock(r.t)} في المستوى ${r.level}.`).join("\n") : "لم يطلب المريض التوقف.",
  };
}
