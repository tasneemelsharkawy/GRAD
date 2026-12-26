/*
 * npm run assistant:try -- "Make the water calmer" [scene]
 * Asks the local model directly, without the website or a database, and shows what the server's checks make of the answer.
 * The first call also loads the model, which can take longer than the 20 seconds a session waits: run it again then.
 */
import "dotenv/config";
import { SCENE_CATALOG, defaultConfig } from "../src/scenes/catalog.js";
import { checkProposal } from "../src/services/assistant/check.js";
import { OllamaProvider, localOllama } from "../src/services/assistant/ollama.js";

const [instruction = "Make the water calmer and reduce the background sound.", slug = "aquaphobia-poolside"] = process.argv.slice(2);
const scene = SCENE_CATALOG.find((s) => s.slug === slug);
if (!scene) { console.error(`Unknown scene. Choose one of: ${SCENE_CATALOG.map((s) => s.slug).join(", ")}`); process.exit(1); }
const options = localOllama();
if (!options) { console.error("OLLAMA_BASE_URL must be on this computer, and OLLAMA_MODEL can't be a cloud model."); process.exit(1); }

const provider = new OllamaProvider(options);
const current = defaultConfig(scene.parameters);
const started = Date.now();
try {
  const result = await provider.interpret(instruction, { scene, currentConfig: current, sessionStatus: "IN_PROGRESS" });
  console.log(`${provider.model} (${(await provider.modelVersion())?.slice(0, 12) ?? "unknown version"}), ${((Date.now() - started) / 1000).toFixed(1)} s`);
  console.log("Answer: ", JSON.stringify(result));
  if (result.kind === "proposal") console.log("Checked:", JSON.stringify(checkProposal(scene.parameters, current, result)));
} catch (error) {
  console.error("No suggestion:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
