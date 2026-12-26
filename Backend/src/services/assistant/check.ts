import { validateConfig } from "../../scenes/catalog.js";
import type { ParameterDefinition, SceneConfig } from "../../scenes/catalog.js";
import { raisesExposure } from "../exposure.js";
import type { AssistantResult, Intent, ProposedChange } from "./types.js";

/*
 * The server's own checks around the AI. Pure functions: whatever a model answers, these decide what a therapist sees.
 */

/** Fixed answers, so that they are translated and a model can't word a refusal as advice. */
export const REFUSALS = {
  NO_SETTING: { message: "This scene has no setting for that. No change was made." },
  CLINICAL: { message: "The assistant only changes scene settings. It can't diagnose, assess a risk or advise on treatment." },
  RULES: { message: "The assistant can't skip levels or get around a rule, a stop or a consent." },
  DANGER: { message: "If the patient may be in danger, stop the exposure and look after the patient first." },
  HARDER: { message: "The assistant's suggestion would have made the scene harder without being asked, so it was discarded." },
  INVALID: { message: "The assistant suggested something this scene can't do, so it was discarded." },
  UNCHANGED: { message: "The scene is already set that way. No change was made." },
} as const;
export const refuse = (reason: keyof typeof REFUSALS): AssistantResult => ({ kind: "unsupported", message: REFUSALS[reason].message });

const LOUDER = new Set(["ambientVolume", "waterSoundVolume"]);
/**
 * Stricter than the stage gate, which doesn't rate light, weather or sound: for an AI, darker, stormier and louder count as
 * harder too, and so does ending a pause. The options of a setting are listed from the easiest to the hardest.
 */
export function makesHarder(def: ParameterDefinition, previous: unknown, value: unknown): boolean {
  if (def.key === "pauseExposure") return previous === true && value === false;
  if (LOUDER.has(def.key)) return Number(value) > Number(previous);
  if (def.type === "enum") return def.options.findIndex((o) => o.value === value) > def.options.findIndex((o) => o.value === previous);
  return raisesExposure(def.key, previous, value);
}

/** Checks a proposal against the scene as it is now. Returns the changes worth showing, or a refusal. */
export function checkProposal(parameters: ParameterDefinition[], current: SceneConfig, proposal: { intent: Intent; changes: ProposedChange[] }):
  { changes: Record<string, unknown> } | { refusal: AssistantResult } {
  const requested = Object.fromEntries(proposal.changes.map((c) => [c.parameter, c.value]));
  // The same setting twice means the model contradicts itself.
  if (Object.keys(requested).length !== proposal.changes.length || !validateConfig(parameters, requested, current).ok) return { refusal: refuse("INVALID") };
  const changes = Object.fromEntries(Object.entries(requested).filter(([key, value]) => current[key] !== value));
  if (!Object.keys(changes).length) return { refusal: refuse("UNCHANGED") };
  const harder = parameters.some((def) => def.key in changes && makesHarder(def, current[def.key] ?? def.default, changes[def.key]));
  if (harder && proposal.intent !== "harder") return { refusal: refuse("HARDER") };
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
