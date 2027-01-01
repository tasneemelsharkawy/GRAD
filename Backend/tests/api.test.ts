/*
 * End-to-end API tests against a real PostgreSQL database.
 * Run: TEST_DATABASE_URL=postgresql://... npm test
 * The test database is emptied first, so never point TEST_DATABASE_URL at real data.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

if (!process.env.TEST_DATABASE_URL) throw new Error("Set TEST_DATABASE_URL to an empty test database to run the API tests.");
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.JWT_SECRET ||= "test-secret";
process.env.NODE_ENV = "test";
process.env.UPLOAD_DIR = "/tmp/mindscene-test-uploads";
process.env.DOCUMENT_KEY = "only-for-the-tests-".repeat(3);

// Capture the links the dev mailer prints instead of sending emails.
const links: string[] = [];
const originalLog = console.log;
console.log = (...args: unknown[]) => { const text = args.join(" "); const m = text.match(/https?:\/\/\S+token=\S+/); if (m) links.push(m[0]); else originalLog(...args); };

const { default: app } = await import("../src/app.js");
const { prisma } = await import("../src/lib/prisma.js");
const { syncSceneCatalog } = await import("../src/services/scenes.js");
const { hashPassword } = await import("../src/utils/password.js");

let server: Server;
let base = "";

type Res = { status: number; body: any; cookie?: string };
async function call(method: string, path: string, opts: { body?: unknown; cookie?: string; bearer?: string } = {}): Promise<Res> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.cookie) headers.Cookie = opts.cookie;
  if (opts.bearer) headers.Authorization = `Bearer ${opts.bearer}`;
  const response = await fetch(base + path, { method, headers, ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}) });
  const setCookie = response.headers.get("set-cookie") ?? undefined;
  const text = await response.text();
  let body: any = text;
  try { body = JSON.parse(text); } catch { /* not JSON */ }
  return { status: response.status, body, ...(setCookie ? { cookie: setCookie.split(";")[0] } : {}) };
}

const state: Record<string, any> = {};
const { LEGAL_VERSION } = await import("../src/services/consent.js");
const consent = { version: LEGAL_VERSION, language: "en", terms: true, privacy: true, healthData: true };

before(async () => {
  await prisma.$executeRawUnsafe(`TRUNCATE "FeatureFlag","AuditLog","RetentionRun","Notification","ContactMessage","SceneCommand","SessionEvent","TherapySession","Scene","TherapistPatientLink","PatientProfile","TherapistProfileReview","TherapistDocument","TherapistQualification","TherapistProfile","EmailVerificationToken","PasswordResetToken","User" CASCADE`);
  await syncSceneCatalog();
  await new Promise<void>((resolve) => { server = app.listen(0, () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => { server.close(); await prisma.$disconnect(); console.log = originalLog; });

test("scenes are public and come from the catalog", async () => {
  const r = await call("GET", "/api/scenes");
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.scenes.map((s: any) => s.slug), ["aquaphobia-poolside", "aquaphobia-sea", "thalassophobia-deep-sea", "squalophobia-sharks", "acrophobia-heights"]);
  state.aqua = r.body.scenes[0];
  assert.ok(state.aqua.parameters.find((p: any) => p.key === "distanceFromPool"));
});

test("registration stores profiles; login requires email verification", async () => {
  let r = await call("POST", "/api/auth/register", { body: { email: "pat@example.com", password: "Passw0rd!", firstName: "Sara", lastName: "Mahmoud", role: "PATIENT", consent, profile: { gender: "Female", dateOfBirth: "1995-04-02", supportPreferences: ["Phobias"], shareDataWithTherapist: true } } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  r = await call("POST", "/api/auth/register", { body: { email: "doc@example.com", password: "Passw0rd!", firstName: "Maya", lastName: "Hassan", role: "THERAPIST", consent, profile: { gender: "Female", dateOfBirth: "1985-01-01", hasVrHeadset: true, clinicAddress: "12 Tahrir St, Cairo", licenseNumber: "EG-12345" } } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  r = await call("POST", "/api/auth/register", { body: { email: "kid@example.com", password: "Passw0rd!", firstName: "Too", lastName: "Young", role: "THERAPIST", consent, profile: { dateOfBirth: "2015-01-01" } } });
  assert.equal(r.status, 400);
  r = await call("POST", "/api/auth/register", { body: { email: "pat@example.com", password: "Passw0rd!", firstName: "Sara", lastName: "Again", role: "PATIENT", consent, profile: { dateOfBirth: "1995-04-02" } } });
  assert.equal(r.status, 409);
  // Before confirming, signing in works, but the account reaches only its own session until the link is opened.
  r = await call("POST", "/api/auth/login", { body: { email: "pat@example.com", password: "Passw0rd!" } });
  assert.equal(r.status, 200);
  assert.equal((await call("GET", "/api/auth/me", { cookie: r.cookie! })).body.user.accountStatus, "PENDING_EMAIL_VERIFICATION");
  const locked = await call("GET", "/api/dashboard", { cookie: r.cookie! });
  assert.equal(locked.status, 403); assert.equal(locked.body.code, "EMAIL_NOT_VERIFIED");
  assert.equal(links.length, 2);
  for (const link of links.splice(0)) {
    const token = new URL(link).searchParams.get("token");
    assert.equal((await call("GET", `/api/auth/verify-email?token=${token}`)).status, 200);
  }
});

test("sign-up can check early whether an email already has an account", async () => {
  let r = await call("POST", "/api/auth/email-available", { body: { email: "  PAT@example.com " } });
  assert.equal(r.status, 200);
  assert.equal(r.body.available, false);
  r = await call("POST", "/api/auth/email-available", { body: { email: "brand-new@example.com" } });
  assert.deepEqual(r.body, { available: true });
  r = await call("POST", "/api/auth/email-available", { body: { email: "not-an-email" } });
  assert.equal(r.status, 400);
});

test("login sets an httpOnly cookie and never returns the token", async () => {
  const response = await fetch(base + "/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "pat@example.com", password: "Passw0rd!" }) });
  const setCookie = response.headers.get("set-cookie") ?? "";
  assert.match(setCookie, /mw_session=/);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);
  const body = await response.json();
  assert.equal(body.accessToken, undefined);
  state.patient = setCookie.split(";")[0];
  const doc = await call("POST", "/api/auth/login", { body: { email: "doc@example.com", password: "Passw0rd!" } });
  state.therapist = doc.cookie;
  const me = await call("GET", "/api/auth/me", { cookie: state.patient });
  assert.equal(me.status, 200);
  assert.match(me.body.user.patientCode, /^\d{9}$/);
  state.patientCode = me.body.user.patientCode;
  state.patientId = me.body.user.id;
});

test("role-based access is enforced", async () => {
  assert.equal((await call("GET", "/api/dashboard")).status, 401);
  assert.equal((await call("GET", "/api/therapist/patients", { cookie: state.patient })).status, 403);
  assert.equal((await call("GET", "/api/patient/therapists", { cookie: state.therapist })).status, 403);
  assert.equal((await call("GET", "/api/admin/therapists", { cookie: state.therapist })).status, 403);
  assert.equal((await call("POST", "/api/sessions", { cookie: state.patient, body: {} })).status, 403);
  const r = await call("POST", "/api/therapist/patients/requests", { cookie: state.therapist, body: { patientCode: state.patientCode } });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, "THERAPIST_NOT_VERIFIED");
});

test("therapist verification: profile, documents, submit, admin approval", async () => {
  let r = await call("PATCH", "/api/profile", { cookie: state.therapist, body: { professionalTitle: "Clinical psychologist", specialization: "Anxiety and phobias", bio: "CBT and exposure therapy." } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  r = await call("POST", "/api/therapist/documents", { cookie: state.therapist, body: { documentType: "LICENSE", fileName: "license.pdf", mimeType: "application/pdf", data: Buffer.from("not a pdf").toString("base64") } });
  assert.equal(r.status, 400, "content must match the declared type");
  r = await call("POST", "/api/therapist/documents", { cookie: state.therapist, body: { documentType: "LICENSE", fileName: "license.pdf", mimeType: "application/pdf", data: Buffer.from("%PDF-1.4\n%test\n").toString("base64") } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const documentId = r.body.document.id;
  r = await call("POST", "/api/therapist/verification/submit", { cookie: state.therapist });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.therapist.verificationStatus, "PENDING_REVIEW");

  await prisma.user.create({ data: { email: "admin@example.com", passwordHash: await hashPassword("Admin123!"), firstName: "System", lastName: "Admin", role: "ADMIN", accountStatus: "ACTIVE", emailVerifiedAt: new Date() } });
  state.admin = (await call("POST", "/api/auth/login", { body: { email: "admin@example.com", password: "Admin123!" } })).cookie;
  r = await call("GET", "/api/admin/therapists", { cookie: state.admin });
  assert.equal(r.body.therapists.length, 1);
  state.therapistId = r.body.therapists[0].userId;
  r = await call("GET", `/api/therapist/documents/${documentId}/file`, { cookie: state.admin });
  assert.equal(r.status, 200);
  assert.equal(r.body.startsWith("%PDF"), true);
  r = await call("POST", `/api/admin/therapists/${state.therapistId}/review`, { cookie: state.admin, body: { decision: "REJECTED" } });
  assert.equal(r.status, 400, "a rejection needs a reason");
  r = await call("POST", `/api/admin/therapists/${state.therapistId}/review`, { cookie: state.admin, body: { decision: "APPROVED", licenseExpiresAt: null } });
  assert.equal(r.status, 200);
  const me = await call("GET", "/api/auth/me", { cookie: state.therapist });
  assert.equal(me.body.user.therapistVerificationStatus, "APPROVED");
});

test("patient access: request by code, accept, profile sharing", async () => {
  let r = await call("POST", "/api/therapist/patients/requests", { cookie: state.therapist, body: { patientCode: "000000000" } });
  assert.equal(r.status, 404);
  r = await call("POST", "/api/therapist/patients/requests", { cookie: state.therapist, body: { patientCode: state.patientCode } });
  assert.equal(r.status, 201);
  r = await call("GET", "/api/therapist/patients", { cookie: state.therapist });
  assert.equal(r.body.patients[0].name, null, "name hidden until accepted");
  r = await call("GET", "/api/patient/therapists", { cookie: state.patient });
  assert.equal(r.body.therapists[0].status, "PENDING");
  r = await call("POST", `/api/patient/requests/${r.body.therapists[0].linkId}/respond`, { cookie: state.patient, body: { accept: true } });
  assert.equal(r.status, 200);
  r = await call("GET", `/api/therapist/patients/${state.patientId}`, { cookie: state.therapist });
  assert.equal(r.status, 200);
  assert.equal(r.body.patient.name, "Sara Mahmoud");
  assert.deepEqual(r.body.patient.profile.supportPreferences, ["Phobias"]);
});

test("sessions: create with scene configuration, patient view hides private fields", async () => {
  const when = new Date(Date.now() + 2 * 3600_000).toISOString();
  let r = await call("POST", "/api/sessions", { cookie: state.therapist, body: { patientId: state.patientId, sceneId: state.aqua.id, scheduledAt: when, plannedMinutes: 20, goal: "Stay calm at 5 m", sceneConfig: { distanceFromPool: 50 } } });
  assert.equal(r.status, 400, "out-of-range parameter is rejected");
  r = await call("POST", "/api/sessions", { cookie: state.therapist, body: { patientId: state.patientId, sceneId: state.aqua.id, scheduledAt: when, plannedMinutes: 20, goal: "Stay calm at 5 m", sceneConfig: { distanceFromPool: 6.5, poolActivity: 20 } } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  state.sessionId = r.body.session.id;
  assert.equal(r.body.session.sceneConfig.distanceFromPool, 6.5);
  assert.equal(r.body.session.sceneConfig.waterDepth, 0, "defaults fill the rest");
  assert.equal(r.body.session.sceneConfig.exposureStage, 1);
  assert.equal(r.body.session.vr.status, "NOT_CONNECTED");
  r = await call("GET", `/api/sessions/${state.sessionId}`, { cookie: state.patient });
  assert.equal(r.status, 200);
  assert.equal(r.body.session.goal, undefined);
  assert.equal(r.body.session.notes, undefined);
  assert.equal(r.body.session.vr, undefined);
  r = await call("GET", "/api/sessions?scope=upcoming", { cookie: state.patient });
  assert.equal(r.body.sessions.length, 1);
});

test("starting requires the safety checklist; AI and scene commands are honest when unavailable", async () => {
  let r = await call("POST", `/api/sessions/${state.sessionId}/start`, { cookie: state.therapist });
  assert.equal(r.status, 400);
  r = await call("PATCH", `/api/sessions/${state.sessionId}`, { cookie: state.therapist, body: { checklist: { consent: true, healthScreening: true, stopSignal: true }, anxietyBefore: 7 } });
  assert.equal(r.status, 200);
  r = await call("POST", `/api/sessions/${state.sessionId}/start`, { cookie: state.therapist });
  assert.equal(r.status, 200);
  assert.equal(r.body.session.status, "IN_PROGRESS");
  r = await call("PATCH", `/api/sessions/${state.sessionId}`, { cookie: state.therapist, body: { sceneConfig: { poolActivity: 0 } } });
  assert.equal(r.status, 409, "config is locked once started");
  r = await call("POST", `/api/sessions/${state.sessionId}/commands`, { cookie: state.therapist, body: { changes: { poolActivity: 0 } } });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, "VR_NOT_CONNECTED");
  r = await call("GET", "/api/assistant/status", { cookie: state.therapist });
  assert.deepEqual(r.body, { configured: false, provider: null });
  r = await call("POST", `/api/sessions/${state.sessionId}/assistant`, { cookie: state.therapist, body: { instruction: "Move the patient further from the pool" } });
  assert.equal(r.status, 503);
  assert.equal(r.body.code, "AI_NOT_CONFIGURED");
});

test("VR client: pairing, heartbeat, telemetry, command delivery and confirmation", async () => {
  let r = await call("POST", `/api/sessions/${state.sessionId}/vr/pairing`, { cookie: state.therapist });
  assert.equal(r.status, 201);
  const code = r.body.pairingCode;
  assert.match(code, /^[A-Z2-9]{6}$/);
  assert.equal(r.body.session.vr.status, "WAITING");
  assert.equal((await call("POST", "/api/vr/connect", { body: { pairingCode: "AAAAAA" } })).status, 401);
  r = await call("POST", "/api/vr/connect", { body: { pairingCode: code, deviceName: "Meta Quest 3", clientVersion: "0.1.0" } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const vr = r.body.token;
  assert.equal(r.body.session.scene.slug, "aquaphobia-poolside");
  assert.equal(r.body.session.sceneConfig.distanceFromPool, 6.5);
  assert.equal((await call("POST", "/api/vr/connect", { body: { pairingCode: code } })).status, 401, "codes are single-use");
  assert.equal((await call("GET", "/api/vr/session", { bearer: state.therapist })).status, 401, "web sessions can't use the VR API");
  r = await call("GET", `/api/sessions/${state.sessionId}`, { cookie: state.therapist });
  assert.equal(r.body.session.vr.status, "CONNECTED");
  assert.equal(r.body.session.vr.deviceName, "Meta Quest 3");
  assert.equal((await call("POST", "/api/vr/heartbeat", { bearer: vr, body: { state: "RUNNING" } })).status, 200);
  r = await call("POST", "/api/vr/telemetry", { bearer: vr, body: { events: [{ type: "scene.loaded", data: { sceneSlug: "aquaphobia-poolside" } }] } });
  assert.equal(r.status, 202);
  r = await call("POST", "/api/vr/telemetry", { bearer: vr, body: { events: [{ type: "heart.rate", data: {} }] } });
  assert.equal(r.status, 400, "only supported telemetry types are accepted");

  r = await call("POST", `/api/sessions/${state.sessionId}/commands`, { cookie: state.therapist, body: { changes: { distanceFromPool: 8 } } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.command.status, "APPROVED");
  assert.deepEqual(r.body.command.changes, [{ parameter: "distanceFromPool", value: 8, previous: 6.5 }]);
  r = await call("GET", "/api/vr/commands", { bearer: vr });
  assert.equal(r.body.commands.length, 1);
  assert.equal(typeof r.body.commands[0].ageSeconds, "number", "the headset gets the command's age to refuse stale increases");
  assert.ok(r.body.commands[0].ageSeconds >= 0 && r.body.commands[0].ageSeconds < 60);
  const commandId = r.body.commands[0].id;
  assert.equal((await call("GET", "/api/vr/commands", { bearer: vr })).body.commands.length, 0, "delivered once");
  r = await call("POST", `/api/vr/commands/${commandId}/result`, { bearer: vr, body: { status: "APPLIED" } });
  assert.equal(r.status, 200);
  r = await call("GET", `/api/sessions/${state.sessionId}`, { cookie: state.therapist });
  assert.equal(r.body.session.sceneConfig.distanceFromPool, 8, "config follows what the VR app applied");

  // A stage change implies other settings: the VR app reports everything it applied.
  // Jumping from stage 1 to 6 is above the open level, so it needs a recorded reason.
  r = await call("POST", `/api/sessions/${state.sessionId}/commands`, { cookie: state.therapist, body: { changes: { exposureStage: 6 } } });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, "STAGE_GATE_BLOCKED");
  r = await call("POST", `/api/sessions/${state.sessionId}/commands`, { cookie: state.therapist, body: { changes: { exposureStage: 6 }, overrideReason: "Practised in a real pool this week" } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  r = await call("GET", "/api/vr/commands", { bearer: vr });
  r = await call("POST", `/api/vr/commands/${r.body.commands[0].id}/result`, { bearer: vr, body: { status: "APPLIED", appliedConfig: { exposureStage: 6, distanceFromPool: 0, waterDepth: 0.25, notAKey: 1 } } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  r = await call("GET", `/api/sessions/${state.sessionId}`, { cookie: state.therapist });
  assert.equal(r.body.session.sceneConfig.waterDepth, 0.25, "config follows the applied configuration");
  assert.equal(r.body.session.sceneConfig.notAKey, undefined, "unknown keys are ignored");

  // Patient-side changes (here an exit lowers the stage) are reported as parameter.applied and update the config.
  r = await call("POST", "/api/vr/telemetry", { bearer: vr, body: { events: [
    { type: "patient.stop_requested", data: { signal: "emergency_exit" } },
    { type: "parameter.applied", data: { reason: "emergency_exit", exposureStage: 1, distanceFromPool: 4.5, waterDepth: 0 } },
    { type: "suds.reported", data: { value: 60, context: "stage_change", stage: 1 } },
    { type: "stage.summary", data: { stage: 6, seconds: 240, sudsFirst: 70, sudsPeak: 80, sudsLast: 40 } },
    { type: "cybersickness.reported", data: { level: 1 } },
  ] } });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  r = await call("GET", `/api/sessions/${state.sessionId}`, { cookie: state.therapist });
  assert.equal(r.body.session.sceneConfig.exposureStage, 1);
  assert.equal(r.body.session.sceneConfig.waterDepth, 0);
  r = await call("POST", "/api/vr/telemetry", { bearer: vr, body: { events: [{ type: "parameter.applied", data: { waterDepth: 9 } }] } });
  assert.equal(r.status, 202);
  r = await call("GET", `/api/sessions/${state.sessionId}`, { cookie: state.therapist });
  assert.equal(r.body.session.sceneConfig.waterDepth, 0, "invalid applied values don't change the stored config");

  r = await call("GET", `/api/sessions/${state.sessionId}/events`, { cookie: state.therapist });
  const types = r.body.events.map((e: any) => e.type);
  for (const t of ["session.started", "vr.connected", "vr.scene.loaded", "command.approved", "command.applied", "vr.suds.reported", "vr.stage.summary", "vr.cybersickness.reported"]) assert.ok(types.includes(t), `missing ${t}`);
  state.vr = vr;
});

test("completing a session ends the VR link and shares the summary only when chosen", async () => {
  let r = await call("POST", `/api/sessions/${state.sessionId}/complete`, { cookie: state.therapist, body: { anxietyPeak: 8, anxietyAfter: 4, notes: "Private note", realWaterTest: "Stood at the edge of a real pool for 5 minutes", nextStep: "REPEAT", summaryShared: true } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.session.status, "COMPLETED");
  assert.equal((await call("POST", "/api/vr/heartbeat", { bearer: state.vr, body: {} })).status, 401, "VR token revoked");
  r = await call("GET", `/api/sessions/${state.sessionId}`, { cookie: state.patient });
  assert.equal(r.body.session.summary.anxietyBefore, 7);
  assert.equal(r.body.session.summary.anxietyAfter, 4);
  assert.equal(r.body.session.notes, undefined);
  assert.equal(r.body.session.realWaterTest, undefined, "the real-water test result is private to the therapist");
  r = await call("GET", "/api/dashboard", { cookie: state.patient });
  assert.equal(r.body.progress.completedSessions, 1);
  assert.equal(r.body.progress.latestAnxietyChange, -3);
  r = await call("GET", "/api/notifications", { cookie: state.patient });
  assert.ok(r.body.unread >= 3);
  assert.equal((await call("POST", "/api/notifications/read-all", { cookie: state.patient })).status, 200);
  assert.equal((await call("GET", "/api/notifications", { cookie: state.patient })).body.unread, 0);
});

test("patients can cancel scheduled sessions and remove a therapist's access", async () => {
  let r = await call("POST", "/api/sessions", { cookie: state.therapist, body: { patientId: state.patientId, sceneId: state.aqua.id, scheduledAt: new Date(Date.now() + 86400_000).toISOString() } });
  assert.equal(r.status, 201);
  const second = r.body.session.id;
  r = await call("POST", "/api/sessions", { cookie: state.therapist, body: { patientId: state.patientId, scheduledAt: new Date(Date.now() + 2 * 86400_000).toISOString() } });
  const third = r.body.session.id;
  assert.equal((await call("POST", `/api/sessions/${second}/cancel`, { cookie: state.patient, body: { reason: "Travelling" } })).status, 200);
  const links = await call("GET", "/api/patient/therapists", { cookie: state.patient });
  assert.equal((await call("DELETE", `/api/patient/therapists/${links.body.therapists[0].linkId}`, { cookie: state.patient })).status, 200);
  assert.equal((await call("GET", `/api/therapist/patients/${state.patientId}`, { cookie: state.therapist })).status, 404);
  assert.equal((await call("GET", `/api/sessions/${third}`, { cookie: state.therapist })).status, 404);
  r = await call("GET", `/api/sessions/${third}`, { cookie: state.patient });
  assert.equal(r.body.session.status, "CANCELLED", "upcoming sessions are cancelled when access ends");
});

test("profile edits, password change, contact form and logout", async () => {
  let r = await call("PATCH", "/api/profile", { cookie: state.patient, body: { phone: "+20 100 123 4567", shareDataWithTherapist: false } });
  assert.equal(r.status, 200);
  assert.equal(r.body.patient.shareDataWithTherapist, false);
  r = await call("PATCH", "/api/profile", { cookie: state.patient, body: { phone: "abc" } });
  assert.equal(r.status, 400);
  r = await call("POST", "/api/contact", { body: { name: "Visitor", email: "v@example.com", topic: "General question", message: "Hello, how do I start?" } });
  assert.equal(r.status, 201);
  r = await call("POST", "/api/auth/change-password", { cookie: state.patient, body: { currentPassword: "wrong", newPassword: "NewPassw0rd!" } });
  assert.equal(r.status, 400);
  r = await call("POST", "/api/auth/change-password", { cookie: state.patient, body: { currentPassword: "Passw0rd!", newPassword: "NewPassw0rd!" } });
  assert.equal(r.status, 200);
  assert.equal((await call("GET", "/api/auth/me", { cookie: state.patient })).status, 401, "old sessions are signed out");
  const fresh = r.cookie!;
  assert.equal((await call("GET", "/api/auth/me", { cookie: fresh })).status, 200);
  r = await call("POST", "/api/auth/logout", { cookie: fresh });
  assert.equal(r.status, 200);
  assert.equal((await call("GET", "/api/auth/me", { cookie: fresh })).status, 401, "logout invalidates the session");
});
