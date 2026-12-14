/*
 * AI Scene Assistant contracts (provider-independent).
 *
 * Flow: therapist instruction -> provider.interpret() -> proposed parameter changes ->
 * validated against the scene's parameter definitions -> stored as a PROPOSED SceneCommand ->
 * therapist approves -> APPROVED command is delivered to the connected VR client -> the
 * client reports APPLIED or FAILED. Nothing reaches the VR client without approval.
 */
import type { ParameterDefinition, SceneConfig } from "../../scenes/catalog.js";

export type AssistantContext = {
  scene: { slug: string; name: string; parameters: ParameterDefinition[] };
  currentConfig: SceneConfig;
  // Optional context a provider may use; never includes therapist notes.
  sessionStatus: string;
};

/** One proposed change to a scene parameter. */
export type ProposedChange = { parameter: string; value: number | boolean | string };

export type AssistantResult =
  | { kind: "proposal"; summary: string; changes: ProposedChange[] }
  | { kind: "clarification"; message: string } // the instruction is ambiguous; ask the therapist
  | { kind: "unsupported"; message: string }; // the request cannot be expressed with the scene's parameters

export interface SceneAssistantProvider {
  readonly name: string;
  interpret(instruction: string, context: AssistantContext): Promise<AssistantResult>;
}
