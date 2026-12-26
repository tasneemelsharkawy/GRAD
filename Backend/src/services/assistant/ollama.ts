
import type {
  AssistantContext,
  AssistantResult,
  SceneAssistantProvider,
  ProposedChange,
} from "./types.js";

export class OllamaProvider implements SceneAssistantProvider {
  readonly name = "ollama";

  async interpret(
    instruction: string,
    context: AssistantContext,
  ): Promise<AssistantResult> {
    const baseUrl = (
      process.env.OLLAMA_BASE_URL ?? "http://127.0.0.1:11434"
    ).replace(/\/$/, "");

    const model = process.env.OLLAMA_MODEL ?? "qwen3.5:4b";

    const systemPrompt = `
You are a therapeutic VR scene configuration assistant.

Your role is to translate therapist instructions into proposed changes
to an EXISTING Unity scene.

STRICT RULES:
1. Use ONLY the parameters provided in availableParameters.
2. Never invent parameter names or capabilities.
3. Respect parameter types, minimums, maximums, steps, and enum options.
4. Use currentConfig as the starting configuration.
5. Change only parameters relevant to the therapist's instruction.
6. Do not change unrelated parameters.
7. Do not repeat unchanged parameter values.
8. If the instruction is ambiguous, return clarification.
9. If the requested change cannot be represented, return unsupported.
10. Never generate code or modify Unity directly.
11. Every proposal requires therapist approval.

OUTPUT RULES:
- Return valid JSON only.
- No markdown.
- No reasoning or additional explanations.
- Keep summaries short and clear.
- Use exact parameter keys and correct value types.

PROPOSAL FORMAT:
{
  "kind": "proposal",
  "summary": "Short description of proposed changes",
  "changes": [
    { "parameter": "exactParameterKey", "value": 10 }
  ]
}

CLARIFICATION FORMAT:
{
  "kind": "clarification",
  "message": "Question for the therapist"
}

UNSUPPORTED FORMAT:
{
  "kind": "unsupported",
  "message": "Why this request cannot be represented"
}
`;

    const userPrompt = JSON.stringify({
      instruction,
      scene: {
        slug: context.scene.slug,
        name: context.scene.name,
      },
      availableParameters: context.scene.parameters,
      currentConfig: context.currentConfig,
      sessionStatus: context.sessionStatus,
    });

    const response = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(60000),
      body: JSON.stringify({
        model,
        stream: false,
        think: false,
        format: "json",
        options: {
          temperature: 0.1,
          num_predict: 256,
        },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
      }),
    });

    if (!response.ok) {
      throw new Error(
        `Ollama request failed: ${response.status} ${response.statusText}`,
      );
    }

    const data = await response.json() as {
      message?: {
        content?: string;
      };
    };

    const content = data.message?.content;

    if (!content) {
      throw new Error("Ollama returned an empty response.");
    }

    let parsed: unknown;

    try {
      parsed = JSON.parse(content);
    } catch {
      return {
        kind: "clarification",
        message: "The AI returned invalid JSON. Please try again.",
      };
    }

    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("kind" in parsed)
    ) {
      return {
        kind: "clarification",
        message: "The AI response could not be understood.",
      };
    }

    const result = parsed as Record<string, unknown>;

    if (
      result.kind === "clarification" ||
      result.kind === "unsupported"
    ) {
      if (
        typeof result.message === "string" &&
        result.message.trim().length > 0
      ) {
        return {
          kind: result.kind,
          message: result.message,
        };
      }
    }

    if (
      result.kind === "proposal" &&
      typeof result.summary === "string" &&
      result.summary.trim().length > 0 &&
      Array.isArray(result.changes) &&
      result.changes.length > 0
    ) {
      const changes: ProposedChange[] = [];

      for (const item of result.changes) {
        if (
          typeof item !== "object" ||
          item === null ||
          !("parameter" in item) ||
          !("value" in item)
        ) {
          return {
            kind: "clarification",
            message: "The AI returned an incorrectly formatted proposal.",
          };
        }

        const change = item as Record<string, unknown>;
        const value = change.value;

        if (
          typeof change.parameter !== "string" ||
          change.parameter.trim().length === 0 ||
          !(
            typeof value === "number" ||
            typeof value === "boolean" ||
            typeof value === "string"
          ) ||
          (typeof value === "number" && !Number.isFinite(value))
        ) {
          return {
            kind: "clarification",
            message: "The AI returned an invalid parameter value.",
          };
        }

        changes.push({
          parameter: change.parameter,
          value,
        });
      }

      return {
        kind: "proposal",
        summary: result.summary,
        changes,
      };
    }

    return {
      kind: "clarification",
      message: "The AI could not produce a valid proposal.",
    };
  }
}
