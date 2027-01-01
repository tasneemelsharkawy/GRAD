/* The terms, the privacy policy and what people agreed to. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { PASSWORD, call, consent, ok, prisma, setUp, tearDown, u } from "./helpers.js";

const { LEGAL_VERSION } = await import("../src/services/consent.js");
const legal = (file: string) => readFileSync(new URL(`../../Frontend/Frontend/src/legal/${file}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
/** The fingerprint of both texts in the current version. */
const TEXTS = { version: "2026-12-28-draft", sha256: "5fd774a6c6d7a02ab441a84f9223923c9b4dd1dcf81a6455a9ae233d10084bce" };

before(setUp);
after(tearDown);

const register = (role: string, body: object) => call("POST", "/api/auth/register", { body: { email: `${role}-new@example.com`.toLowerCase(), password: PASSWORD, firstName: "Sara", lastName: "Mahmoud", role, profile: { dateOfBirth: "1990-01-01" }, ...body } });
const kinds = async (userId: string) => (await prisma.consent.findMany({ where: { userId, version: LEGAL_VERSION }, orderBy: { kind: "asc" } })).map((c) => `${c.kind} ${c.language}`);

test("a changed text needs a new version, on the website and on the server", () => {
  assert.match(legal("version.ts"), new RegExp(`LEGAL_VERSION = "${LEGAL_VERSION}"`));
  const sha256 = createHash("sha256").update(legal("privacy.json") + legal("terms.json")).digest("hex");
  assert.deepEqual({ version: LEGAL_VERSION, sha256 }, TEXTS, "A legal text changed. If its meaning changed, raise LEGAL_VERSION in both places, so that people are asked again. Then update TEXTS here.");
});

test("both languages have the same sections, paragraphs and gaps to fill", () => {
  const gaps = (text: string) => (text.match(/\[[^\]]+\]/g) ?? []).length;
  for (const file of ["privacy.json", "terms.json"]) {
    const { en, ar } = JSON.parse(legal(file));
    const shape = (t: typeof en) => t.sections.map((s: { id: string; body: (string | string[])[] }) => [s.id, s.body.map((b) => (Array.isArray(b) ? b.map(gaps) : gaps(b)))]);
    assert.deepEqual(shape(ar), shape(en), file);
    if (!LEGAL_VERSION.endsWith("-draft")) assert.equal(gaps(JSON.stringify(en.sections.flatMap((s: { body: unknown }) => s.body).flat().filter((t: string) => gaps(t)))), 0, `${file} still has gaps`);
  }
});

test("no account without consent", async () => {
  assert.equal((await register("PATIENT", {})).status, 400);
  assert.equal((await register("PATIENT", { consent: { ...consent, privacy: false } })).status, 400);
  const { healthData: _, ...withoutHealth } = consent;
  let r = await register("PATIENT", { consent: withoutHealth });
  assert.deepEqual([r.status, r.body.code], [400, "CONSENT_REQUIRED"]);
  r = await register("PATIENT", { consent: { ...consent, version: "2020-01-01" } });
  assert.deepEqual([r.status, r.body.code], [409, "CONSENT_OUTDATED"]);
  assert.equal(await prisma.user.count({ where: { email: "patient-new@example.com" } }), 0);
});

test("the version and language are stored for patients and therapists", async () => {
  ok(await register("PATIENT", { consent: { ...consent, language: "ar" } }), 201);
  ok(await register("THERAPIST", { consent }), 201);
  const id = async (email: string) => (await prisma.user.findUniqueOrThrow({ where: { email } })).id;
  assert.deepEqual(await kinds(await id("patient-new@example.com")), ["TERMS ar", "PRIVACY ar", "HEALTH_DATA ar"]);
  assert.deepEqual(await kinds(await id("therapist-new@example.com")), ["TERMS en", "PRIVACY en"]);
  assert.equal(await prisma.auditLog.count({ where: { action: "consent.given" } }), 2);
});

test("people who haven't agreed to the current texts are asked, once", async () => {
  const needed = async (who: typeof u.pat) => ok(await call("GET", "/api/auth/me", { as: who })).user.consentNeeded;
  assert.deepEqual([await needed(u.pat), await needed(u.doc), await needed(u.admin)], [false, false, false]);
  await prisma.consent.updateMany({ where: { userId: u.pat.id }, data: { version: "2020-01-01" } });
  assert.equal(await needed(u.pat), true);
  const { healthData: _, ...withoutHealth } = consent;
  assert.equal((await call("POST", "/api/auth/consent", { as: u.pat, body: withoutHealth })).status, 400);
  assert.equal((await call("POST", "/api/auth/consent", { body: consent })).status, 401);
  assert.deepEqual(ok(await call("POST", "/api/auth/consent", { as: u.pat, body: consent })), { consentNeeded: false });
  const first = await prisma.consent.findFirstOrThrow({ where: { userId: u.pat.id, version: LEGAL_VERSION } });
  ok(await call("POST", "/api/auth/consent", { as: u.pat, body: consent }));
  assert.deepEqual(await prisma.consent.findUniqueOrThrow({ where: { id: first.id } }), first, "the first date stays");
  assert.equal(await prisma.consent.count({ where: { userId: u.pat.id } }), 6, "the older consent is kept");
});
