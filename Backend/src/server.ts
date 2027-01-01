import "dotenv/config";
import app from "./app.js";
import { syncSceneCatalog } from "./services/scenes.js";
import { sweepStaleVrConnections } from "./services/vrStatus.js";
import { startSessionHub } from "./services/sessionHub.js";
import { scheduleRetention } from "./services/retention.js";
import { expireOldProposals, flagUnconfirmedCommands } from "./services/commands.js";
import { flagUnfinishedSessions } from "./services/unfinished.js";
import { raiseAlerts, sweepAbsentTherapists } from "./services/presence.js";
import { reviewFinishedSessions } from "./services/safetyReview.js";
import { crisisThreshold } from "./services/crisis.js";
import { checkMailSettings } from "./utils/mailer.js";
import { checkDocumentSettings } from "./services/documentStore.js";
import { remindLicenses } from "./services/license.js";
import { log, logError } from "./lib/logger.js";

const PORT = Number(process.env.PORT) || 3000;

async function main() {
  crisisThreshold(); // a wrong setting should stop the start, not a patient's rating
  checkMailSettings();
  checkDocumentSettings();
  // Keep the Scene table in step with src/scenes/catalog.ts.
  await syncSceneCatalog();
  // Session updates are shared between all API instances.
  await startSessionHub();
  scheduleRetention();
  const every = (seconds: number, job: () => Promise<unknown>, failed: string) => { setInterval(() => { job().catch(logError(failed)); }, seconds * 1000).unref(); };
  every(10, sweepStaleVrConnections, "vr.sweep_failed");
  every(3, flagUnconfirmedCommands, "commands.check_failed");
  every(3, expireOldProposals, "proposals.expire_failed");
  every(5, sweepAbsentTherapists, "presence.sweep_failed");
  every(5, raiseAlerts, "alerts.failed");
  every(30, reviewFinishedSessions, "safety_review.failed");
  flagUnfinishedSessions().catch(logError("unfinished.check_failed"));
  every(5 * 60, flagUnfinishedSessions, "unfinished.check_failed");
  remindLicenses().catch(logError("license.check_failed"));
  every(3600, remindLicenses, "license.check_failed");
  app.listen(PORT, () => {
    log("info", "server.started", { port: PORT });
  });
}

main().catch((error) => {
  log("error", "server.start_failed", { error });
  process.exit(1);
});
