
import type { SceneAssistantProvider } from "./types.js";
import { OllamaProvider } from "./ollama.js";
import { log } from "../../lib/logger.js";
import { flagOn } from "../flags.js";

const providers: Record<string, () => SceneAssistantProvider> = {
  ollama: () => new OllamaProvider(),
};

export async function getAssistantProvider(): Promise<SceneAssistantProvider | null> {
  if (!(await flagOn("ai.assistant"))) return null;

  const name = process.env.AI_PROVIDER?.trim().toLowerCase();

  if (!name) return null;

  const factory = providers[name];

  if (!factory) {
    log("warn", "assistant.unknown_provider", { provider: name });
    return null;
  }

  return factory();
}

export type {
  SceneAssistantProvider,
  AssistantContext,
  AssistantResult,
  ProposedChange,
} from "./types.js";
