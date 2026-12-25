/*
 * docs/openapi.json and docs/API.md from the code.
 *   npm run api:write   writes both
 *   npm run check:api   fails when a route is missing from the description or the files are out of date
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// The app reads its settings when it loads; nothing connects here.
process.env.JWT_SECRET ||= "only-for-reading-the-routes";
process.env.DATABASE_URL ||= "postgresql://nobody@localhost/none";
const { apiPage, appRoutes, keyOf, openApi } = await import("../src/api/openapi.js");
const { ENDPOINTS } = await import("../src/api/endpoints.js");

const routes = appRoutes().map(keyOf);
const missing = routes.filter((r) => !ENDPOINTS[r]);
const gone = Object.keys(ENDPOINTS).filter((r) => !routes.includes(r));
if (missing.length || gone.length) {
  for (const r of missing) console.error(`Missing in src/api/endpoints.ts: ${r}`);
  for (const r of gone) console.error(`In src/api/endpoints.ts, but the app has no such route: ${r}`);
  process.exit(1);
}
const file = (name: string) => fileURLToPath(new URL(`../../docs/${name}`, import.meta.url));
const files = { [file("openapi.json")]: JSON.stringify(openApi(), null, 1) + "\n", [file("API.md")]: apiPage() };
if (process.argv.includes("--write")) for (const [path, content] of Object.entries(files)) writeFileSync(path, content);
const read = (path: string) => { try { return readFileSync(path, "utf8").replace(/\r\n/g, "\n"); } catch { return ""; } };
const stale = Object.entries(files).filter(([path, content]) => read(path) !== content).map(([path]) => path);
if (stale.length) { console.error(`Out of date, run "npm run api:write":\n${stale.join("\n")}`); process.exit(1); }
console.log(`${routes.length} routes, all described.`);
process.exit(0);
