import "dotenv/config";
import app from "./app.js";
import { syncSceneCatalog } from "./services/scenes.js";
import { sweepStaleVrConnections } from "./services/vrStatus.js";

const PORT = Number(process.env.PORT) || 3000;

async function main() {
  // Keep the Scene table in step with src/scenes/catalog.ts.
  await syncSceneCatalog();
  setInterval(() => { sweepStaleVrConnections().catch((error) => console.error("VR sweep failed:", error)); }, 10_000).unref();
  app.listen(PORT, () => {
    console.log(`MindWell API is running on port ${PORT}`);
  });
}

main().catch((error) => {
  console.error("Server failed to start:", error);
  process.exit(1);
});
