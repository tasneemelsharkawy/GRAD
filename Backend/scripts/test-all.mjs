/*
 * npm run test:all: everything a change has to pass. Used by developers and by CI.
 * TEST_DATABASE_URL must point to an EMPTY database whose name contains "test": the tests wipe it.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const backend = fileURLToPath(new URL("..", import.meta.url));
const frontend = fileURLToPath(new URL("../../Frontend/Frontend", import.meta.url));
const url = process.env.TEST_DATABASE_URL;
if (!url || !/test/i.test(new URL(url).pathname)) { console.error('Set TEST_DATABASE_URL to an empty database with "test" in its name.'); process.exit(1); }
const env = { ...process.env, DATABASE_URL: url };

const steps = [
  ["No passwords or keys in Git", backend, "npm run -s check:secrets"],
  ["Tables of the test database", backend, "npx prisma migrate deploy"],
  ["Types: API", backend, "npm run -s typecheck"],
  ["Every route is in the API spec", backend, "npm run -s check:api"],
  ["Versions and clinical rules match the documents", backend, "npm run -s check:docs"],
  ["Arabic translations", frontend, "npm run -s check:i18n"],
  ["Types and build: website", frontend, "npm run -s build"],
  ["Unit, API and contract tests", backend, "npm run -s test"],
  ["Website in a real browser", backend, "npm run -s test:e2e"],
];
const failed = [];
for (const [name, cwd, command] of steps) {
  console.log(`\n=== ${name}`);
  if (spawnSync(command, { cwd, env, shell: true, stdio: "inherit" }).status !== 0) failed.push(name); // go on, to show everything at once
}
console.log(failed.length ? `\nFAILED: ${failed.join("; ")}` : "\nEverything passed. Not covered here: the Unity EditMode tests and the test on a headset (docs/TESTING.md).");
// On GitHub this puts the failed steps on the page of the run, where they can be read without the log.
if (process.env.GITHUB_ACTIONS) for (const name of failed) console.log(`::error title=Failed::${name}`);
process.exit(failed.length ? 1 : 0);
