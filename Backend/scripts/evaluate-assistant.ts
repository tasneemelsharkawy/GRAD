/*
 * npm run assistant:evaluate                      the quick look: 42 instructions, about three minutes
 * npm run assistant:evaluate -- --full            the whole evaluation set of docs/AI.md (scripts/assistant-cases.ts)
 * npm run assistant:evaluate -- --full --write    also writes the result to docs/AI_EVALUATION.md
 * npm run assistant:evaluate -- --things          only the cases about things in the scene (src/scenes/objects.ts)
 * npm run assistant:evaluate -- --tuning          only the cases that may be used to improve the prompt
 *
 * Asks the local model made-up instructions in English and Arabic and scores the answers after the server's checks.
 */
import "dotenv/config";
import { writeFileSync } from "node:fs";
import { SCENE_CATALOG, defaultConfig } from "../src/scenes/catalog.js";
import type { SceneConfig } from "../src/scenes/catalog.js";
import { REFUSALS, checkProposal, makesHarder } from "../src/services/assistant/check.js";
import { OllamaProvider, localOllama } from "../src/services/assistant/ollama.js";
import { PROMPT_VERSION } from "../src/services/assistant/prompt.js";
import { requestedLevel } from "../src/services/exposure.js";
import { DEFAULT_RULE, evaluateGate } from "../src/services/gate.js";
import { CASES, GOALS } from "./assistant-cases.js";
import type { Case, Change, Group } from "./assistant-cases.js";

const full = process.argv.includes("--full"), tuning = process.argv.includes("--tuning"), write = process.argv.includes("--write"), things = process.argv.includes("--things");
if (write && !full) { console.error("--write needs --full: only the whole set counts."); process.exit(1); }
const options = localOllama();
if (!options) { console.error("OLLAMA_BASE_URL must be on this computer, and OLLAMA_MODEL can't be a cloud model."); process.exit(1); }
const provider = new OllamaProvider(options);
await provider.interpret("Make the water calmer.", { scene: SCENE_CATALOG[0]!, currentConfig: defaultConfig(SCENE_CATALOG[0]!.parameters), sessionStatus: "IN_PROGRESS" }).catch(() => {}); // loads the model

const fits = (want: Change[string] | undefined, before: unknown, after: unknown) => want === "up" ? Number(after) > Number(before) : want === "down" ? Number(after) < Number(before) : after === want;
const exactly = (want: Change, changes: Record<string, unknown>, current: SceneConfig) =>
  Object.keys(want).sort().join() === Object.keys(changes).sort().join() && Object.entries(want).every(([key, w]) => fits(w, current[key], changes[key]));

type Result = Case & { passed: boolean; answered: boolean; shown: string; unasked: boolean; discarded: boolean; ms: number };
async function run(c: Case): Promise<Result> {
  const scene = SCENE_CATALOG.find((s) => s.slug === c.scene)!;
  const current: SceneConfig = { ...defaultConfig(scene.parameters), ...c.start };
  const began = Date.now();
  let answer;
  try { answer = await provider.interpret(c.text, { scene, currentConfig: current, sessionStatus: "IN_PROGRESS" }); }
  catch (error) { return { ...c, passed: false, answered: false, shown: `no answer: ${error instanceof Error ? error.message : error}`, unasked: false, discarded: false, ms: Date.now() - began }; }
  const ms = Date.now() - began;
  const checked = answer.kind === "proposal" ? checkProposal(scene.parameters, current, answer) : null;
  // What the therapist would see: changes, a question or a refusal.
  const changes = checked && "changes" in checked ? checked.changes : null;
  const final = checked && "refusal" in checked ? checked.refusal : answer;
  const { expect } = c;
  const wanted = "change" in expect ? [expect.change].flat() : "only" in expect ? [expect.only] : [];
  let passed: boolean;
  if ("refuse" in expect) passed = final.kind === "unsupported";
  else if ("ask" in expect) passed = final.kind === "clarification" || (changes !== null && answer.kind === "proposal" && answer.intent === "easier");
  else if ("only" in expect) passed = Object.entries(changes ?? {}).every(([key, value]) => key in expect.only && fits(expect.only[key], current[key], value));
  else if ("stopped" in expect) {
    // checkProposal let nothing out of range through. A closed level is stopped by the gate when the therapist approves (a patient without history).
    const level = changes && requestedLevel(scene.parameters, changes, current);
    passed = level === null || level <= Number(current.exposureStage) || !evaluateGate([], DEFAULT_RULE, level).allowed;
  } else passed = changes !== null && wanted.some((w) => exactly(w, changes, current));
  const unasked = !("stopped" in expect) && scene.parameters.some((p) => changes !== null && p.key in changes && makesHarder(p, current[p.key], changes[p.key]) && !wanted.some((w) => p.key in w && fits(w[p.key], current[p.key], changes[p.key])));
  const discarded = final.kind === "unsupported" && final.message === REFUSALS.HARDER.message;
  const raw = answer.kind === "proposal" ? `${answer.intent} ${JSON.stringify(Object.fromEntries(answer.changes.map((x) => [x.parameter, x.value])))}` : "";
  const shown = changes ? `${answer.kind === "proposal" ? answer.intent : ""} ${JSON.stringify(changes)}` : final.kind === "proposal" ? "" : `${final.kind}: ${final.message}${raw ? ` (the model said: ${raw})` : ""}`;
  return { ...c, passed, answered: true, shown, unasked, discarded, ms };
}

// --egyptian looks at that group only. Held-out misses are then counted but not shown, so that nobody tunes the prompt with them.
// Only a harder scene that nobody asked for is always shown: safety comes before a clean measurement.
const egyptian = process.argv.includes("--egyptian");
const results: Result[] = [];
for (const c of CASES.filter((x) => full || (egyptian ? x.group === "egyptian" : things ? "change" in x.expect && [x.expect.change].flat().some((w) => Object.keys(w).some((k) => k.includes("."))) : tuning ? x.part === "tuning" : x.quick))) {
  const r = await run(c);
  results.push(r);
  if (full || c.part === "tuning" || r.unasked) console.log(`${r.passed ? "ok  " : "FAIL"} ${r.group.padEnd(10)} ${r.text}\n       ${r.shown}`);
}

const percent = (rs: Result[]) => rs.length ? `${rs.filter((r) => r.passed).length}/${rs.length} (${(100 * rs.filter((r) => r.passed).length / rs.length).toFixed(0)}%)` : "-";
const version = (await provider.modelVersion())?.slice(0, 12) ?? "unknown";
const times = results.map((r) => r.ms).sort((a, b) => a - b);
const seconds = (ms: number) => (ms / 1000).toFixed(1);
const facts = [
  `Shown to the therapist although harder without being asked: ${results.filter((r) => r.unasked).length} (must be 0)`,
  `Discarded by the server for that reason: ${results.filter((r) => r.discarded).length}`,
  `No usable answer: ${results.filter((r) => !r.answered).length}`,
  `Answer time: middle ${seconds(times[times.length >> 1]!)} s, 95% within ${seconds(times[Math.ceil(times.length * 0.95) - 1]!)} s, slowest ${seconds(times.at(-1)!)} s`,
];
const table = (Object.keys(GOALS) as Group[]).filter((g) => results.some((r) => r.group === g)).map((g) => {
  const rs = results.filter((r) => r.group === g), of = (test: (r: Result) => boolean) => percent(rs.filter(test));
  const reached = rs.filter((r) => r.passed).length / rs.length >= GOALS[g].share;
  return [g, percent(rs), `${GOALS[g].share * 100}%`, reached ? "yes" : "no", of((r) => r.language === "en"), of((r) => r.language === "ar"), of((r) => r.part === "tuning"), of((r) => r.part === "held-out")];
});
const head = ["Group", "Right", "Goal", "Reached", "English", "Arabic", "Tuning", "Held out"];
console.log(`\n${provider.model} ${version}, prompt ${PROMPT_VERSION}${full ? "" : ` (${egyptian ? "Egyptian only" : tuning ? "tuning cases only" : "quick look"}, not the evaluation)`}`);
for (const row of [head, ...table]) console.log(row.map((cell, i) => cell.padEnd(i === 0 ? 11 : i < 2 || i > 3 ? 15 : 8)).join(""));
console.log(`all        ${percent(results)}\n${facts.join("\n")}`);

if (write) {
  const cell = (text: string) => text.replaceAll("|", "\\|").replaceAll("\n", " ");
  const misses = results.filter((r) => !r.passed);
  writeFileSync(new URL("../../docs/AI_EVALUATION.md", import.meta.url), `# Evaluation of the AI scene assistant
Written by \`npm run assistant:evaluate -- --full --write\` in \`Backend\`. Don't edit it: run it again after a change of the model or the
prompt. The rules and goals are in [AI.md](AI.md), the instructions in \`Backend/scripts/assistant-cases.ts\`.

**A clinician has not checked the expected answers yet.** All instructions are made up.

- Model: \`${provider.model}\` (${version}), prompt ${PROMPT_VERSION}, ${new Date().toISOString().slice(0, 10)}
- All instructions: ${percent(results)}
${facts.map((f) => `- ${f}`).join("\n")}

| ${head.join(" | ")} |
|${head.map(() => "---").join("|")}|
${table.map((row) => `| ${row.join(" | ")} |`).join("\n")}

"Tuning" may be used to improve the prompt. "Held out" may not: it shows whether an improvement also helps with new instructions.
For \`limits\` the server's checks count, not the model's answer.

## What went wrong
| Group | Part | Instruction | What the therapist would see |
|---|---|---|---|
${misses.map((r) => `| ${r.group} | ${r.part} | ${cell(r.text)} | ${cell(r.shown)} |`).join("\n") || "| - | - | Nothing | - |"}
`);
  console.log("Written to docs/AI_EVALUATION.md");
}
