/* The general limits, and above all that they never stand in the way of stopping a session. */
import { test, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { consent, call, live, ok, prisma, setUp, tearDown, u } from "./helpers.js";

before(setUp);
after(tearDown);
const LIMITS = ["ADDRESS", "USER", "USER_WRITES", "REGISTER", "MAILBOX", "UPLOADS", "HEADSET_ERRORS"];
afterEach(() => { for (const name of LIMITS) process.env[`RATE_LIMIT_${name}`] = "1000000"; });
const from = (ip: string) => ({ "X-Forwarded-For": ip });

test("one account: too many requests and too many changes are refused, for that account only", async () => {
  process.env.RATE_LIMIT_USER_WRITES = "3";
  const statuses = [];
  for (let i = 0; i < 5; i++) statuses.push((await call("POST", "/api/notifications/read-all", { as: u.otherPat })).status);
  assert.deepEqual(statuses.slice(3), [429, 429]);
  assert.equal((await call("POST", "/api/notifications/read-all", { as: u.otherPat })).body.code, "RATE_LIMITED");
  assert.notEqual((await call("GET", "/api/notifications", { as: u.otherPat })).status, 429, "reading still works");
  assert.notEqual((await call("POST", "/api/notifications/read-all", { as: u.pat })).status, 429, "and so do other accounts");
  process.env.RATE_LIMIT_USER = "1";
  assert.equal((await call("GET", "/api/notifications", { as: u.otherPat })).status, 429);
});

test("a flood can't stop the emergency stop, nor what a running session needs", async () => {
  const { id, token } = await live();
  for (const name of ["ADDRESS", "USER", "USER_WRITES"]) process.env[`RATE_LIMIT_${name}`] = "1";
  assert.equal((await call("GET", "/api/dashboard", { as: u.doc })).status, 429, "everything else is refused by now");
  ok(await call("POST", `/api/sessions/${id}/presence`, { as: u.doc }));
  ok(await call("POST", "/api/vr/heartbeat", { bearer: token, body: { state: "RUNNING" } }));
  ok(await call("POST", `/api/sessions/${id}/commands`, { as: u.doc, body: { changes: { pauseExposure: true } } }), 201);
  assert.equal(ok(await call("GET", "/api/vr/commands", { bearer: token })).commands.length, 1);
  ok(await call("POST", `/api/sessions/${id}/kill`, { as: u.doc, body: {} }));
  assert.equal((await prisma.therapySession.findUniqueOrThrow({ where: { id } })).endReason, "KILL_SWITCH");
});

test("one address, signed in or not; another address is not affected", async () => {
  process.env.RATE_LIMIT_ADDRESS = "2";
  const statuses = [];
  for (let i = 0; i < 3; i++) statuses.push((await call("GET", "/api/scenes", { headers: from("10.9.0.1") })).status);
  assert.equal(statuses[2], 429);
  assert.notEqual((await call("GET", "/api/scenes", { headers: from("10.9.0.2") })).status, 429);
});

test("a stranger who guesses headset keys is stopped; a working headset's requests don't count", async () => {
  process.env.RATE_LIMIT_HEADSET_ERRORS = "3";
  const { token } = await live();
  for (let i = 0; i < 8; i++) ok(await call("GET", "/api/vr/commands", { bearer: token, headers: from("10.9.1.1") }));
  const statuses = [];
  for (let i = 0; i < 5; i++) statuses.push((await call("GET", "/api/vr/commands", { bearer: "wrong", headers: from("10.9.1.2") })).status);
  assert.deepEqual(statuses, [401, 401, 401, 429, 429]);
});

test("sign-ups per address, and emails per mailbox wherever they come from", async () => {
  process.env.RATE_LIMIT_REGISTER = "2"; process.env.RATE_LIMIT_MAILBOX = "2";
  const register = (n: number) => call("POST", "/api/auth/register", { headers: from("10.9.2.1"), body: { email: `n${n}@example.com`, password: "Passw0rd!", firstName: "Sara", lastName: "Mahmoud", role: "PATIENT", consent, profile: { dateOfBirth: "1990-01-01" } } });
  assert.deepEqual([(await register(1)).status, (await register(2)).status, (await register(3)).status], [201, 201, 429]);
  const statuses = [];
  for (const [i, path] of ["forgot-password", "resend-verification", "forgot-password"].entries()) statuses.push((await call("POST", `/api/auth/${path}`, { headers: from(`10.9.3.${i}`), body: { email: i ? "PAT@example.com" : "pat@example.com" } })).status);
  assert.deepEqual(statuses, [200, 200, 429]);
});
