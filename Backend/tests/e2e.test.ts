/*
 * The website in a real browser, with the real API and a simulated headset. Needs the built website
 * (npm run build in Frontend/Frontend), Chrome or Edge, and an empty TEST_DATABASE_URL.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PASSWORD, base, call, live, ok, pair, prisma, s, setUp, tearDown, u, until } from "./helpers.js";
import { openBrowser, type Page } from "../../Frontend/Frontend/tests/browser.js";

const { totp, currentStep } = await import("../src/services/twoFactor.js");
const { reviewFinishedSessions } = await import("../src/services/safetyReview.js");
const site = fileURLToPath(new URL("../../Frontend/Frontend/", import.meta.url));
let vite: ChildProcess; let browser: Awaited<ReturnType<typeof openBrowser>>; let origin = "";
let doc: Page; let pat: Page; let admin: Page;

const SUBMIT = "css:.mw-auth-form button.mw-primary-button";
const signIn = async (page: Page, email: string) => {
  await page.go("/sign-in");
  await page.type("Email", email); await page.type("Password", PASSWORD);
  await page.click(SUBMIT);
};
before(async () => {
  assert.ok(existsSync(`${site}dist/index.html`), "Build the website first: npm run build in Frontend/Frontend");
  await setUp();
  vite = spawn(process.execPath, [`${site}node_modules/vite/bin/vite.js`, "preview", "--port", "0", "--host", "127.0.0.1"], { cwd: site, env: { ...process.env, API_PROXY: base, NO_COLOR: "1", FORCE_COLOR: "0" }, stdio: ["ignore", "pipe", "inherit"] });
  origin = await new Promise((resolve, reject) => { let out = ""; const t = setTimeout(() => reject(new Error(`The website didn't start: ${out}`)), 20_000); vite.stdout!.on("data", (d) => { out += d; const m = out.match(/http:\/\/127\.0\.0\.1:\d+/); if (m) { clearTimeout(t); resolve(m[0]); } }); });
  browser = await openBrowser();
  [doc, pat, admin] = await Promise.all([browser.person(origin), browser.person(origin), browser.person(origin)]) as [Page, Page, Page];
});
after(async () => { await browser?.close(); vite?.kill(); await tearDown(); });

test("smoke: signing in, with a wrong and a right password", async () => {
  await doc.go("/sign-in");
  await doc.type("Email", "doc@example.com"); await doc.type("Password", "wrong-Passw0rd!");
  await doc.click(SUBMIT); await doc.sees("Invalid email or password");
  await Promise.all([signIn(doc, "doc@example.com").then(() => doc.sees("Your practice at a glance")), signIn(pat, "pat@example.com").then(() => pat.sees("Welcome, pat")), signIn(admin, "admin@example.com").then(() => admin.sees("Therapist verification"))]);
});

test("smoke: a patient agrees to a therapist's access", async () => {
  const link = await prisma.therapistPatientLink.create({ data: { therapistId: u.otherDoc.id, patientId: u.pat.id, status: "PENDING" } });
  await pat.go("/patient/therapists"); await pat.sees("otherDoc Test");
  await pat.click("Accept"); await pat.sees("Request accepted");
  assert.equal((await prisma.therapistPatientLink.findUniqueOrThrow({ where: { id: link.id } })).status, "ACTIVE");
});

test("e2e: checklist, start, live rating, change, emergency stop, report", async () => {
  const id = ok(await call("POST", "/api/sessions", { as: u.doc, body: { patientId: u.pat.id, sceneId: s.pool, scheduledAt: new Date(Date.now() + 3600_000).toISOString() } }), 201).session.id as string;
  await doc.go(`/therapist/sessions/${id}`); await doc.sees("Before you start");
  assert.equal(await doc.run(`[...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "Start session").disabled`), true, "no start without consent");
  for (const box of ["Consent on file", "Health screening reviewed", "Stop signal agreed"]) {
    await doc.click(box);
    await until(async () => Boolean(await doc.run(`[...document.querySelectorAll("label")].find((l) => l.innerText.startsWith(${JSON.stringify(box)})).querySelector("input").checked`)), box);
  }
  const token = await pair(id);
  await doc.sees("Connected");
  await doc.click("Start session"); await doc.sees("LIVE SESSION");

  // The headset sends a rating. Nobody reloads the page: it has to arrive by the live stream.
  ok(await call("POST", "/api/vr/heartbeat", { bearer: token, body: { state: "RUNNING" } }));
  ok(await call("POST", "/api/vr/telemetry", { bearer: token, body: { sentAt: new Date().toISOString(), events: [{ type: "suds.reported", occurredAt: new Date().toISOString(), eventId: "rating-0001", data: { suds: 47, stage: 1, context: "interval" } }] } }), 202);
  await doc.sees("47 / 100");
  await until(async () => (await prisma.therapySession.findUniqueOrThrow({ where: { id } })).therapistSeenAt != null, "the page to say that somebody is watching");

  // The patient sees that the session runs, but nothing clinical.
  await pat.go(`/patient/sessions/${id}`); await pat.sees("Your session is running");
  assert.ok(!/47|headset key|goal/i.test(await pat.text()));

  await doc.click("Emergency stop");
  await doc.sees("The headset goes to its calm state");
  assert.ok(doc.requests.some((r) => r.method === "POST" && r.path === `/api/sessions/${id}/kill`));
  const ended = await prisma.therapySession.findUniqueOrThrow({ where: { id } });
  assert.deepEqual([ended.status, ended.endReason], ["COMPLETED", "KILL_SWITCH"]);
  assert.equal((await call("GET", "/api/vr/commands", { bearer: token })).body.forceSafeState, true);
  await doc.sees("ended with the emergency stop");
});

test("e2e: with a silent headset the page tells the therapist to act in the room", async () => {
  const { id } = await live();
  await prisma.therapySession.update({ where: { id }, data: { vrLastSeenAt: new Date(Date.now() - 120_000) } });
  await doc.go(`/therapist/sessions/${id}`); await doc.click("Emergency stop");
  await doc.sees("The headset isn't answering");
  // As promised: the page tells the therapist to help in the room, because the headset can't be reached.
  await doc.sees("Speak to the patient now and help them take it off");
});

test("e2e: a headset silent for more than 30 seconds shows a warning on the therapist's page", async () => {
  const { sweepStaleVrConnections } = await import("../src/services/vrStatus.js");
  const { id } = await live();
  await doc.go(`/therapist/sessions/${id}`); await doc.sees("LIVE SESSION");
  await prisma.therapySession.update({ where: { id }, data: { vrLastSeenAt: new Date(Date.now() - 25_000) } });
  await sweepStaleVrConnections();
  assert.ok(!(await doc.text()).includes("stopped responding"), "no warning before 30 seconds");
  await prisma.therapySession.update({ where: { id }, data: { vrLastSeenAt: new Date(Date.now() - 31_000) } });
  await sweepStaleVrConnections();
  await doc.sees("The VR application stopped responding"); // arrives by the live stream, nobody reloads the page
  ok(await call("POST", `/api/sessions/${id}/complete`, { as: u.doc, body: {} }));
});

test("e2e: pressing Send twice quickly makes one change, not two", async () => {
  const { id, token } = await live();
  ok(await call("POST", "/api/vr/heartbeat", { bearer: token, body: { state: "RUNNING" } }));
  await doc.go(`/therapist/sessions/${id}`); await doc.sees("Adjust the scene");
  // Turn the pool hall echo off (an easing), then press the send button twice in the same moment.
  await doc.run(`(() => { const row = [...document.querySelectorAll("[role=radiogroup], .th-field, label, div")].find((e) => e.innerText?.trim().startsWith("Pool hall echo") && e.querySelector("[role=radio]")); [...row.querySelectorAll("[role=radio]")].find((b) => b.innerText.trim() === "Off").click(); return true; })()`);
  await doc.sees("Send changes to the headset (1)");
  await doc.run(`(() => { const b = [...document.querySelectorAll("button")].find((x) => x.innerText.trim().startsWith("Send changes to the headset")); b.click(); b.click(); return true; })()`);
  await until(async () => (await prisma.sceneCommand.count({ where: { sessionId: id } })) > 0, "the change to be saved");
  await new Promise((r) => setTimeout(r, 1500)); // time for a second one to arrive, if it were sent
  // Both presses reached the server (the button wasn't disabled in time), so it is the idempotency key that holds.
  assert.equal(doc.requests.filter((r) => r.method === "POST" && r.path === `/api/sessions/${id}/commands`).length, 2, "two requests went out");
  assert.equal(await prisma.sceneCommand.count({ where: { sessionId: id } }), 1, "one press or two, one command");
  ok(await call("POST", `/api/sessions/${id}/complete`, { as: u.doc, body: {} }));
});

test("e2e: the patient withdraws consent, and the therapist's page follows", async () => {
  const { id, token } = await live();
  await doc.go(`/therapist/sessions/${id}`); await doc.sees("LIVE SESSION");
  await pat.go(`/patient/sessions/${id}`); await pat.click("Withdraw consent and stop"); await pat.click("Withdraw and stop");
  await pat.sees("You withdrew your consent"); await doc.sees("because the patient withdrew consent");
  assert.equal((await call("POST", "/api/vr/heartbeat", { bearer: token, body: {} })).body.forceSafeState, true);
});

test("e2e: a lost headset is blocked, and an administrator can stop a session", async () => {
  const { id, token } = await live();
  await doc.go(`/therapist/sessions/${id}`); await doc.click("Headset lost or stolen");
  await doc.type("What happened?", "Left in a taxi"); await doc.click("Block the headset");
  await doc.sees("The headset is blocked");
  assert.equal((await call("GET", "/api/vr/commands", { bearer: token })).status, 401);
  assert.equal((await prisma.therapySession.findUniqueOrThrow({ where: { id } })).status, "IN_PROGRESS");
  await admin.go("/admin/live"); await admin.sees("doc Test");
  assert.ok(!(await admin.text()).includes("pat Test"), "administrators see the code, not the name");
  await admin.click("Emergency stop"); await admin.sees("The session has ended");
  assert.equal((await prisma.therapySession.findUniqueOrThrow({ where: { id } })).endReason, "KILL_SWITCH");
});

test("e2e: two-step sign-in from setting up to a new sign-in", async () => {
  await doc.go("/therapist/settings"); await doc.type("Your password", PASSWORD); await doc.click("Set up");
  await doc.sees("choose to enter a key");
  const secret = (await doc.run(`document.querySelector(".cl-secret").innerText`) as string).replace(/\s/g, "");
  await doc.type("2. Enter the 6-digit code", totp(secret, currentStep())); await doc.click("Turn on");
  await doc.sees("recovery codes somewhere safe");
  const recovery = await doc.run(`document.querySelector(".cl-codes code").innerText`) as string;
  await doc.click("I saved them");
  const again = await browser.person(origin);
  await signIn(again, "doc@example.com"); await again.sees("Second step");
  await again.type("Code", "000000"); await again.click(SUBMIT); await again.sees("That code is not correct");
  await again.type("Code", recovery); await again.click(SUBMIT); await again.sees("Your practice at a glance");
});

test("e2e: a hard session is flagged, looked at and replayed; the patient sees where to get help", async () => {
  await prisma.safetyFlag.deleteMany(); await prisma.therapySession.updateMany({ data: { safetyReviewedAt: new Date() } });
  const { id, token } = await live();
  ok(await call("POST", "/api/vr/telemetry", { bearer: token, body: { events: [{ type: "suds.reported", occurredAt: new Date().toISOString(), eventId: "rating-0002", data: { suds: 95, stage: 1, context: "interval" } }] } }), 202);
  await pat.go("/patient"); await pat.sees("This is not a diagnosis"); await pat.sees("Find a crisis line near me");
  await pat.click("I'm okay, close this"); await pat.gone("This is not a diagnosis");
  ok(await call("POST", `/api/sessions/${id}/complete`, { as: u.doc, body: { anxietyAfter: 5 } }));
  await reviewFinishedSessions();
  await doc.go("/therapist"); await doc.sees("Look at this before the next session"); await doc.sees("Distress reached 95");
  await doc.click("Open the session"); await doc.sees("Session replay");
  await doc.click("Open the timeline"); await doc.click("Play"); await doc.sees("Patient rated distress: 95 / 100");
  await doc.click("I looked at it"); await doc.gone("Look at this before the next session");
});

test("e2e: an administrator switches a scene off", async () => {
  const card = '[data-flag="scene.aquaphobia-poolside"]';
  await admin.go("/admin/features"); await admin.sees("Not built yet");
  await admin.click(`css:${card} button`); await admin.type("Why switch it off?", "Its headset test is missing");
  await admin.click("Switch off"); await until(async () => /Off/.test(String(await admin.run(`document.querySelector('${card} .th-tag').innerText`))), "the switch");
  assert.equal((await prisma.scene.findUniqueOrThrow({ where: { slug: "aquaphobia-poolside" } })).headsetAvailable, false);
  await prisma.scene.updateMany({ where: { slug: "aquaphobia-poolside" }, data: { headsetAvailable: true } });
});

test("no page broke, and the security headers blocked nothing of our own", async () => {
  await pat.go("/"); await pat.go("/learn-more"); await pat.go("/support");
  assert.deepEqual([...doc.problems, ...pat.problems, ...admin.problems], []);
  const headers = (await fetch(origin)).headers;
  assert.match(headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
});

// Last, because it signs the therapist out.
test("e2e: an administrator lets somebody back in who lost the phone, and an unconfirmed address gets its link again", async () => {
  await admin.go("/admin/settings"); await admin.sees("Somebody lost their phone");
  await admin.type("Email of the therapist", "doc@example.com"); await admin.type("Reason, and how you checked", "Called on the clinic's number"); await admin.type("Your own password", PASSWORD);
  await admin.click("Reset two-step sign-in"); await admin.sees("Two-step sign-in was reset");
  await prisma.user.update({ where: { id: u.otherPat.id }, data: { accountStatus: "PENDING_EMAIL_VERIFICATION", emailVerifiedAt: null } });
  const page = await browser.person(origin);
  await signIn(page, "doc@example.com"); await page.sees("Your practice at a glance"); // no second step any more
  await signIn(doc, "doc@example.com"); await doc.sees("Your practice at a glance"); // the reset signed this one out
  const other = await browser.person(origin);
  // An unconfirmed address signs in, and is asked to confirm before anything else.
  await signIn(other, "otherpat@example.com"); await other.sees("Confirm your email");
  // No mail server in the tests, so the page shows the link itself (development only).
  await other.click("Send the link again"); await other.sees("here is your confirmation link");
  await prisma.user.update({ where: { id: u.otherPat.id }, data: { accountStatus: "ACTIVE", emailVerifiedAt: new Date() } });
  await other.click("I've confirmed it"); await other.sees("YOUR DASHBOARD");
});
