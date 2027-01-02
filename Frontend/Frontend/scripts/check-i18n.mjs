/*
 * Lists text that is shown to people but has no Arabic translation in src/locales/ar.json.
 * It collects: tr("…") in the pages, text in module-level constants (UPPER_CASE, translated where it is shown),
 * and the scene catalogue and messages of the backend when that folder is present.
 * Run: npm run check:i18n        List every key: node scripts/check-i18n.mjs --keys
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const backend = path.join(root, "..", "..", "Backend");
const files = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.name === "generated" ? [] : e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)])) : []);
// Windows line endings hid everything that is searched for by the end of its line, so the result depended on the computer.
const read = (file) => fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
const STRING = /"((?:[^"\\\n]|\\.)*)"/g;
const keys = new Map(); // text → where it was found first
const add = (raw, file) => {
  const text = JSON.parse(`"${raw}"`);
  if (/[A-Za-z]/.test(text.replace(/\{\w+\}/g, "")) && !keys.has(text)) keys.set(text, path.basename(file));
};
/** Constants hold ids, paths and class names too. Only text people read is wanted. */
const svgPath = /^[Mm]\s*-?(?:\d+\.?\d*|\.\d+)[ ,]+-?(?:\d+\.?\d*|\.\d+)(?=[A-Za-z ,]|$)/;
const readable = (s) => !svgPath.test(s) && !/^(\/|https?:|#|\.|th-|mw-|cl-|is-|\+?\d)/.test(s) && !/^[A-Z]+(_[A-Z]+)*$/.test(s) && (/\s/.test(s) || /^[A-Z]/.test(s));

for (const file of files(path.join(root, "src")).filter((f) => /\.tsx?$/.test(f) && !/[\\/](three|locales)[\\/]/.test(f))) {
  const source = read(file).replace(/^\s*(\/\/|\*|\/\*).*$/gm, "");
  for (const call of source.matchAll(/\btr\(\s*/g)) {
    // Every string of the first argument, so tr(a ? "x" : "y") counts as well.
    let depth = 0, i = call.index + call[0].length, arg = "";
    for (; i < source.length; i++) {
      const c = source[i];
      if (c === '"') { const end = source.slice(i + 1).search(/(?<!\\)"/) + i + 1; arg += source.slice(i, end + 1); i = end; continue; }
      if ("([{".includes(c)) depth++;
      if (")]}".includes(c) && depth-- === 0) break;
      if (c === "," && depth === 0) break;
      arg += c;
    }
    if (!/[=!]==?|\bincludes\(/.test(arg)) for (const m of arg.matchAll(STRING)) add(m[1], file);
    else for (const m of arg.replace(/[=!]==?\s*"[^"]*"/g, "").matchAll(STRING)) add(m[1], file);
  }
  for (const constant of source.matchAll(/^(?:export )?const [A-Z][A-Z_]+\b[^=]*= ([\s\S]*?);\n/gm)) for (const m of constant[1].matchAll(STRING)) if (readable(m[1])) add(m[1], file);
}
// Words that only exist at run time: values inside server messages and states reported by the headset.
for (const word of ["professional title", "specialization", "license number", "a license document", "cancel", "complete", "connect a headset to", "edit", "give feedback on", "start", "scheduled", "in progress", "completed", "cancelled",
  "LOADING", "READY", "RUNNING", "PAUSED", "STOPPED", "none", "mild", "strong", "Id document", "License", "Degree certificate", "Other", "Phobias", "Anxiety", "1 means one level at a time"]) add(word, "run time");

const catalog = path.join(backend, "src", "scenes", "catalog.ts"), objects = path.join(backend, "src", "scenes", "objects.ts"), adaptive = path.join(backend, "src", "services", "adaptive.ts");
for (const file of files(path.join(backend, "src")).filter((f) => fs.existsSync(f) && f.endsWith(".ts"))) {
  const source = read(file);
  if (file === catalog || file === objects) for (const m of source.matchAll(/\b(?:label|description|name|category|summary|therapeuticPurpose|unit):\s*"((?:[^"\\\n]|\\.)*)"/g)) add(m[1], file);
  if (file === adaptive || path.basename(file) === "sceneSuggestions.ts") for (const m of source.matchAll(STRING)) if (/^[A-Z].* .* /.test(m[1])) add(m[1], file);
  for (const m of source.matchAll(/\btext: "((?:[^"\\\n]|\\.)*)"/g)) add(m[1], file);
  for (const m of source.matchAll(/(?:HttpError\(\d+|\b(?:forbidden|conflict)\(|message:)(?:, )?\s*"((?:[^"\\\n]|\\.)*)"/g)) add(m[1], file);
  for (const m of source.matchAll(/notFound\("([^"]+)"\)/g)) add(m[1], file);
}

const dictionary = JSON.parse(fs.readFileSync(path.join(root, "src", "locales", "ar.json"), "utf8"));
if (process.argv.includes("--keys")) { console.log(JSON.stringify([...keys].map(([k, f]) => [f, k]))); process.exit(); }
const holes = (s) => (s.match(/\{\w+\}/g) ?? []).sort().join();
const missing = [...keys].filter(([k]) => !dictionary[k]);
const broken = Object.entries(dictionary).filter(([k, v]) => holes(k) !== holes(v));
for (const [key, file] of missing) console.log(`missing (${file}): ${key}`);
for (const [key] of broken) console.log(`placeholders differ: ${key}`);
console.log(`${keys.size} texts, ${missing.length} without an Arabic translation, ${broken.length} with wrong placeholders.`);
process.exit(missing.length || broken.length ? 1 : 0);
