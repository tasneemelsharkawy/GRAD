/* Security headers, two-step sign-in, request log and health checks. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { PASSWORD, call, logged, ok, prisma, setUp, tearDown, u, until } from "./helpers.js";

const { totp, currentStep } = await import("../src/services/twoFactor.js");
const { hashUser } = await import("../src/lib/logger.js");

before(setUp);
after(tearDown);

test("every answer carries the security headers", async () => {
  for (const path of ["/", "/health", "/api/scenes", "/api/nothing-here"]) {
    const { headers } = await call("GET", path);
    assert.match(headers.get("content-security-policy")!, /default-src 'none'.*frame-ancestors 'none'/, path);
    assert.equal(headers.get("x-content-type-options"), "nosniff");
    assert.equal(headers.get("referrer-policy"), "no-referrer");
    assert.equal(headers.get("x-powered-by"), null);
    assert.equal(headers.get("strict-transport-security"), null, "not on a developer's computer");
  }
  process.env.NODE_ENV = "production";
  const { headers } = await call("GET", "/health");
  process.env.NODE_ENV = "test";
  assert.match(headers.get("strict-transport-security")!, /max-age=31536000/);
});

test("TOTP matches the published test values (RFC 6238)", () => {
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"; // "12345678901234567890", from the standard: not-a-secret
  for (const [seconds, code] of [[59, "287082"], [1111111109, "081804"], [1234567890, "005924"], [20000000000, "353130"]] as const) assert.equal(totp(secret, Math.floor(seconds / 30)), code);
});

const login = (email: string, password = PASSWORD) => call("POST", "/api/auth/login", { body: { email, password } });
/** The code of the next step: the one before may have been used by the previous check. */
const nextCode = (secret: string) => totp(secret, currentStep() + 1);

test("two-step sign-in: setting up, codes that work once, recovery codes, turning off", async () => {
  for (const as of [u.pat]) assert.equal((await call("POST", "/api/auth/2fa/setup", { as, body: { password: PASSWORD } })).status, 403, "patients don't have it");
  assert.equal((await call("POST", "/api/auth/2fa/setup", { body: { password: PASSWORD } })).status, 401);
  assert.equal((await call("POST", "/api/auth/2fa/setup", { as: u.doc, body: { password: "wrong" } })).body.code, "WRONG_PASSWORD");
  const { secret, uri } = ok(await call("POST", "/api/auth/2fa/setup", { as: u.doc, body: { password: PASSWORD } }));
  assert.match(uri, /^otpauth:\/\/totp\/MindScene/);
  assert.ok((await login("doc@example.com")).cookie, "not on until a code was entered");
  assert.equal((await call("POST", "/api/auth/2fa/enable", { as: u.doc, body: { code: "000000" } })).body.code, "WRONG_CODE");
  const { recoveryCodes } = ok(await call("POST", "/api/auth/2fa/enable", { as: u.doc, body: { code: totp(secret, currentStep()) } }));
  assert.equal(new Set(recoveryCodes).size, 10);
  const stored = await prisma.user.findUniqueOrThrow({ where: { id: u.doc.id }, include: { recoveryCodes: true } });
  assert.ok(!JSON.stringify(stored).includes(secret) && !JSON.stringify(stored).includes(recoveryCodes[0]), "nothing readable in the database");
  assert.deepEqual(ok(await call("GET", "/api/auth/me", { as: u.doc })).user.twoFactor, { enabled: true, required: false });

  const first = await login("doc@example.com");
  assert.equal(first.cookie, undefined, "the password alone opens nothing");
  assert.equal(first.body.twoFactorRequired, true);
  const ticket = first.body.ticket;
  assert.equal((await call("GET", "/api/dashboard", { bearer: ticket })).status, 401, "the ticket is not a session");
  const verify = (code: string, t = ticket) => call("POST", "/api/auth/2fa/verify", { body: { ticket: t, code } });
  assert.equal((await verify("123", "nonsense")).status, 400);
  assert.equal((await verify("123456", "nonsense")).body.code, "TICKET_EXPIRED");
  const code = nextCode(secret);
  const signedIn = await verify(code);
  ok(signedIn);
  assert.equal((await call("GET", "/api/dashboard", { as: { id: u.doc.id, cookie: signedIn.cookie! } })).status, 200);
  assert.equal((await verify(code)).body.code, "WRONG_CODE", "a code works once");
  assert.equal(ok(await verify(recoveryCodes[0].toLowerCase())).recoveryCodesLeft, 9);
  assert.equal((await verify(recoveryCodes[0])).body.code, "WRONG_CODE");

  const renewed = ok(await call("POST", "/api/auth/2fa/recovery-codes", { as: u.doc, body: { password: PASSWORD, code: recoveryCodes[1] } })).recoveryCodes;
  assert.equal(await prisma.recoveryCode.count({ where: { userId: u.doc.id } }), 10);
  ok(await call("POST", "/api/auth/2fa/disable", { as: u.doc, body: { password: PASSWORD, code: renewed[0] } }));
  assert.ok((await login("doc@example.com")).cookie);
  const actions = (await prisma.auditLog.findMany({ where: { action: { startsWith: "auth." }, entityId: u.doc.id } })).map((e) => e.action);
  for (const action of ["auth.two_factor_on", "auth.two_factor_off", "auth.second_step_failed", "auth.recovery_codes_renewed"]) assert.ok(actions.includes(action), action);
});

test("two-step sign-in: guessing stops after five wrong codes, for that account only", async () => {
  const { secret } = ok(await call("POST", "/api/auth/2fa/setup", { as: u.otherDoc, body: { password: PASSWORD } }));
  ok(await call("POST", "/api/auth/2fa/enable", { as: u.otherDoc, body: { code: totp(secret, currentStep()) } }));
  const { ticket } = (await login("otherdoc@example.com")).body;
  const statuses = [];
  for (let i = 0; i < 6; i++) statuses.push((await call("POST", "/api/auth/2fa/verify", { body: { ticket, code: "000000" } })).status);
  assert.deepEqual(statuses, [400, 400, 400, 400, 400, 429]);
  assert.equal((await call("POST", "/api/auth/2fa/verify", { body: { ticket, code: nextCode(secret) } })).status, 429, "even the right code has to wait");
});

test("where it is required, therapists and administrators can only set it up", async () => {
  process.env.REQUIRE_TWO_FACTOR = "true";
  try {
    for (const as of [u.doc, u.admin]) assert.equal((await call("GET", "/api/notifications", { as })).body.code, "TWO_FACTOR_SETUP_REQUIRED");
    assert.equal((await call("GET", "/api/notifications", { as: u.pat })).status, 200);
    assert.deepEqual(ok(await call("GET", "/api/auth/me", { as: u.admin })).user.twoFactor, { enabled: false, required: true });
    const { secret } = ok(await call("POST", "/api/auth/2fa/setup", { as: u.admin, body: { password: PASSWORD } }));
    ok(await call("POST", "/api/auth/2fa/enable", { as: u.admin, body: { code: totp(secret, currentStep()) } }));
    assert.equal((await call("GET", "/api/notifications", { as: u.admin })).status, 200);
    assert.equal((await call("POST", "/api/auth/2fa/disable", { as: u.admin, body: { password: PASSWORD, code: nextCode(secret) } })).body.code, "TWO_FACTOR_REQUIRED");
  } finally { delete process.env.REQUIRE_TWO_FACTOR; }
});

test("health checks and the request log", async () => {
  assert.equal(ok(await call("GET", "/health")).status, "ok");
  assert.deepEqual(ok(await call("GET", "/ready")), { status: "ready", database: true, messaging: true });
  const r = await call("GET", "/api/sessions/00000000-0000-4000-8000-000000000000", { as: u.pat, headers: { "X-Request-Id": "trace-me-1234" } });
  assert.equal(r.headers.get("x-request-id"), "trace-me-1234");
  await until(() => logged.some((l) => l.requestId === "trace-me-1234"), "the log line");
  const line = logged.find((l) => l.requestId === "trace-me-1234")!;
  assert.deepEqual([line.event, line.method, line.route, line.status, line.userHash], ["http.request", "GET", "/api/sessions/:id", 404, hashUser(u.pat.id)]);
  assert.equal(typeof line.durationMs, "number");
  assert.notEqual((await call("GET", "/", { headers: { "X-Request-Id": "bad id\t" } })).headers.get("x-request-id"), "bad id");
  const all = JSON.stringify(logged);
  assert.ok(!all.includes(u.pat.id) && !all.includes("@example.com") && !all.includes(PASSWORD), "no ids, addresses or passwords");
});
