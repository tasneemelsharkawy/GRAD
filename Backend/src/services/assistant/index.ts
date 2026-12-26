import type { SceneAssistantProvider } from "./types.js";
import { OllamaProvider, localOllama } from "./ollama.js";
import { log } from "../../lib/logger.js";
import { flagOn } from "../flags.js";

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
