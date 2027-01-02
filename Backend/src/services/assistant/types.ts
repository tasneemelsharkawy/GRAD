import type { ParameterDefinition, SceneConfig } from "../../scenes/catalog.js";
import type { Mood } from "./mood.js";

/** Everything a provider may see (docs/AI.md). Picked field by field; never pass a whole record. */
export type AssistantContext = {
  scene: { slug: string; name: string; parameters: ParameterDefinition[] };
  currentConfig: SceneConfig;
  sessionStatus: string;
};

export type ProposedChange = { parameter: string; value: number | boolean | string };

/** What the therapist asked for. A proposal may raise the exposure only when this is "harder". */
export type Intent = "easier" | "harder" | "other";

export type AssistantResult =
  | { kind: "proposal"; intent: Intent; changes: ProposedChange[] }
  | { kind: "clarification"; message: string }
  | { kind: "unsupported"; message: string };

/** The provider is unreachable, too slow, or answered with something unusable. The therapist carries on by hand. */
export class AssistantUnavailable extends Error {}

/** Provider-independent interface. Every AI provider implements it. */
export interface SceneAssistantProvider {
  readonly name: string;
  readonly model: string;
  /** Throws AssistantUnavailable when there is no usable answer. */
  interpret(instruction: string, context: AssistantContext): Promise<AssistantResult>;
  /** What the therapist's message to Eirene says about the patient. Only the message is sent. Throws AssistantUnavailable. */
  readMood(message: string): Promise<Mood>;
  /** The exact build of the model, for the audit log. Null when it can't be found out. */
  modelVersion(): Promise<string | null>;
}
