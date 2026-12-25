/* npm run check:docs: the tables in docs/VERSIONS.md and docs/CLINICAL_RULES_APPROVAL.md must say what the code says. */
import { readFileSync } from "node:fs";
import { DEFAULT_RULE, RULES_VERSION } from "../src/services/gate.js";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const rows = (page: string) => page.split("\n").filter((l) => l.startsWith("|")).map((l) => l.slice(1, -1).split("|").map((c) => c.trim()));
const problems: string[] = [];

let checked = 0;
for (const [, name, version, files] of rows(read("docs/VERSIONS.md"))) {
  for (const [, file] of files?.matchAll(/`([^`]+)`/g) ?? []) {
    const text = read(file!);
    const real = file!.endsWith(".txt") ? text.match(/m_EditorVersion: (\S+)/)?.[1] : file!.includes("package-lock") ? JSON.parse(text).packages[`node_modules/${name}`]?.version : JSON.parse(text).dependencies[name!]?.version;
    checked++;
    if (real !== version) problems.push(`docs/VERSIONS.md says ${name} ${version}, but ${file} has ${real ?? "none"}`);
  }
}
const approval = read("docs/CLINICAL_RULES_APPROVAL.md").split("## Earlier versions")[0]!;
if (!approval.includes(`## Rules version \`${RULES_VERSION}\``)) problems.push(`docs/CLINICAL_RULES_APPROVAL.md is not about rules version ${RULES_VERSION}`);
const values = new Map(rows(approval).map((r) => [r[0]!.replace(/`/g, ""), r[2]]));
for (const [key, value] of Object.entries(DEFAULT_RULE)) if (value !== null && values.get(key) !== String(value)) problems.push(`docs/CLINICAL_RULES_APPROVAL.md says ${key} = ${values.get(key) ?? "nothing"}, but gate.ts has ${value}`);

if (!checked) problems.push("docs/VERSIONS.md has no versions");
for (const p of problems) console.error(p);
if (!problems.length) console.log(`${checked} versions and rules ${RULES_VERSION} match the documents.`);
process.exit(problems.length ? 1 : 0);
