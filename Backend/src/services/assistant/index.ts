import type { SceneAssistantProvider } from "./types.js";

/*
 * Provider registry. No AI provider is connected yet, so getAssistantProvider() returns null
 * and the API answers 503 AI_NOT_CONFIGURED. To connect an LLM later, implement
 * SceneAssistantProvider (e.g. ./openai.ts or ./anthropic.ts) that turns the instruction into
 * ProposedChange[] using only the scene's parameter keys, register it below and set
 * AI_PROVIDER (and the provider's API key) in the backend environment. Keys stay on the server.
 */
const providers: Record<string, () => SceneAssistantProvider> = {};

export function getAssistantProvider(): SceneAssistantProvider | null {
  const name = process.env.AI_PROVIDER?.trim();
  if (!name) return null;
  const factory = providers[name];
  if (!factory) {
    console.warn(`AI_PROVIDER="${name}" is not a registered provider; the AI assistant stays disabled.`);
    return null;
  }
  return factory();
}

export type { SceneAssistantProvider } from "./types.js";
