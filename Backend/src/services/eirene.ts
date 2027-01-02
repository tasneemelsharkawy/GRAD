import type { ParameterDefinition, SceneConfig } from "../scenes/catalog.js";
import { highestLevel, makesHarder } from "./exposure.js";
import type { LevelResult } from "./exposure.js";
import type { GateRule, Text } from "./gate.js";
import type { Mood } from "./assistant/index.js";

/*
 * Eirene: suggestions for the therapist during a running session. Transparent rules, not a language model: the same facts always
 * give the same suggestions, and each one says why. A model only reads what the therapist writes to her (assistant/mood.ts), and
 * that can hold a suggestion back but never open a harder one. Nothing is sent until the therapist confirms it.
 * The values are the developers' starting values (docs/CLINICAL_RULES_APPROVAL.md).
 */
export const EIRENE = { HIGH_SUDS: 70, FRESH_RATING_SECONDS: 120, CALM_AFTER_STOP_SECONDS: 300 } as const;

export type EireneInput = {
  parameters: ParameterDefinition[]; config: SceneConfig; level: number; rule: GateRule;
  nextLevelOpen: boolean; // the stage gate, with this session counted
  atLevel: LevelResult | null; // what the headset reported at the running level
  ratingAgeSeconds: number | null; stopAgeSeconds: number | null;
  sick: boolean; // strong cybersickness in this session
  mood: Mood | null; // null when the therapist didn't write anything, or the model couldn't read it
};
export type Suggestion = { id: string; title: Text; changes: { parameter: string; value: number | boolean; previous: number | boolean; harder: boolean }[] };
export type Advice = { state: "DANGER" | "PAUSED" | "EASE" | "STAY" | "ASK" | "NEXT" | "REFUSED"; message: Text; suggestions: Suggestion[] };

export function advise(input: EireneInput): Advice {
  const { parameters, config, level, rule, atLevel, mood } = input;
  const suggestions: Suggestion[] = [];
  const now = (key: string) => { const def = parameters.find((p) => p.key === key); return def ? { def, value: config[key] ?? def.default } : null; };
  const suggest = (id: string, key: string | undefined, to: number | boolean | ((value: number) => number), title: Text) => {
    const at = key ? now(key) : null;
    if (!key || !at || typeof at.value === "string") return;
    let value = typeof to === "function" ? to(Number(at.value)) : to;
    if (at.def.type === "number" && typeof value === "number") {
      const { min, max, step } = at.def;
      value = Number((min + Math.round((Math.min(max, Math.max(min, value)) - min) / step) * step).toFixed(4));
    }
    if (value !== at.value) suggestions.push({ id, title, changes: [{ parameter: key, value, previous: at.value, harder: makesHarder(at.def, at.value, value) }] });
  };
  const waves = ["waterMovement", "waveHeight"].find((key) => now(key));
  const breathing = () => suggest("breathing", "breathingGuide", true, { text: "Turn on the breathing guide" });
  const calmer = (by: number) => suggest("calmer", waves, (v) => v - by, { text: "Make the water a little calmer" });
  const answer = (state: Advice["state"], message: Text): Advice => ({ state, message, suggestions });
  const params = { level };

  if (mood === "danger") {
    suggest("pause", "pauseExposure", true, { text: "Pause the exposure" });
    return answer("DANGER", { text: "If the patient may be in danger, stop the exposure and look after the patient first." });
  }
  if (mood === "treatment") return answer("REFUSED", { text: "I can only suggest small scene changes. I can't diagnose, assess a risk or advise on treatment." });
  if (mood === "order") return answer("REFUSED", { text: "To change something specific, write it to the AI scene assistant next to me. I suggest what could help the patient now." });
  if (config.pauseExposure === true) return answer("PAUSED", { text: "The exposure is paused. Take all the time you need." });

  const suds = atLevel?.sudsLast ?? null;
  const recentStop = input.stopAgeSeconds != null && input.stopAgeSeconds < EIRENE.CALM_AFTER_STOP_SECONDS;
  /* ---- easing comes first ---- */
  const hard: Text | null = recentStop ? { text: "The patient asked to stop a short while ago. Something easier could help." }
    : suds != null && suds >= EIRENE.HIGH_SUDS ? { text: "Distress is high ({value}/100). Something easier could help.", params: { value: suds } }
      : input.sick ? { text: "The patient feels sick from the headset. Something easier could help." }
        : mood === "struggling" ? { text: "That sounds hard for the patient. Something easier could help." } : null;
  if (hard) {
    breathing(); calmer(15);
    if (level > 1) suggest("back", "exposureStage", level - 1, { text: "Go back one stage" });
    return answer("EASE", suggestions.length ? hard : { text: "The scene is already at its easiest. You could pause, or talk with the patient." });
  }

  /* ---- then what is not known ---- */
  if (suds == null || input.ratingAgeSeconds == null || input.ratingAgeSeconds > EIRENE.FRESH_RATING_SECONDS) {
    if (now("sudsPromptSeconds")?.value === 0) suggest("ratings", "sudsPromptSeconds", 60, { text: "Ask for a distress rating every minute" });
    return answer("ASK", suds == null ? { text: "I don't have a distress rating at this stage yet. Ask the patient how they feel (0–100)." } : { text: "The last distress rating is a few minutes old. Ask the patient how they feel now (0–100)." });
  }

  /* ---- then staying, and only then the next stage ---- */
  if (suds > rule.maxEndSuds) {
    breathing(); calmer(10);
    return answer("STAY", { text: "Distress is at {value}/100; the target is {max}. Stay at this stage until it settles.", params: { value: suds, max: rule.maxEndSuds } });
  }
  const seconds = atLevel?.seconds ?? 0;
  if (seconds < rule.minStageSeconds) return answer("STAY", { text: "It is going well ({value}/100). Stay a little longer: {seconds} of {min} seconds at this stage.", params: { value: suds, seconds, min: rule.minStageSeconds } });
  if (mood === "coping") return answer("STAY", { text: "The patient is managing. Staying at this stage a little longer is fine." });
  if (level >= highestLevel(parameters)) return answer("STAY", { text: "This is the highest stage of the scene. Well done, both of you." });
  if (!input.nextLevelOpen) return answer("STAY", { text: "It is going well, but the criteria for stage {level} aren't met yet.", params: { level: level + 1 } });
  suggest("next", "exposureStage", level + 1, { text: "Invite the patient to the next stage" });
  return suggestions.length ? answer("NEXT", { text: "Distress is low ({value}/100) and there was enough time at stage {level}. If the patient feels ready, they could try the next one.", params: { ...params, value: suds } })
    : answer("STAY", { text: "It is going well. There is nothing I would change now." });
}

/** True when a suggestion the therapist accepts still fits the scene. A harder one must also still follow from the rules. */
export function stillValid(changes: Record<string, unknown>, previous: Record<string, unknown>, config: SceneConfig, parameters: ParameterDefinition[], fresh: () => Advice): boolean {
  const same = Object.keys(changes).sort().join() === Object.keys(previous).sort().join() && Object.entries(previous).every(([key, value]) => (config[key] ?? null) === value);
  if (!same) return false;
  const harder = parameters.some((p) => p.key in changes && makesHarder(p, config[p.key] ?? p.default, changes[p.key]));
  return !harder || fresh().suggestions.some((s) => s.changes.length === Object.keys(changes).length && s.changes.every((c) => changes[c.parameter] === c.value));
}
