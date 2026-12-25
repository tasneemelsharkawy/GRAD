/*
 * npm run backup                 makes a backup, proves that it can be restored, and removes the oldest ones
 * npm run backup:check [name]    proves it again for the newest backup, or the named one
 * npm run backup:restore <name>  restores into RESTORE_DATABASE_URL and RESTORE_UPLOAD_DIR, which must be empty
 * Ends with an error code when anything went wrong, so that a scheduler can raise the alarm. See docs/BACKUPS.md.
 */
import "dotenv/config";
import { log } from "../src/lib/logger.js";
import { checkBackup, listBackups, makeBackup, removeOldBackups, restoreBackup, settingsFrom } from "../src/services/backup.js";

const [command, given] = process.argv.slice(2);
try {
  const settings = settingsFrom(process.env);
  if (command === "make") {
    const name = await makeBackup(settings);
    const result = await checkBackup(settings, name);
    // Old ones go only after the new one is proven.
    log("info", "backup.done", { name, ...result, removed: await removeOldBackups(settings) });
  } else if (command === "check") {
    const name = given ?? (await listBackups(settings.directory)).at(-1);
    if (!name) throw new Error("There is no backup yet");
    const result = await checkBackup(settings, name);
    log("info", "backup.checked", { name, ...result, ageHours: Math.round((Date.now() - Date.parse(result.createdAt)) / 3_600_000) });
  } else if (command === "restore") {
    const { RESTORE_DATABASE_URL: databaseUrl, RESTORE_UPLOAD_DIR: uploads } = process.env;
    if (!given || !databaseUrl || !uploads) throw new Error("Give the backup's name and set RESTORE_DATABASE_URL and RESTORE_UPLOAD_DIR");
    log("info", "backup.restored", { name: given, ...(await restoreBackup(settings, given, { databaseUrl, uploads })) });
  } else throw new Error("Use make, check or restore");
} catch (error) {
  log("error", "backup.failed", { alert: true, command, error });
  process.exitCode = 1;
}
