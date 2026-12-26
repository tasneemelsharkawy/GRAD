/*
 * The structure in docs/ARCHITECTURE.md, checked. When a test here fails, move the code to where the page says it belongs.
 * Change a rule only together with the page. No database is needed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";

const root = new URL("../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(encodeURI(path), root), "utf8");
const files = (dir: string, ending: RegExp) => {
  assert.ok(existsSync(new URL(encodeURI(dir), root)), `${dir} doesn't exist any more: update this test`);
  const found = readdirSync(new URL(encodeURI(`${dir}/`), root), { recursive: true, encoding: "utf8" }).map((f) => `${dir}/${f.replaceAll("\\", "/")}`)
    .filter((f) => ending.test(f) && !f.includes("/generated/"));
  assert.ok(found.length, `${dir} holds no ${ending}`);
  return found;
};
/** The files a file imports, as paths from the root of the repository, and packages by their name. */
const imports = (file: string) => [...read(file).matchAll(/^(?:import|export)\b[^;"'`]*\bfrom\s*["']([^"']+)["']|^import\s*["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']/gm)].map((m) => m[1] ?? m[2] ?? m[3]).map((to) =>
  to!.startsWith(".") ? decodeURI(new URL(to!, new URL(encodeURI(file), root)).href.slice(root.href.length)) : to!);
const AI = "Backend/src/services/assistant/";
const server = files("Backend/src", /\.ts$/);

test("the rest of the server reaches the AI only through assistant/index.ts", () => {
  const wrong = server.filter((f) => !f.startsWith(AI)).flatMap((f) => imports(f).filter((to) => to.startsWith(AI) && to !== `${AI}index.js`).map((to) => `${f} imports ${to}`));
  assert.deepEqual(wrong, []);
});

test("the AI can't reach the database, the routes or the headset", () => {
  const allowed = new Set(["zod", "Backend/src/scenes/catalog.js", "Backend/src/lib/logger.js", "Backend/src/services/flags.js", "Backend/src/services/exposure.js"]);
  const wrong = server.filter((f) => f.startsWith(AI)).flatMap((f) => imports(f).filter((to) => !to.startsWith(AI) && !allowed.has(to)).map((to) => `${f} imports ${to}`));
  assert.deepEqual(wrong, []);
});

test("only the assistant's folder talks to a model: not other services, the website or the headset", () => {
  const model = /11434|\/api\/(chat|generate)\b|api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis|huggingface\.co|openrouter\.ai|["'](openai|ollama|@anthropic-ai\/sdk|@google\/genai|langchain)["']/i;
  const elsewhere = [...server.filter((f) => !f.startsWith(AI)), ...files("Frontend/Frontend/src", /\.tsx?$/), "Frontend/Frontend/package.json", ...files("VR Scenes/Assets/Scripts", /\.cs$/)];
  assert.deepEqual(elsewhere.filter((f) => model.test(read(f))), []);
});

test("services, scenes and lib don't depend on routes", () => {
  const wrong = server.filter((f) => /^Backend\/src\/(services|scenes|lib)\//.test(f)).flatMap((f) => imports(f).filter((to) => /^Backend\/src\/(routes|controllers)\//.test(to)).map((to) => `${f} imports ${to}`));
  assert.deepEqual(wrong, []);
});

test("tests and scripts for trying things out are not in src", () => {
  // test-db.ts is older than this rule.
  assert.deepEqual(server.filter((f) => /(^|[-.])(test|try|spec)([-.]|$)/.test(f.split("/").at(-1)!) && f !== "Backend/src/test-db.ts"), []);
});

test("every test file is run by npm test or npm run test:e2e", () => {
  const { scripts } = JSON.parse(read("Backend/package.json")) as { scripts: Record<string, string> };
  const run = `${scripts.test} ${scripts["test:e2e"]}`.split(" ");
  assert.deepEqual(files("Backend/tests", /\.test\.ts$/).map((f) => f.slice("Backend/".length)).filter((f) => !run.includes(f)), []);
});
