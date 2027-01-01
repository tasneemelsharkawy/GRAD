/* The secret check: finds what must not be in Git, and leaves ordinary code alone. The samples are made up and put together here, so the check doesn't find them in this file. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
// @ts-expect-error A plain script without types.
const { findSecrets } = await import("../scripts/check-secrets.mjs") as { findSecrets: (name: string, text: string) => { line: number; what: string }[] };

const random = "q7Zp2Lx9Vb4Nd8Tk3Rw6Hs1Yc5Mf0Gj2Aa7E";
const found = (text: string, name = "src/a.ts") => findSecrets(name, `first line\n${text}`).map((f) => `${f.line} ${f.what}`);

test("secrets are found, with their line and without their value", () => {
  for (const [text, what] of [
    ["-----BEGIN " + "RSA PRIVATE KEY-----", "a private key"], ["-----BEGIN " + "PRIVATE KEY-----", "a private key"],
    ["x = 'ghp_" + random + "'", "a GitHub token"], ["AKIA" + "Q7ZP2LX9VB4ND8TK", "an AWS key"], ["AIza" + random.slice(0, 35), "a Google key"],
    ["sk-ant-" + random, "an AI provider key"], ["sk-proj-" + random, "an AI provider key"],
    ["eyJ" + "hbGciOiJIUzI1NiJ9.eyJ" + "zdWIiOiIxMjM0NTY3ODkwIn0." + random, "a signed token (JWT)"],
    ["url = 'postgresql://" + "admin:Hx7!kd@db.clinic.org/mindscene'", "an address with a password"],
    ["JWT_SECRET=" + random, "a password or key"], ["DOCUMENT_KEY: \"" + randomBytes(32).toString("hex") + "\"", "a password or key"], ["const apiKey = '" + random + "';", "a password or key"],
  ] as const) assert.deepEqual(found(text), [`2 ${what}`], what);
  for (const name of [".env", "Backend/.env", "a/.env.production", "certs/server.pem", "id_rsa", "VR Scenes/user.keystore"]) assert.equal(findSecrets(name, "").length, 1, name);
});

test("no file with secrets is in Git", () => {
  const tracked = execFileSync("git", ["ls-files"], { cwd: new URL("../..", import.meta.url), maxBuffer: 2 ** 28 }).toString().split("\n");
  assert.deepEqual(tracked.filter((f) => /(^|\/)\.env(\.|$)/.test(f) && !f.endsWith(".env.example")), []);
});

test("ordinary code and examples are left alone", () => {
  for (const text of ["postgresql://user:pass@localhost:5432/mindscene_test", "postgresql://postgres:postgres@localhost/x", "JWT_SECRET=", "const token = await signSessionToken(user.id);", "password: z.string().min(8).max(128)",
    "passwordHash: await bcrypt.hash(input.password, 12),", "JWT_SECRET=test-secret", "https://example.com/a:b", "resetTokenExpiresAt: new Date(Date.now() + 3600000)", "X_KEY=" + random + " # not-a-secret"]) assert.deepEqual(found(text), [], text);
  for (const name of [".env.example", "src/environment.ts", "docs/keys.md"]) assert.equal(findSecrets(name, "").length, 0, name);
});
