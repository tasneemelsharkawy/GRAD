import type { SceneAssistantProvider } from "./types.js";
import { log } from "../../lib/logger.js";
import { flagOn } from "../flags.js";

/*
 * Provider registry. No AI provider is connected yet, so getAssistantProvider() returns null
 * and the API answers 503 AI_NOT_CONFIGURED. To connect an LLM later, implement
 * SceneAssistantProvider (e.g. ./openai.ts or ./anthropic.ts) that turns the instruction into
 * ProposedChange[] using only the scene's parameter keys, register it below and set
 * AI_PROVIDER (and the provider's API key) in the backend environment. Keys stay on the server.
 * The switch ai.assistant (services/flags.ts) must be on as well; switching it off stops the AI at once (docs/AI.md).
 */
const providers: Record<string, () => SceneAssistantProvider> = {};

export async function getAssistantProvider(): Promise<SceneAssistantProvider | null> {
  if (!(await flagOn("ai.assistant"))) return null;
  const name = process.env.AI_PROVIDER?.trim();
  if (!name) return null;
  const factory = providers[name];
  if (!factory) {
    log("warn", "assistant.unknown_provider", { provider: name });
    return null;
  }
  return factory();
}

export type { SceneAssistantProvider } from "./types.js";
