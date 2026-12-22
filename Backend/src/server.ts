import "dotenv/config";
import app from "./app.js";
import { syncSceneCatalog } from "./services/scenes.js";
import { sweepStaleVrConnections } from "./services/vrStatus.js";
import { startSessionHub } from "./services/sessionHub.js";
import { scheduleRetention } from "./services/retention.js";
import { flagUnconfirmedCommands } from "./services/commands.js";
import { flagUnfinishedSessions } from "./services/unfinished.js";

const PORT = Number(process.env.PORT) || 3000;

async function main() {
  // Keep the Scene table in step with src/scenes/catalog.ts.
  await syncSceneCatalog();
  // Session updates are shared between all API instances.
  await startSessionHub();
  scheduleRetention();
  setInterval(() => { sweepStaleVrConnections().catch((error) => console.error("VR sweep failed:", error)); }, 10_000).unref();
  setInterval(() => { flagUnconfirmedCommands().catch((error) => console.error("Command check failed:", error)); }, 3_000).unref();
  const checkUnfinished = () => { flagUnfinishedSessions().catch((error) => console.error("Unfinished-session check failed:", error)); };
  checkUnfinished();
  setInterval(checkUnfinished, 5 * 60_000).unref();
  app.listen(PORT, () => {
    console.log(`MindWell API is running on port ${PORT}`);
  });
}

main().catch((error) => {
  console.error("Server failed to start:", error);
  process.exit(1);
});
