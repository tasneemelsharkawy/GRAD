import type { SceneAssistantProvider } from "./types.js";
import { OllamaProvider, localOllama } from "./ollama.js";
import { log } from "../../lib/logger.js";
import { flagOn } from "../flags.js";

/*
 * The only door to the AI: the rest of the server imports from this file and never from the others in this folder
 * (tests/architecture.test.ts). See docs/ARCHITECTURE.md.
 */
export { checkProposal, hasPersonalData } from "./check.js";
export { PROMPT_VERSION } from "./prompt.js";
export { AssistantUnavailable } from "./types.js";
export { MOOD_PROMPT_VERSION } from "./mood.js";
export type { Mood } from "./mood.js";

/** A new provider is one file next to ollama.ts and one line here. */
const providers: Record<string, () => SceneAssistantProvider | null> = {
  ollama: () => { const options = localOllama(); return options && new OllamaProvider(options); },
};

/** Null while the assistant is off: in production, without the administrator's switch, or without a valid provider. */
export async function getAssistantProvider(): Promise<SceneAssistantProvider | null> {
  if (!(await flagOn("ai.assistant"))) return null;
  const name = process.env.AI_PROVIDER?.trim().toLowerCase();
  if (!name) return null;
  const provider = Object.hasOwn(providers, name) ? providers[name]!() : null;
  if (!provider) log("warn", "assistant.provider_refused", { provider: name });
  return provider;
}
