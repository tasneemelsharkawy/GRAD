import { buildPrompt, confirmHarder, secondLook, readAnswer } from "./prompt.js";
import type { Prompt } from "./prompt.js";
import { moodPrompt, readMood } from "./mood.js";
import { AssistantUnavailable } from "./types.js";
import type { AssistantContext, AssistantResult, SceneAssistantProvider } from "./types.js";

const TIMEOUT_MS = 20_000; // docs/AI.md: a session never waits longer

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
/**
 * Only a model on this computer may be used: there is no contract with anybody else about patients' data (docs/AI.md).
 * Ollama also offers "cloud" models, which it passes on to its own servers. Returns null when the settings aren't allowed.
 */
export function localOllama(): { baseUrl: string; model: string } | null {
  const model = process.env.OLLAMA_MODEL?.trim() || "qwen3.5:4b";
  try {
    const url = new URL(process.env.OLLAMA_BASE_URL?.trim() || "http://127.0.0.1:11434");
    if (!LOCAL_HOSTS.has(url.hostname) || /[:-]cloud$/i.test(model)) return null;
    return { baseUrl: url.href.replace(/\/$/, ""), model };
  } catch { return null; }
}

export class OllamaProvider implements SceneAssistantProvider {
  readonly name = "ollama";
  readonly model: string;
  private readonly baseUrl: string;

  constructor(options: { baseUrl: string; model: string }) {
    this.baseUrl = options.baseUrl; this.model = options.model;
  }

  async interpret(instruction: string, context: AssistantContext): Promise<AssistantResult> {
    const signal = AbortSignal.timeout(TIMEOUT_MS); // for all questions together
    const ask = (prompt: Prompt) => this.chat(prompt, signal);
    const answer = await secondLook(readAnswer(await ask(buildPrompt(instruction, context))), instruction, context, ask);
    return confirmHarder(answer, instruction, context, ask);
  }

  async readMood(message: string) {
    return readMood(await this.chat(moodPrompt(message), AbortSignal.timeout(TIMEOUT_MS)));
  }

  private async chat({ system, user, format }: Prompt, signal: AbortSignal): Promise<string | undefined> {
    try {
      const response = await fetch(`${this.baseUrl}/api/chat`, {
        method: "POST", headers: { "Content-Type": "application/json" }, signal, redirect: "error",
        body: JSON.stringify({
          model: this.model, stream: false, think: false, format,
          keep_alive: "30m", // loading the model takes longer than answering
          options: { temperature: 0, num_predict: 400, num_ctx: 8192 },
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
        }),
      });
      if (!response.ok) throw new Error(`Ollama answered ${response.status}`);
      return ((await response.json()) as { message?: { content?: string } }).message?.content;
    } catch (error) {
      throw new AssistantUnavailable(error instanceof Error ? error.message : "Ollama can't be reached", { cause: error });
    }
  }

  async modelVersion() {
    try {
      const response = await fetch(`${this.baseUrl}/api/tags`, { signal: AbortSignal.timeout(2_000), redirect: "error" });
      const { models } = (await response.json()) as { models?: { name?: string; digest?: string }[] };
      const wanted = this.model.includes(":") ? this.model : `${this.model}:latest`;
      return models?.find((m) => m.name === wanted)?.digest ?? null;
    } catch { return null; }
  }
}
