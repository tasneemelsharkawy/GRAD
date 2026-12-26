
import { OllamaProvider } from "./ollama.js";
import type { AssistantContext } from "./types.js";
import {
  SCENE_CATALOG,
  defaultConfig,
  validateConfig,
} from "../../scenes/catalog.js";

async function main() {
  const scene = SCENE_CATALOG.find(
    (s) => s.slug === "aquaphobia-poolside"
  );

  if (!scene) {
    throw new Error("Test scene not found.");
  }

  const context: AssistantContext = {
    scene: {
      slug: scene.slug,
      name: scene.name,
      parameters: scene.parameters,
    },
    currentConfig: defaultConfig(scene.parameters),
    sessionStatus: "ACTIVE",
  };

  const instruction =
    "Make the water calmer and reduce the background sound.";

  console.log("Therapist instruction:", instruction);
  console.log("Sending request to Qwen...\n");

  const provider = new OllamaProvider();

  const result = await provider.interpret(instruction, context);

  console.log("AI result:");
  console.log(JSON.stringify(result, null, 2));

  if (result.kind === "proposal") {
    const changes = Object.fromEntries(
      result.changes.map((change) => [
        change.parameter,
        change.value,
      ])
    );

    const validation = validateConfig(
      scene.parameters,
      changes,
      context.currentConfig
    );

    console.log("\nScene validation:");

    if (validation.ok) {
      console.log("SUCCESS: All proposed changes are valid.");
    } else {
      console.log("FAILED:", validation.errors);
    }
  }
}

main().catch((error) => {
  console.error("Test failed:", error);
  process.exitCode = 1;
});
