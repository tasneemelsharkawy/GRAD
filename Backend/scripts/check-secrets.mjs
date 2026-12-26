/*
 * npm run check:secrets: looks for passwords, keys and tokens in everything Git keeps (what is committed or staged, not
 * your private files). A secret that reaches GitHub is known to others from then on, also after it is deleted.
 * It prints where the secret is, never the secret. It looks at the current files, not at older commits.
 *
 * A false alarm: write "not-a-secret" in a comment on the same line, so that the reviewer sees it.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** Files that are already known, in exactly this version (its Git hash). Any change to one of them is reported again. */
const KNOWN = {
  "Backend/.env": { blob: "096f3383666ac41661a82ebd38ba980087c7d41d", note: "still holds the database password and JWT_SECRET: change both and take it out of Git" },
};

const SECRET_FILE = /(^|\/)(\.env(\.(?!example$|sample$|template$)[\w.-]+)?|id_(rsa|dsa|ecdsa|ed25519)|[^/]+\.(pem|p12|pfx|jks|keystore|ppk))$/i;
const RULES = [
  ["a private key", /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY(?: BLOCK)?-----/],
  ["a GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_\w{60,})/],
  ["an AWS key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["a Google key", /\bAIza[\w-]{35}/],
  ["a Slack token", /\bxox[abeprs]-[\w-]{20,}/],
  ["an AI provider key", /\bsk-(?:ant-|proj-|svcacct-)?[\w-]{32,}/],
  ["a Stripe key", /\b[rs]k_live_\w{20,}/],
  ["a SendGrid key", /\bSG\.[\w-]{20,}\.[\w-]{30,}/],
  ["an npm token", /\bnpm_[A-Za-z0-9]{36}\b/],
  ["a signed token (JWT)", /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{20,}/],
];
const ADDRESS = /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@"'`]*:([^\s@/"'`]+)@/gi;
const NAMED = /(?:secret|passw(?:or)?d|token|credential|(?:api|private|access|auth|signing|encryption|hash|backup|document)[_-]?key|factor_key)\w*["'`]?\s*[:=]\s*["'`]?([\w+/=.-]{16,})/gi;
const EXAMPLE = /^(?:pass|password|postgres|secret|changeme|x+|\*+|<.*|\$\{.*|\$\w+|\.\.\.|…)$/i;

/** Random text has many different characters; names, words and repeated text have few. */
function looksRandom(value) {
  const count = {};
  for (const c of value) count[c] = (count[c] ?? 0) + 1;
  const bits = Object.values(count).reduce((sum, n) => sum - (n / value.length) * Math.log2(n / value.length), 0);
  return bits >= 3.3 && /\d/.test(value) && /[a-z]/i.test(value) && !/^[\w]+(\.\w+)+$/.test(value.replace(/\(.*$/, ""));
}

/** What is wrong with one file: [{ line, what }]. */
export function findSecrets(name, text) {
  const found = SECRET_FILE.test(name) ? [{ line: 1, what: "a file that holds secrets" }] : [];
  text.split("\n").forEach((content, i) => {
    if (content.includes("not-a-secret")) return;
    const report = (what) => found.push({ line: i + 1, what });
    const rule = RULES.find(([, pattern]) => pattern.test(content));
    if (rule) report(rule[0]);
    else if ([...content.matchAll(ADDRESS)].some((m) => !EXAMPLE.test(m[1]))) report("an address with a password");
    else if ([...content.matchAll(NAMED)].some((m) => looksRandom(m[1]))) report("a password or key");
  });
  return found;
}

function git(args, input) {
  const r = spawnSync("git", args, { cwd: fileURLToPath(new URL("../..", import.meta.url)), input, maxBuffer: 2 ** 30 });
  if (r.status !== 0) throw new Error(`git ${args[0]} failed: ${r.error?.message ?? r.stderr}`);
  return r.stdout;
}

function main() {
  const files = git(["ls-files", "-s", "-z"]).toString().split("\0").filter(Boolean).map((l) => { const [, mode, blob, name] = /^(\d+) (\w+) \d\t([^]*)$/.exec(l); return { mode, blob, name }; }).filter((f) => f.mode !== "160000");
  const sizes = git(["cat-file", "--batch-check=%(objectsize)"], files.map((f) => f.blob).join("\n")).toString().trim().split("\n").map(Number);
  // Bigger files are models, pictures and scenes. Their names are still checked.
  const small = files.filter((_, i) => sizes[i] <= 1_000_000);
  const texts = new Map();
  const all = git(["cat-file", "--batch"], small.map((f) => f.blob).join("\n"));
  for (let at = 0, i = 0; i < small.length; i++) {
    const end = all.indexOf(10, at), size = Number(all.subarray(at, end).toString().split(" ")[2]);
    const bytes = all.subarray(end + 1, end + 1 + size);
    if (!bytes.includes(0)) texts.set(small[i].name, bytes.toString());
    at = end + 1 + size + 1;
  }
  let problems = 0;
  for (const { name, blob } of files) {
    const known = KNOWN[name];
    if (known?.blob === blob) { console.log(`Known, not fixed yet: ${name} ${known.note}.`); if (process.env.GITHUB_ACTIONS) console.log(`::warning file=${name}::${name} ${known.note}`); continue; }
    for (const { line, what } of findSecrets(name, texts.get(name) ?? "")) {
      problems++;
      console.error(`${name}:${line}: ${what}`);
      if (process.env.GITHUB_ACTIONS) console.log(`::error file=${name},line=${line}::This looks like ${what}`);
    }
  }
  if (problems) { console.error(`\n${problems} found. Take it out of Git and, if it was ever pushed, change it where it is used: deleting it isn't enough.`); process.exit(1); }
  console.log(`No new secrets in ${files.length} files (${texts.size} read, the others are binary or over 1 MB).`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main();
