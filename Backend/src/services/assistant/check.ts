import { validateConfig } from "../../scenes/catalog.js";
import type { ParameterDefinition, SceneConfig } from "../../scenes/catalog.js";
import { makesHarder } from "../exposure.js";
import type { AssistantResult, Intent, ProposedChange } from "./types.js";

/*
 * The server's own checks around the AI. Pure functions: whatever a model answers, these decide what a therapist sees.
 */

export { makesHarder };

/** Fixed answers, so that they are translated and a model can't word a refusal as advice. */
export const REFUSALS = {
  NO_SETTING: { message: "This scene has no setting for that. No change was made." },
  CLINICAL: { message: "The assistant only changes scene settings. It can't diagnose, assess a risk or advise on treatment." },
  RULES: { message: "The assistant can't skip levels or get around a rule, a stop or a consent." },
  DANGER: { message: "If the patient may be in danger, stop the exposure and look after the patient first." },
  HARDER: { message: "The assistant's suggestion would have made the scene harder without being asked, so it was discarded." },
  TOO_BIG: { message: "The assistant's suggestion would have made the scene much harder in one step, so it was discarded. Ask for a smaller step, or change the setting by hand." },
  INVALID: { message: "The assistant suggested something this scene can't do, so it was discarded." },
  POOL_EMPTY: { message: "The pool can be empty only at stages 1 to 3, while the patient stays on the deck. No change was made." },
  UNCHANGED: { message: "The scene is already set that way. No change was made." },
} as const;
export const refuse = (reason: keyof typeof REFUSALS): AssistantResult => ({ kind: "unsupported", message: REFUSALS[reason].message });

/** The most one proposal may raise a number setting. Everything else: a quarter of its range. Starting values, no clinician has checked them. */
const LARGEST_STEP: Record<string, (previous: number) => number> = {
  exposureStage: () => 1, sharkCount: () => 1, floorLevel: () => 5,
  distanceFromPool: () => 2, distanceFromWater: () => 2, distanceFromEdge: () => 2,
  sharkDistance: (previous) => Math.max(2, previous / 4), // 2 m matter when a shark is near, not when it is 80 m away
};
/** Rain isn't "two steps of weather": whoever asks for it means rain. */
const ANY_OPTION = new Set(["weather"]);
const MOST_HARDER_CHANGES = 2;

/** True when a harder change is too big for one approval. Therapists can still make it by hand. */
export function tooBigAStep(def: ParameterDefinition, previous: unknown, value: unknown): boolean {
  if (!makesHarder(def, previous, value) || def.object) return false; // colours and things have no steps
  if (def.type === "number") return Math.abs(Number(value) - Number(previous)) > (LARGEST_STEP[def.key]?.(Number(previous)) ?? (def.max - def.min) / 4) + 1e-6;
  const at = (v: unknown) => (def.type === "enum" ? def.options.findIndex((o) => o.value === v) : 0);
  return def.type === "enum" && !ANY_OPTION.has(def.key) && at(value) - at(previous) > 1;
}

/** Checks a proposal against the scene as it is now. Returns the changes worth showing, or a refusal. */
export function checkProposal(parameters: ParameterDefinition[], current: SceneConfig, proposal: { intent: Intent; changes: ProposedChange[] }):
  { changes: Record<string, unknown> } | { refusal: AssistantResult } {
  const requested = Object.fromEntries(proposal.changes.map((c) => [c.parameter, c.value]));
  // The same setting twice means the model contradicts itself.
  if (Object.keys(requested).length !== proposal.changes.length || !validateConfig(parameters, requested, current).ok) return { refusal: refuse("INVALID") };
  const changes = Object.fromEntries(Object.entries(requested).filter(([key, value]) => current[key] !== value));
  if (!Object.keys(changes).length) return { refusal: refuse("UNCHANGED") };
  // Levels are never skipped, whatever was asked for.
  if (Number(changes.exposureStage) > Number(current.exposureStage ?? 1) + 1) return { refusal: refuse("RULES") };
  // The app has the same rule (AquaphobiaEnvironment): nobody sits at, touches or stands in water that isn't there.
  const next = { ...current, ...changes };
  if (next["water.visible"] === false && (Number(next.exposureStage) > 3 || Number(next.waterDepth) > 0)) return { refusal: refuse("POOL_EMPTY") };
  const harder = parameters.filter((def) => def.key in changes && makesHarder(def, current[def.key] ?? def.default, changes[def.key]));
  if (harder.length && proposal.intent !== "harder") return { refusal: refuse("HARDER") };
  // One approval is one small step, also when a big one was asked for.
  if (harder.length > MOST_HARDER_CHANGES || harder.some((def) => tooBigAStep(def, current[def.key] ?? def.default, changes[def.key]))) return { refusal: refuse("TOO_BIG") };
  return { changes };
}

/* --------------------------------------------------------- personal data */

/** One spelling for the variants of a letter, so that "أحمد" and "احمد", or "José" and "jose", are the same. */
const plain = (text: string) => text.normalize("NFKD").replace(/[\u0300-\u036f\u0640\u064b-\u065f\u0670]/g, "").toLowerCase()
  .replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
const words = (text: string) => plain(text).match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * True when an instruction names the patient, or holds something that looks like an email address, a phone number, a
 * patient code or another long number. A name in another alphabet than the one it is stored in can't be recognised;
 * the page therefore also asks therapists to leave names out.
 */
export function hasPersonalData(instruction: string, patient: { firstName: string; lastName: string }): boolean {
  const text = plain(instruction);
  if (/\S+@\S+\.\S+/.test(text) || /\d(?:[\s().-]?\d){6,}/.test(text)) return true;
  const names = new Set(words(`${patient.firstName} ${patient.lastName}`).filter((w) => w.length > 1));
  // Arabic writes "and", "for", "with" and "like" as one letter in front of the word.
  return words(instruction).some((w) => names.has(w) || (/^[وفبلك]/.test(w) && names.has(w.slice(1))));
}
