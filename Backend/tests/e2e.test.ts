/*
 * The website in a real browser, with the real API and a simulated headset. Needs the built website
 * (npm run build in Frontend/Frontend), Chrome or Edge, and an empty TEST_DATABASE_URL.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PASSWORD, base, call, live, nextSlot, ok, pair, prisma, s, setUp, tearDown, u, until } from "./helpers.js";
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
  const id = ok(await call("POST", "/api/sessions", { as: u.doc, body: { patientId: u.pat.id, sceneId: s.pool, scheduledAt: nextSlot() } }), 201).session.id as string;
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
  assert.ok(!/(?<![\d:])47(?![\d:])|headset key|goal/i.test(await pat.text())); // the rating, not a clock that shows 3:47

  await doc.click("Emergency stop");
  await doc.sees("The headset goes to its calm state");
  assert.ok(doc.requests.some((r) => r.method === "POST" && r.path === `/api/sessions/${id}/kill`));
  const ended = await prisma.therapySession.findUniqueOrThrow({ where: { id } });
  assert.deepEqual([ended.status, ended.endReason], ["COMPLETED", "KILL_SWITCH"]);
  assert.equal((await call("GET", "/api/vr/commands", { bearer: token })).body.forceSafeState, true);
  await doc.sees("ended with the emergency stop");
});

test("e2e: a rating that arrives while the live connection is still opening is shown", async () => {
  const id = ok(await call("POST", "/api/sessions", { as: u.doc, body: { patientId: u.pat.id, sceneId: s.pool, scheduledAt: nextSlot() } }), 201).session.id as string;
  ok(await call("PATCH", `/api/sessions/${id}`, { as: u.doc, body: { checklist: { consent: true, healthScreening: true, stopSignal: true } } }));
  const token = await pair(id);
  await doc.go(`/therapist/sessions/${id}`); await doc.sees("Connected");
  // From now on a live connection takes three seconds to open, as on a slow network.
  await doc.run(`(() => { const Real = window.EventSource; window.EventSource = class { static CLOSED = 2; heard = []; readyState = 0;
    constructor(...a) { this.timer = setTimeout(() => { const r = this.real = new Real(...a); r.onopen = () => this.onopen?.(); r.onerror = () => this.onerror?.(); for (const l of this.heard) r.addEventListener(...l); }, 3000); }
    addEventListener(...l) { this.heard.push(l); this.real?.addEventListener(...l); } close() { clearTimeout(this.timer); this.real?.close(); } }; })()`);
  await doc.click("Start session"); await doc.sees("LIVE SESSION");
  await new Promise((r) => setTimeout(r, 1000)); // what the page loads at the start has arrived
  ok(await call("POST", "/api/vr/telemetry", { bearer: token, body: { events: [{ type: "suds.reported", occurredAt: new Date().toISOString(), eventId: "rating-0003", data: { suds: 63, stage: 1 } }] } }), 202);
  await doc.sees("63 / 100");
  ok(await call("POST", `/api/sessions/${id}/complete`, { as: u.doc, body: {} }));
});

test("e2e: with a silent headset the page tells the therapist to act in the room", async () => {
  const { id } = await live();
  await prisma.therapySession.update({ where: { id }, data: { vrLastSeenAt: new Date(Date.now() - 120_000) } });
  await doc.go(`/therapist/sessions/${id}`); await doc.click("Emergency stop");
  await doc.sees("The headset isn't answering");
});

test("e2e: the patient withdraws consent, and the therapist's page follows", async () => {
  const { id, token } = await live();
  await doc.go(`/therapist/sessions/${id}`); await doc.sees("LIVE SESSION");
  await pat.go(`/patient/sessions/${id}`); await pat.click("Withdraw consent and stop"); await pat.click("Withdraw and stop");
  await pat.sees("You withdrew your consent"); await doc.sees("because the patient withdrew consent");
  assert.equal((await call("POST", "/api/vr/heartbeat", { bearer: token, body: {} })).body.forceSafeState, true);
});

test("e2e: the assistant suggests, and the therapist approves", async () => {
  // A stand-in for the model, on this computer like the real one. It answers both questions at once: what to change, and whether that was asked for.
  const ollama = createServer((req, res) => {
    req.resume();
    res.end(JSON.stringify(req.url === "/api/tags" ? { models: [] } : { message: { content: JSON.stringify({ kind: "proposal", intent: "harder", changes: [{ parameter: "waterMovement", value: 30 }], match: "asked_for", mood: "struggling" }) } }));
  });
  await new Promise<void>((resolve) => { ollama.listen(0, "127.0.0.1", resolve); });
  Object.assign(process.env, { AI_PROVIDER: "ollama", OLLAMA_MODEL: "test:4b", OLLAMA_BASE_URL: `http://127.0.0.1:${(ollama.address() as AddressInfo).port}` });
  await prisma.featureFlag.create({ data: { key: "ai.assistant", enabled: true, reason: "Browser test" } });
  try {
    const { id, token } = await live();
    await doc.go(`/therapist/sessions/${id}`); await doc.sees("Don't write the patient's name");
    await doc.type("Instruction for the AI scene assistant", "Make the water a little rougher"); await doc.click("Send");
    await doc.sees("There is a suggestion"); await doc.sees("Change proposed by the assistant"); await doc.sees("more seconds"); await doc.sees("Raises exposure");
    assert.equal(ok(await call("GET", "/api/vr/commands", { bearer: token })).commands.length, 0, "nothing is sent before the approval");
    await doc.click("Approve and send"); await doc.sees("Waiting for headset");
    assert.deepEqual(ok(await call("GET", "/api/vr/commands", { bearer: token })).commands.length, 1);
    // Eirene: a suggestion goes nowhere until the therapist has accepted it and then said yes.
    await doc.type("Tell Eirene how the patient is doing", "He is shaking"); await doc.click("Tell her");
    await doc.sees("That sounds hard for the patient"); await doc.sees("Turn on the breathing guide");
    await doc.click("Accept"); await doc.sees("Accept this suggestion?"); await doc.click("No, go back");
    assert.equal(ok(await call("GET", "/api/vr/commands", { bearer: token })).commands.length, 0, "no means no");
    await doc.click("Accept"); await doc.click("Yes, send it"); await doc.sees("Sent to the headset.");
    assert.equal(ok(await call("GET", "/api/vr/commands", { bearer: token })).commands.length, 1);
    ok(await call("POST", `/api/sessions/${id}/complete`, { as: u.doc, body: {} }));
  } finally {
    ollama.close(); ollama.closeAllConnections(); delete process.env.AI_PROVIDER;
    await prisma.featureFlag.deleteMany({ where: { key: "ai.assistant" } });
  }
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
  const asked = () => pat.requests.filter((r) => r.path === "/api/patient/crisis").length;
  const before = asked(); await new Promise((r) => setTimeout(r, 1000));
  assert.ok(asked() - before <= 1, `an open page doesn't keep asking (${asked() - before} requests in a second)`);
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
  await admin.go("/admin/features"); await admin.sees("Not available yet");
  await admin.click(`css:${card} button`); await admin.type("Why switch it off?", "Its headset test is missing");
  await admin.click("Switch off"); await until(async () => /Off/.test(String(await admin.run(`document.querySelector('${card} .th-tag').innerText`))), "the switch");
  assert.equal((await prisma.scene.findUniqueOrThrow({ where: { slug: "aquaphobia-poolside" } })).headsetAvailable, false);
  await prisma.scene.updateMany({ where: { slug: "aquaphobia-poolside" }, data: { headsetAvailable: true } });
});

test("e2e: a patient reads the policy and agrees while signing up; an older account is asked before it goes on", async () => {
  const fresh = await browser.person(origin);
  await fresh.go("/sign-up");
  await fresh.type("Email Address", "fresh@example.com"); await fresh.type("Password", PASSWORD); await fresh.type("Confirm Password", PASSWORD);
  await fresh.click(SUBMIT); await fresh.sees("Choose Your Role"); await fresh.click("css:.mw-role-card:last-child");
  await fresh.sees("Choose your gender"); await fresh.click("Female"); await fresh.click("Continue");
  await fresh.type("First name", "Sara"); await fresh.type("Last name", "Mahmoud"); await fresh.click("Continue");
  await fresh.sees("Date of birth?"); await fresh.run(`document.querySelector(".mw-dob-input input").focus()`); await fresh.write("02041995"); await fresh.click("Continue");
  await fresh.sees("What brings you here?"); await fresh.click("Continue");
  await fresh.sees("Your data, your choice");
  assert.equal(await fresh.run(`document.querySelectorAll(".mw-consent-list input:checked").length`), 0, "nothing is ticked beforehand");
  assert.deepEqual(await fresh.run(`[...document.querySelectorAll(".mw-consent-list a")].map((a) => a.target + " " + a.getAttribute("href"))`), ["_blank /terms", "_blank /privacy", "_blank /privacy#what", "_blank /privacy#rights"]);
  await fresh.click("css:.mw-consent-list label:nth-of-type(1) input"); await fresh.click("css:.mw-consent-list label:nth-of-type(2) input");
  await fresh.click("Agree and finish sign-up"); await fresh.sees("Read and tick every required box");
  await fresh.click("css:.mw-consent-list label:nth-of-type(3) input");
  if (process.env.PICTURES) await fresh.picture(`${process.env.PICTURES}/signup.png`);
  await fresh.click("Agree and finish sign-up");
  await until(async () => (await prisma.consent.count({ where: { user: { email: "fresh@example.com" } } })) === 3, "the consent");

  await fresh.go("/privacy"); await fresh.sees("No lawyer has checked it yet"); await fresh.sees("9. Your rights");
  if (process.env.PICTURES) await fresh.picture(`${process.env.PICTURES}/privacy.png`);
  await fresh.run(`localStorage.setItem("mindwell-lang", "ar")`); await fresh.go("/terms"); await fresh.sees("شروط الاستخدام"); await fresh.sees("ليس لحالات الطوارئ");
  if (process.env.PICTURES) await fresh.picture(`${process.env.PICTURES}/terms-ar.png`);
  assert.deepEqual(fresh.problems, []);

  await prisma.consent.deleteMany({ where: { userId: u.pat.id } });
  await pat.go("/patient"); await pat.sees("Before you continue"); await pat.gone("Welcome, pat");
  if (process.env.PICTURES) { await pat.size(390, 844); await pat.picture(`${process.env.PICTURES}/gate-phone.png`); await pat.size(1280, 900); }
  for (const n of [1, 2, 3]) await pat.click(`css:.mw-consent-list label:nth-of-type(${n}) input`);
  await pat.click("Agree and continue"); await pat.sees("Welcome, pat");
});

test("e2e: a patient takes a copy of their data and asks for its deletion, and an administrator answers", async () => {
  await pat.go("/patient/data"); await pat.sees("Take a copy of your data");
  // The file is read here, not saved to the computer.
  await pat.run(`(() => { window.saved = []; const real = URL.createObjectURL; URL.createObjectURL = (b) => { b.text().then((t) => window.saved.push(t)); return real.call(URL, b); }; HTMLAnchorElement.prototype.click = () => {}; return true; })()`);
  await pat.type("Your own password", PASSWORD); await pat.click("Download my data"); await pat.sees("The file was downloaded.");
  await until(async () => String(await pat.run("window.saved[0] ?? ''")).includes("pat@example.com"), "the file");
  await pat.run(`(() => { const s = document.querySelector("select"); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(s, "DELETION"); s.dispatchEvent(new Event("change", { bubbles: true })); return true; })()`);
  await pat.sees("Anything we should know"); await pat.click("Send request"); await pat.sees("Ask us to delete everything?");
  await pat.click("Yes, send the request"); await pat.sees("Your request was sent");
  await admin.go("/admin/requests"); await admin.sees("Deletion of everything"); await admin.sees("Patient #111111111");
  await admin.type("Answer for the patient", "Please talk to your therapist first"); await admin.type("Your own password", PASSWORD);
  await admin.click("Don't carry it out"); await admin.sees("No requests in this list.");
  await pat.go("/patient/data"); await pat.sees("Please talk to your therapist first"); await pat.sees("Not carried out");
  assert.ok(await prisma.user.findUnique({ where: { id: u.pat.id } }), "refused means nothing is deleted");
});

test("e2e: an administrator suspends a therapist and lets them back in", async () => {
  await admin.go(`/admin/therapists/${u.otherDoc.id}`); await admin.sees("Suspend this therapist");
  await admin.type("Reason (kept in the audit trail)", "The licence was withdrawn"); await admin.type("Your own password", PASSWORD);
  await admin.click("css:.th-button--danger"); await admin.sees("The account is suspended."); await admin.sees("Lift the suspension");
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: u.otherDoc.id } })).accountStatus, "SUSPENDED");
  await admin.type("Reason (kept in the audit trail)", "The licence is valid again"); await admin.type("Your own password", PASSWORD);
  await admin.click("css:form:last-of-type button"); await admin.sees("The account is active again.");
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
