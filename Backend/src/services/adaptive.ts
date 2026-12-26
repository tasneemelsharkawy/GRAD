import type { ParameterDefinition, SceneConfig } from "../scenes/catalog.js";
import { exposureLevel, highestLevel, raisesExposure } from "./exposure.js";
import type { ExposureSummary } from "./exposure.js";
import { evaluateGate } from "./gate.js";
import type { GateRule, Text } from "./gate.js";

/*
 * Personalised recommendations for the next session. Transparent rules, not a language model: the same inputs always
 * give the same proposal, and every change carries its reason. The result is only ever stored as PENDING; nothing
 * reaches a plan or a headset until the therapist approves it.
 */
export const ENGINE = "adaptive-rules-v1";

export type Preferences = { pace?: "GENTLE" | "STANDARD" | undefined; calmWater?: boolean | undefined; reassurance?: string[] | undefined };
export type AdaptiveInput = {
  parameters: ParameterDefinition[];
  config: SceneConfig; // the settings the last session ended with
  history: ExposureSummary[]; // same scene, oldest first; the last one is the session to build on
  rule: GateRule;
  anxietyBefore: number | null; anxietyAfter: number | null; // 0-10
  observation: "CALM" | "COPING" | "AVOIDANT" | "OVERWHELMED" | null;
  feedbackPace: "SLOWER" | "SAME" | "FASTER" | null;
  preferences: Preferences;
  homework: { preSuds: number; postSuds: number } | null; // latest completed real-life practice
};
export type Category = "LEVEL" | "DEPTH" | "DISTANCE" | "VISIBILITY" | "WAVES" | "REASSURANCE";
export type Change = { parameter: string; value: number | boolean; previous: number | boolean; category: Category; raisesExposure: boolean; reason: Text };
export type Factor = Text & { effect: "ease" | "hold" | "advance" };
export type Recommendation = { direction: "EASE" | "HOLD" | "ADVANCE"; currentLevel: number; proposedLevel: number; changes: Change[]; factors: Factor[] };

/** Settings that make a scene feel safer, and that a patient can ask for. */
export const REASSURANCE_KEYS = ["safetyRail", "breathingGuide", "safetyReminders", "gazeTargets"] as const;

export function recommend(input: AdaptiveInput): Recommendation {
  const { parameters, config, rule } = input;
  const last = input.history[input.history.length - 1]!;
  const practised = last.levels.filter((l) => l.seconds > 0 || l.sudsLast != null);
  const main = practised[practised.length - 1] ?? null; // the highest level the patient practised
  // A headset with another version of the scene could report a level that this one doesn't have.
  const currentLevel = Math.min(highestLevel(parameters), main?.level ?? exposureLevel(parameters, config));
  const factors: Factor[] = [];
  const add = (effect: Factor["effect"], text: string, params?: Text["params"]) => { factors.push({ effect, text, ...(params ? { params } : {}) }); };

  /* ---- what the inputs say ---- */
  const stops = last.stopRequests.length;
  if (stops > rule.maxStopRequests) add("ease", "Stop requests in the last session: {count}", { count: stops });
  const end = main?.sudsLast ?? last.lastSuds;
  if (end == null) add("hold", "No distress ratings were recorded, so progress can't be judged");
  else if (end >= 70) add("ease", "Distress was still {value}/100 at the end of level {level}", { value: end, level: currentLevel });
  else if (end > rule.maxEndSuds) add("hold", "Distress ended at {value}/100, above this patient's target of {max}", { value: end, max: rule.maxEndSuds });
  else add("advance", "Distress came down to {value}/100, within this patient's target of {max}", { value: end, max: rule.maxEndSuds });
  const peak = main?.sudsPeak ?? last.peakSuds;
  if (peak != null && peak > rule.maxPeakSuds) add("hold", "Peak distress reached {value}/100, above the limit of {max}", { value: peak, max: rule.maxPeakSuds });
  if (main && main.seconds < rule.minStageSeconds) add("hold", "Time at level {level} was {value} seconds; the target is {min}", { value: main.seconds, level: currentLevel, min: rule.minStageSeconds });
  if (last.cybersickness === "strong") add("ease", "The patient reported strong cybersickness");
  if (input.anxietyBefore != null && input.anxietyAfter != null && input.anxietyAfter > input.anxietyBefore) add("hold", "Anxiety was higher after the session ({after}/10) than before it ({before}/10)", { after: input.anxietyAfter, before: input.anxietyBefore });
  if (input.observation === "OVERWHELMED") add("ease", "Your observation: the patient was overwhelmed");
  if (input.observation === "AVOIDANT") add("hold", "Your observation: the patient avoided parts of the scene");
  if (input.observation === "CALM") add("advance", "Your observation: the patient was calm");
  if (input.feedbackPace === "SLOWER") add("hold", "The patient asked for a slower pace");
  if (input.feedbackPace === "FASTER") add("advance", "The patient feels ready for more");
  if (input.preferences.pace === "GENTLE" && input.history.filter((h) => h.levels.some((l) => l.level === currentLevel)).length < 2) add("hold", "The patient prefers a gentle pace, so each level is repeated once");
  if (input.homework) {
    if (input.homework.postSuds >= 60) add("hold", "Real-life practice was still hard ({value}/100 afterwards)", { value: input.homework.postSuds });
    else if (input.homework.postSuds < input.homework.preSuds) add("advance", "Real-life practice lowered distress from {before} to {after}", { before: input.homework.preSuds, after: input.homework.postSuds });
  }

  /* ---- direction: easing wins over holding, holding wins over advancing ---- */
  const top = highestLevel(parameters);
  const next = Math.min(top, currentLevel + 1);
  let direction: Recommendation["direction"] = factors.some((f) => f.effect === "ease") ? "EASE" : factors.some((f) => f.effect === "hold") ? "HOLD" : "ADVANCE";
  if (direction === "ADVANCE" && next === currentLevel) { direction = "HOLD"; add("hold", "This is the scene's highest level"); }
  if (direction === "ADVANCE" && !evaluateGate(input.history, rule, next).allowed) { direction = "HOLD"; add("hold", "The criteria for level {level} aren't met yet", { level: next }); }

  /* ---- settings ---- */
  const changes: Change[] = [];
  const current = (key: string) => {
    const def = parameters.find((p) => p.key === key);
    return def ? { def, value: config[key] ?? def.default } : null;
  };
  const push = (key: string, value: number | boolean, category: Category, text: string) => {
    const c = current(key);
    if (!c || c.value === value || typeof c.value === "string") return;
    changes.push({ parameter: key, value, previous: c.value, category, raisesExposure: raisesExposure(key, c.value, value), reason: { text } });
  };
  const nudge = (key: string, by: number, category: Category, text: string) => {
    const c = current(key);
    if (!c || c.def.type !== "number" || typeof c.value !== "number") return;
    const { min, max, step } = c.def;
    const steps = Math.round((Math.min(max, Math.max(min, c.value + by)) - min) / step);
    push(key, Number((min + steps * step).toFixed(4)), category, text);
  };
  const staged = current("exposureStage") != null;
  const distance = ["distanceFromPool", "distanceFromWater", "distanceFromEdge", "sharkDistance"].find((k) => current(k));
  const waves = ["waterMovement", "waveHeight"].find((k) => current(k));
  const aids = (text: string, only: readonly string[] = REASSURANCE_KEYS) => { for (const key of only) push(key, true, "REASSURANCE", text); };

  if (direction === "EASE") {
    if (staged) push("exposureStage", Math.max(1, currentLevel - 1), "LEVEL", "Go back one level so the patient can finish with success");
    else nudge("floorLevel", -5, "LEVEL", "Go back one level so the patient can finish with success");
    const depth = current("waterDepth");
    if (typeof depth?.value === "number") {
      const now = depth.value;
      const lower = [0.9, 0.55, 0.25, 0].find((d) => d < now); // chest, waist, knee, ankle: the depths the stages use
      if (lower != null) push("waterDepth", lower, "DEPTH", "Shallower water is easier to judge and feels safer");
    }
    nudge("seaDepth", -4, "DEPTH", "A seabed that is closer makes the depth easier to judge");
    if (distance) nudge(distance, 1, "DISTANCE", "More distance lowers the exposure while the patient settles");
    nudge("waterClarity", 15, "VISIBILITY", "Clearer water shows the bottom and lowers uncertainty");
    if (waves) nudge(waves, -15, "WAVES", "Calmer water is more predictable");
    aids("Reassuring elements help the patient feel in control after a hard session");
  } else if (direction === "HOLD") {
    if (staged) push("exposureStage", currentLevel, "LEVEL", "Repeat the level that was practised until distress settles");
    if (end != null && end > rule.maxEndSuds) {
      nudge("waterClarity", 5, "VISIBILITY", "Slightly clearer water supports the patient at the same level");
      if (waves) nudge(waves, -5, "WAVES", "Slightly calmer water supports the patient at the same level");
      aids("A breathing guide helps distress settle at this level", ["breathingGuide"]);
    }
  } else {
    // One thing at a time: only the level goes up; everything around it stays the same or gets easier.
    if (staged) push("exposureStage", next, "LEVEL", "The criteria for the next level are met");
    // A plan keeps a distance that is larger than the default, which would stop the patient from reaching the next level.
    const away = distance && distance !== "sharkDistance" ? current(distance) : null;
    if (staged && away && typeof away.def.default === "number" && Number(away.value) > away.def.default) push(distance!, away.def.default, "DISTANCE", "The extra distance is no longer needed at the next level");
    if (!staged) nudge("floorLevel", 5, "LEVEL", "The criteria for the next level are met");
    aids("Safety reminders stay on for the first visit to a new level", ["safetyReminders"]);
  }

  /* ---- the patient's preferences ---- */
  const touched = new Set(changes.map((c) => c.parameter));
  if (input.preferences.calmWater && waves && !touched.has(waves) && Number(current(waves)?.value) > 20) push(waves, 20, "WAVES", "The patient prefers calm water");
  for (const key of input.preferences.reassurance ?? []) if ((REASSURANCE_KEYS as readonly string[]).includes(key) && !touched.has(key)) push(key, true, "REASSURANCE", "The patient asked for this kind of support");

  const proposedLevel = exposureLevel(parameters, { ...config, ...Object.fromEntries(changes.map((c) => [c.parameter, c.value])) });
  return { direction, currentLevel, proposedLevel, changes, factors };
}
