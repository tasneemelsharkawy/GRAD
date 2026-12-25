import { PATHWAYS, RELEVANT_FEAR, SCENE_FIT, STRONG_FEAR } from "../scenes/pathways.js";
import type { Fear, MotionSickness, Trigger } from "../scenes/pathways.js";
import type { ExposureSummary } from "./exposure.js";
import { evaluateGate } from "./gate.js";
import type { GateRule, Text } from "./gate.js";

/*
 * Suggests one to three scenes for the next session. Transparent rules, not a language model: the same inputs always
 * give the same answer, and every suggestion carries its reasons. Nothing is planned until the therapist chooses.
 * Free text (goal in words, notes) is never an input.
 */
export const SUGGESTION_ENGINE = "scene-rules-v1";
const MAX_SUGGESTIONS = 3;
const STILL_HARD = 70; // SUDS at the end of a session, as in adaptive.ts

export type FearProfileInput = { fears: Partial<Record<Fear, number>>; triggers: Trigger[]; motionSickness: MotionSickness; goal: Fear | null };
export type SuggestionScene = { slug: string; name: string; topLevel: number; headsetAvailable: boolean };
export type SuggestionInput = {
  scenes: SuggestionScene[];
  profile: FearProfileInput | null;
  /** Results per scene, oldest first. Only this therapist's sessions with this patient. */
  history: Record<string, ExposureSummary[]>;
  /** Scenes with a completed session, also when the headset sent no results. */
  used: string[];
  /** The latest completed session in any scene. Its summary is null when the headset sent no results. */
  latest: { slug: string | null; summary: ExposureSummary | null; observation: string | null; feedbackPace: string | null } | null;
  rule: GateRule;
  homework: { preSuds: number; postSuds: number } | null;
  /** Scenes the therapist rejected since the last session or change of the profile. */
  rejected: string[];
};
export type Reason = Text & { effect: "for" | "caution" };
export type SceneSuggestion = { slug: string; startLevel: number; isNew: boolean; reasons: Reason[] };
export type SuggestionResult = {
  basis: "PROFILE" | "HISTORY" | "BOTH" | "NONE";
  suggestions: SceneSuggestion[];
  /** Scenes that match the patient but are held back, and why. */
  heldBack: { slug: string; reason: Text }[];
};

export function suggestScenes(input: SuggestionInput): SuggestionResult {
  const { profile, latest, rule } = input;
  const bySlug = new Map(input.scenes.map((s) => [s.slug, s]));
  const history = (slug: string) => input.history[slug] ?? [];
  const started = (slug: string) => input.used.includes(slug);
  const passed = (slug: string) => evaluateGate(history(slug), rule, 1).highestPassed;
  const fear = (slug: string) => profile?.fears[SCENE_FIT[slug]?.fear as Fear] ?? 0;
  const isGoal = (slug: string) => profile?.goal != null && SCENE_FIT[slug]?.fear === profile.goal;
  const targeted = (slug: string) => isGoal(slug) || fear(slug) >= RELEVANT_FEAR;
  const pathOf = (slug: string) => PATHWAYS.find((p) => p.some((x) => x.slug === slug)) ?? [];
  /** Easier scenes of the same path that sessions can use. */
  const easier = (slug: string) => { const path = pathOf(slug); return path.slice(0, path.findIndex((x) => x.slug === slug)).filter((x) => bySlug.get(x.slug)?.headsetAvailable); };
  const ready = (step: { slug: string; readyLevel: number }) => passed(step.slug) >= step.readyLevel;

  /** Once there is a profile, a practised scene still counts only if it treats a recorded fear or leads to one that does. */
  const useful = (slug: string) => !profile || input.scenes.some((s) => targeted(s.slug) && (s.slug === slug || easier(s.slug).some((x) => x.slug === slug)));

  /* ---- was the last session hard? Then nothing new and nothing harder is suggested ---- */
  const last = latest?.summary ?? null;
  const setback: Text | null = !latest ? null
    : last && last.stopRequests.length > rule.maxStopRequests ? { text: "Stop requests in the last session: {count}", params: { count: last.stopRequests.length } }
    : latest.observation === "OVERWHELMED" ? { text: "Your observation: the patient was overwhelmed" }
    : last?.lastSuds != null && last.lastSuds >= STILL_HARD ? { text: "Distress was still {value}/100 at the end of the last session", params: { value: last.lastSuds } }
    : last?.cybersickness === "strong" ? { text: "The patient reported strong cybersickness" }
    : latest.feedbackPace === "SLOWER" ? { text: "The patient asked for a slower pace" }
    : null;

  /* ---- candidates: feared or practised scenes, the next step of a path, and an easier way in ---- */
  const candidates = new Set<string>();
  const leadsTo = new Map<string, string>();
  for (const { slug } of input.scenes) {
    if (targeted(slug) || (started(slug) && useful(slug))) candidates.add(slug);
    const before = easier(slug);
    const previous = before[before.length - 1];
    if (!profile && previous && started(previous.slug) && ready(previous)) candidates.add(slug);
    if (fear(slug) >= STRONG_FEAR && !started(slug) && previous && !before.some((x) => started(x.slug) || targeted(x.slug))) { candidates.add(previous.slug); leadsTo.set(previous.slug, slug); }
  }

  const heldBack: SuggestionResult["heldBack"] = [];
  const ranked: (SceneSuggestion & { score: number })[] = [];
  for (const scene of input.scenes) {
    const { slug } = scene;
    if (!candidates.has(slug)) continue;
    const hold = (text: string, params?: Text["params"]) => { heldBack.push({ slug, reason: { text, ...(params ? { params } : {}) } }); };
    const isNew = !started(slug);
    const highestPassed = passed(slug);

    if (!scene.headsetAvailable) { hold("This scene isn't available for sessions yet"); continue; }
    if (profile?.motionSickness === "STRONG" && SCENE_FIT[slug]?.motion === "HIGH") { hold("This scene moves a lot, and the patient has strong motion sickness"); continue; }
    if (input.rejected.includes(slug)) { hold("You marked this scene as not suitable for now"); continue; }
    if (setback && isNew) {
      // A new scene is only right after a hard session when it is an easier step of the same path.
      const isEasier = latest?.slug != null && easier(latest.slug).some((x) => x.slug === slug);
      if (!isEasier) { hold("No new scenes right after a difficult session"); continue; }
    }
    const missing = isNew ? easier(slug).find((x) => (targeted(x.slug) || started(x.slug)) && !ready(x)) : undefined;
    if (missing) { hold("Comes after {scene}: complete level {level} there first", { scene: bySlug.get(missing.slug)!.name, level: missing.readyLevel }); continue; }
    if (highestPassed >= scene.topLevel) { hold("All levels of this scene are completed"); continue; }

    /* ---- where to start: a new scene always at level 1, a known one never above what is open ---- */
    let startLevel = 1;
    const previousSession = history(slug)[history(slug).length - 1];
    if (previousSession) {
      const practised = Math.max(1, ...previousSession.levels.map((l) => l.level));
      startLevel = Math.min(practised, evaluateGate(history(slug), rule, practised).maxAllowedLevel);
      if (setback && latest?.slug === slug) startLevel = Math.max(1, startLevel - 1);
    }

    /* ---- reasons and order ---- */
    let score = 0;
    const reasons: Reason[] = [];
    const add = (effect: Reason["effect"], points: number, text: string, params?: Text["params"]) => { score += points; reasons.push({ effect, text, ...(params ? { params } : {}) }); };
    if (isGoal(slug)) add("for", 30, "Matches the treatment goal");
    if (fear(slug) >= RELEVANT_FEAR) add("for", fear(slug) / 2, "The patient rated this fear {value}/100", { value: fear(slug) });
    const triggers = profile ? SCENE_FIT[slug]?.triggers.filter((t) => profile.triggers.includes(t)).length ?? 0 : 0;
    if (triggers) add("for", triggers * 5, "Contains triggers you recorded for this patient");
    const target = leadsTo.get(slug);
    if (target) add("for", fear(target) / 2 + 10, "A gentler first step before {scene}", { scene: bySlug.get(target)!.name });
    const step = pathOf(slug).find((x) => x.slug === slug);
    if (!isNew && highestPassed > 0) add("for", step && ready(step) ? 5 : 25, "Continues earlier work: level {level} is completed", { level: highestPassed });
    else if (!isNew) add("for", 25, "Started, but no level is completed yet");
    const before = easier(slug).filter((x) => started(x.slug));
    const done = before[before.length - 1];
    if (isNew && done && ready(done)) add("for", 25, "Next step after {scene}: level {level} is completed there", { scene: bySlug.get(done.slug)!.name, level: passed(done.slug) });
    if (isNew && done && input.homework && input.homework.postSuds < input.homework.preSuds) add("for", 5, "Real-life practice lowered distress from {before} to {after}", { before: input.homework.preSuds, after: input.homework.postSuds });
    if (setback && (latest?.slug === slug || isNew)) add("caution", latest?.slug === slug ? 0 : 10, setback.text, setback.params);
    if (previousSession?.cybersickness === "strong" && setback?.text !== "The patient reported strong cybersickness") add("caution", -20, "Strong cybersickness in the last session with this scene");
    if (profile?.motionSickness !== undefined && profile.motionSickness !== "NONE" && SCENE_FIT[slug]?.motion !== "LOW") add("caution", -10, "This scene moves, and the patient is prone to motion sickness");
    if (isNew) add("caution", 0, "New scene, so it starts at level 1");
    ranked.push({ slug, startLevel, isNew, reasons, score });
  }

  ranked.sort((a, b) => b.score - a.score); // stable: equal scores keep the catalogue's order
  const hasHistory = latest != null;
  return {
    basis: profile ? (hasHistory ? "BOTH" : "PROFILE") : hasHistory ? "HISTORY" : "NONE",
    suggestions: ranked.slice(0, MAX_SUGGESTIONS).map(({ score: _, ...s }) => s),
    heldBack,
  };
}
