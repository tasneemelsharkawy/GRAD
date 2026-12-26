
import type { ParameterDefinition, SceneConfig } from "../../scenes/catalog.js";

/**
 * Context provided to the AI assistant.
 * Contains the scene definition and its current configuration.
 */
export type AssistantContext = {
  scene: {
    slug: string;
    name: string;
    parameters: ParameterDefinition[];
  };
  currentConfig: SceneConfig;
  sessionStatus: string;
};

/** One proposed change to a scene parameter. */
export type ProposedChange = {
  parameter: string;
  value: number | boolean | string;
};

/**
 * Possible results returned by an AI provider.
 */
export type AssistantResult =
  | {
      kind: "proposal";
      summary: string;
      changes: ProposedChange[];
    }
  | {
      kind: "clarification";
      message: string;
    }
  | {
      kind: "unsupported";
      message: string;
    };

/**
 * Provider-independent interface.
 * Every AI provider must implement this contract.
 */
export interface SceneAssistantProvider {
  readonly name: string;

  interpret(
    instruction: string,
    context: AssistantContext
  ): Promise<AssistantResult>;
}
