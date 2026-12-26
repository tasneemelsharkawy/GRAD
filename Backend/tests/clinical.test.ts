/* API tests for approvals, stage gates, reports, homework, isolation, audit, retention and shared messaging. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createServer } from "node:net";
import { spawn, type ChildProcess } from "node:child_process";

if (!process.env.TEST_DATABASE_URL) throw new Error("Set TEST_DATABASE_URL to an empty test database to run the API tests.");
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.JWT_SECRET ||= "test-secret";
process.env.NODE_ENV = "test";

const { default: app } = await import("../src/app.js");
const { prisma } = await import("../src/lib/prisma.js");
const { syncSceneCatalog } = await import("../src/services/scenes.js");
const { startSessionHub, stopSessionHub } = await import("../src/services/sessionHub.js");
const { flagUnconfirmedCommands } = await import("../src/services/commands.js");
const { flagUnfinishedSessions } = await import("../src/services/unfinished.js");
const { runRetention } = await import("../src/services/retention.js");
const { hashPassword } = await import("../src/utils/password.js");
const { Prisma } = await import("../src/generated/prisma/client.js");

let server: Server;
let second: ChildProcess;
let base = "";
let otherBase = "";
type Who = { id: string; cookie: string };
const u = {} as Record<"doc" | "otherDoc" | "pat" | "otherPat" | "admin", Who>;
const s: Record<string, any> = {};
// A time of its own for every session: nobody can be booked twice for the same time.
let slots = 0;
const nextSlot = () => new Date(Date.now() + 3600_000 + slots++ * 30 * 60_000).toISOString();

async function call(method: string, path: string, opts: { body?: unknown; as?: Who; bearer?: string } = {}) {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.as) headers.Cookie = opts.as.cookie;
  if (opts.bearer) headers.Authorization = `Bearer ${opts.bearer}`;
  const response = await fetch(base + path, { method, headers, ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}) });
  const text = await response.text();
  let body: any = text;
  try { body = JSON.parse(text); } catch { /* not JSON */ }
  return { status: response.status, body, cookie: response.headers.get("set-cookie")?.split(";")[0] };
}
const ok = (r: { status: number; body: any }, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.body)); return r.body; };
async function until(check: () => Promise<boolean> | boolean, what: string, ms = 20_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await check()) return; await new Promise((r) => setTimeout(r, 100)); }
  throw new Error(`Timed out waiting for ${what}`);
}

before(async () => {
  await prisma.$executeRawUnsafe(`TRUNCATE "FeatureFlag","AuditLog","RetentionRun","Notification","ContactMessage","SceneCommand","SessionEvent","TherapySession","Scene","TherapistPatientLink","PatientProfile","TherapistProfileReview","TherapistDocument","TherapistQualification","TherapistProfile","EmailVerificationToken","PasswordResetToken","User" CASCADE`);
  await syncSceneCatalog();
  await startSessionHub();
  await new Promise<void>((resolve) => { server = app.listen(0, () => resolve()); });
  const port = (server.address() as AddressInfo).port;
  base = `http://127.0.0.1:${port}`;
  // A second, separate API process on the same database.
  const free = await new Promise<number>((resolve) => { const probe = createServer().listen(0, () => { const { port: p } = probe.address() as AddressInfo; probe.close(() => resolve(p)); }); });
  otherBase = `http://127.0.0.1:${free}`;
  second = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], { env: { ...process.env, PORT: String(free) }, stdio: "ignore" });
  const passwordHash = await hashPassword("Passw0rd!");
  for (const [key, role] of [["doc", "THERAPIST"], ["otherDoc", "THERAPIST"], ["pat", "PATIENT"], ["otherPat", "PATIENT"], ["admin", "ADMIN"]] as const) {
    const user = await prisma.user.create({ data: {
      email: `${key}@example.com`.toLowerCase(), passwordHash, firstName: key, lastName: "Test", role, accountStatus: "ACTIVE", emailVerifiedAt: new Date(),
      ...(role === "THERAPIST" ? { therapistProfile: { create: { verificationStatus: "APPROVED" } } } : {}), ...(role === "PATIENT" ? { patientProfile: { create: { patientCode: key === "pat" ? "111111111" : "222222222" } } } : {}),
    } });
    const r = await call("POST", "/api/auth/login", { body: { email: user.email, password: "Passw0rd!" } });
    u[key] = { id: user.id, cookie: r.cookie! };
  }
  await prisma.therapistPatientLink.createMany({ data: [
    { therapistId: u.doc.id, patientId: u.pat.id, status: "ACTIVE", respondedAt: new Date() }, { therapistId: u.otherDoc.id, patientId: u.otherPat.id, status: "ACTIVE", respondedAt: new Date() },
  ] });
  s.pool = (await prisma.scene.findUniqueOrThrow({ where: { slug: "aquaphobia-poolside" } })).id;
  await until(() => fetch(otherBase).then((r) => r.ok, () => false), "the second API instance", 30_000);
});
after(async () => { second?.kill(); server.close(); await stopSessionHub(); await prisma.$disconnect(); });

async function schedule(stage = 1) {
  const r = await call("POST", "/api/sessions", { as: u.doc, body: { patientId: u.pat.id, sceneId: s.pool, scheduledAt: nextSlot(), sceneConfig: { exposureStage: stage } } });
  const id = ok(r, 201).session.id as string;
  ok(await call("PATCH", `/api/sessions/${id}`, { as: u.doc, body: { checklist: { consent: true, healthScreening: true, stopSignal: true }, anxietyBefore: 6 } }));
  return id;
}
async function pair(id: string, body?: unknown) {
  const { pairingCode } = ok(await call("POST", `/api/sessions/${id}/vr/pairing`, { as: u.doc, ...(body ? { body } : {}) }), 201);
  return ok(await call("POST", "/api/vr/connect", { body: { pairingCode, deviceName: "Quest" } })).token as string;
}
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const telemetry = (stage: number) => [
  { type: "scene.started", occurredAt: ago(400_000), data: { stage } }, { type: "suds.reported", occurredAt: ago(300_000), data: { suds: 60, stage } },
  { type: "suds.reported", occurredAt: ago(100_000), data: { suds: 20, stage } }, { type: "stage.summary", occurredAt: ago(90_000), data: { stage, seconds: 300, sudsFirst: 60, sudsPeak: 60, sudsLast: 20 } },
];

test("gate: a first plan above level 1 needs a reason, at pairing and at the start", async () => {
  const id = await schedule(3);
  let r = await call("POST", `/api/sessions/${id}/vr/pairing`, { as: u.doc });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, "STAGE_GATE_BLOCKED");
  assert.equal(r.body.errors.maxAllowedLevel, 1);
  r = await call("POST", `/api/sessions/${id}/start`, { as: u.doc });
  assert.equal(r.body.code, "STAGE_GATE_BLOCKED");
  r = await call("POST", `/api/sessions/${id}/start`, { as: u.doc, body: { overrideReason: "short" } });
  assert.equal(r.status, 400, "a reason must say something");
  assert.equal(await prisma.auditLog.count({ where: { action: "gate.overridden" } }), 0);
  const token = await pair(id, { overrideReason: "The patient already did this at a real pool" });
  ok(await call("POST", `/api/sessions/${id}/start`, { as: u.doc }));
  const entry = await prisma.auditLog.findFirstOrThrow({ where: { action: "gate.overridden", entityId: id } });
  assert.equal(entry.reason, "The patient already did this at a real pool");
  assert.equal(entry.actorId, u.doc.id);
  // A stop request takes earlier permission away; easing stays free.
  ok(await call("POST", "/api/vr/telemetry", { bearer: token, body: { events: [{ type: "patient.stop_requested", occurredAt: ago(0), data: { stage: 3, method: "button" } }] } }), 202);
  for (const changes of [{ exposureStage: 4 }, { waterDepth: 1.2 }]) {
    r = await call("POST", `/api/sessions/${id}/commands`, { as: u.doc, body: { changes } });
    assert.equal(r.body.code, "STAGE_GATE_BLOCKED", "a single setting can't get around the stage either");
  }
  ok(await call("POST", `/api/sessions/${id}/commands`, { as: u.doc, body: { changes: { exposureStage: 1, distanceFromPool: 9 } } }), 201);
  ok(await call("DELETE", `/api/sessions/${id}/vr`, { as: u.doc }));
  ok(await call("POST", `/api/sessions/${id}/complete`, { as: u.doc, body: {} }));
});

test("AI changes need the therapist, in the API and in the database", async () => {
  const id = await schedule();
  await pair(id);
  ok(await call("POST", `/api/sessions/${id}/start`, { as: u.doc }));
  const risky = await prisma.sceneCommand.create({ data: { sessionId: id, createdById: u.doc.id, origin: "AI_ASSISTANT", instruction: "test", changes: [{ parameter: "exposureStage", value: 8, previous: 1 }], status: "PROPOSED" } });
  await assert.rejects(prisma.sceneCommand.update({ where: { id: risky.id }, data: { status: "APPROVED" } }), /SceneCommand_ai_needs_approval/, "the database refuses an AI change nobody approved");
  const url = `/api/sessions/${id}/commands/${risky.id}`;
  assert.equal((await call("POST", `${url}/approve`, { as: u.doc })).body.code, "STAGE_GATE_BLOCKED", "approving does not skip the gate");
  assert.equal((await call("POST", `${url}/approve`, { as: u.otherDoc })).status, 404);
  assert.equal((await call("POST", `${url}/approve`, { as: u.pat })).status, 403);
  const r = await call("POST", `${url}/modify`, { as: u.doc, body: { changes: { waterMovement: 10 } } });
  assert.deepEqual(ok(r).command.changes, [{ parameter: "waterMovement", value: 10, previous: 25 }]);
  assert.equal((await prisma.sceneCommand.findUniqueOrThrow({ where: { id: risky.id } })).approvedById, u.doc.id);
  assert.equal((await call("POST", `${url}/reject`, { as: u.doc })).status, 404, "decided once");
  const log = await prisma.auditLog.findFirstOrThrow({ where: { action: "command.modified" } });
  assert.equal((log.metadata as any).proposed[0].value, 8, "the original proposal stays in the log");
  ok(await call("POST", `/api/sessions/${id}/complete`, { as: u.doc, body: {} }));
});

test("telemetry: repeated batches are stored once, late batches still count, and nothing else is accepted late", async () => {
  const id = await schedule();
  const token = await pair(id);
  ok(await call("POST", `/api/sessions/${id}/start`, { as: u.doc }));
  const events = telemetry(1);
  const send = (list: object[]) => call("POST", "/api/vr/telemetry", { bearer: token, body: { events: list } });
  assert.equal(ok(await send(events.slice(0, 2)), 202).duplicates, 0);
  assert.equal(ok(await send(events.slice(0, 2)), 202).duplicates, 2);
  ok(await call("POST", `/api/sessions/${id}/complete`, { as: u.doc, body: { anxietyAfter: 3, observation: "CALM", notes: "SECRET-NOTE about family", realWaterTest: "SECRET-TEST" } }));
  assert.equal((await call("POST", "/api/vr/heartbeat", { bearer: token, body: {} })).status, 401);
  assert.equal((await call("GET", "/api/vr/commands", { bearer: token })).status, 401);
  ok(await send([...events.slice(2), { type: "parameter.applied", occurredAt: ago(0), data: { waterDepth: 1 } }]), 202);
  const row = await prisma.therapySession.findUniqueOrThrow({ where: { id } });
  assert.equal((row.exposureSummary as any).levels[0].seconds, 300, "results include the late batch");
  assert.equal((row.sceneConfig as any).waterDepth, 0, "late events never change the settings");
  await prisma.therapySession.update({ where: { id }, data: { endedAt: new Date(Date.now() - 3600_000) } });
  assert.equal((await send(events)).status, 401, "the window closes");
  await prisma.therapySession.update({ where: { id }, data: { endedAt: new Date() } });
  s.first = id;
});

test("report: drafted from telemetry without private notes; edited and approved by the therapist only", async () => {
  const url = `/api/sessions/${s.first}/report`;
  let { report } = ok(await call("GET", url, { as: u.doc }));
  assert.equal(report.status, "DRAFT");
  assert.match(report.sections.stages, /Level 1: 5:00/);
  assert.doesNotMatch(JSON.stringify(report), /SECRET/, "private notes never reach a report");
  for (const as of [u.pat, u.otherDoc, u.admin]) assert.ok([403, 404].includes((await call("GET", url, { as })).status));
  report = ok(await call("POST", url, { as: u.doc, body: { language: "ar" } }), 201).report;
  assert.match(report.sections.overview, /[\u0600-\u06FF]/);
  const sections = { ...report.sections, responses: "Edited by the therapist" };
  ok(await call("PATCH", url, { as: u.doc, body: { sections } }));
  assert.equal(ok(await call("POST", `${url}/approve`, { as: u.doc, body: { sections } })).report.status, "APPROVED");
  assert.equal((await call("PATCH", url, { as: u.doc, body: { sections } })).body.code, "REPORT_APPROVED");
  assert.equal((await call("POST", url, { as: u.doc, body: {} })).body.code, "REPORT_APPROVED");
});

test("recommendations wait for a decision; approved ones become a plan", async () => {
  const pending = async () => ok(await call("GET", "/api/therapist/approvals", { as: u.doc })).recommendations.find((r: any) => r.sourceSession.id === s.first);
  const decide = (id: string, body: object, as = u.doc) => call("POST", `/api/therapist/recommendations/${id}/decision`, { as, body });
  const rec = await pending();
  assert.equal(rec.direction, "ADVANCE");
  assert.equal(rec.proposedLevel, 2);
  assert.ok(rec.changes.every((c: any) => c.reason.text));
  const book = (recommendationId: string) => call("POST", "/api/sessions", { as: u.doc, body: { patientId: u.pat.id, scheduledAt: nextSlot(), recommendationId } });
  assert.equal((await book(rec.id)).body.code, "NOT_APPROVED");
  assert.equal((await decide(rec.id, { decision: "approve" }, u.otherDoc)).status, 404);
  assert.equal((await decide(rec.id, { decision: "approve" }, u.pat)).status, 403);
  // Feedback from the patient replaces the open recommendation.
  ok(await call("POST", `/api/sessions/${s.first}/feedback`, { as: u.pat, body: { pace: "SLOWER", note: "Too fast" } }));
  const held = await pending();
  assert.notEqual(held.id, rec.id);
  assert.equal(held.direction, "HOLD");
  assert.equal((await decide(rec.id, { decision: "approve" })).body.code, "ALREADY_DECIDED");
  assert.equal((await decide(held.id, { decision: "modify", changes: { exposureStage: 5 } })).body.code, "STAGE_GATE_BLOCKED", "a modification can't jump the gate either");
  const both = await Promise.all([decide(held.id, { decision: "reject", note: "Discussed" }), decide(held.id, { decision: "reject" })]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409], "only one decision counts");
  const fresh = ok(await call("POST", `/api/therapist/patients/${u.pat.id}/recommendations`, { as: u.doc, body: { sceneId: s.pool } }), 201).recommendation;
  assert.equal(fresh.approvedLevel, null, "nothing is approved yet");
  assert.notEqual(fresh.proposedLevel, 2, "the therapist's version has another level than the proposal");
  const modified = ok(await decide(fresh.id, { decision: "modify", changes: { exposureStage: 2, waterMovement: 15 } })).recommendation;
  assert.equal(modified.approvedLevel, 2);
  const progress = ok(await call("GET", `/api/therapist/patients/${u.pat.id}/progress`, { as: u.doc }));
  assert.equal(progress.timeline.find((e: any) => e.kind === "recommendation.modified" && e.id === fresh.id).params.level, 2, "the timeline shows the approved level");
  const session = ok(await book(fresh.id), 201).session;
  assert.equal(session.sceneConfig.exposureStage, 2);
  assert.equal(session.sceneConfig.waterMovement, 15);
  assert.equal((await book(fresh.id)).body.code, "ALREADY_APPLIED");
  await assert.rejects(prisma.exposureRecommendation.create({ data: { therapistId: u.doc.id, patientId: u.pat.id, sceneId: s.pool, status: "APPROVED", engine: "x", direction: "HOLD", currentLevel: 1, proposedLevel: 1, changes: [], factors: [] } }), /decision_needs_therapist/);
});

test("personal gate rules decide what is open, and changes are logged", async () => {
  const url = `/api/therapist/patients/${u.pat.id}`;
  const gate = async () => ok(await call("GET", `${url}/gate?sceneId=${s.pool}&level=2`, { as: u.doc })).gate;
  assert.equal((await gate()).allowed, true);
  const rule = { maxEndSuds: 15, maxPeakSuds: 80, minStageSeconds: 180, minSuccessfulVisits: 1, maxStopRequests: 0, maxLevelJump: 1, levelCeiling: null };
  assert.equal((await call("PUT", `${url}/gate-rule`, { as: u.otherDoc, body: rule })).status, 404);
  assert.equal(ok(await call("PUT", `${url}/gate-rule`, { as: u.doc, body: { ...rule, reason: "Needs more time" } })).rule.maxEndSuds, 15);
  assert.equal((await gate()).allowed, false, "distress ended at 20, above the new limit of 15");
  const { decisions } = ok(await call("GET", `${url}/decisions`, { as: u.doc }));
  for (const action of ["gate.overridden", "gate.rule_changed", "recommendation.modified", "recommendation.rejected", "command.modified", "report.approved"]) assert.ok(decisions.some((d: any) => d.action === action), action);
});

test("homework: assigned, done by its patient, and visible in the progress", async () => {
  const task = { category: "REAL_WORLD", title: "Stand next to a pool", instructions: "Go with a friend and stay for ten minutes.", dueAt: new Date(Date.now() + 86400_000).toISOString() };
  const assign = (patientId: string, body: object) => call("POST", `/api/therapist/patients/${patientId}/homework`, { as: u.doc, body });
  assert.equal((await assign(u.otherPat.id, task)).status, 404, "not this therapist's patient");
  assert.equal((await assign(u.pat.id, { ...task, dueAt: "2020-01-01T00:00:00Z" })).status, 400);
  const id = ok(await assign(u.pat.id, task), 201).task.id;
  const own = `/api/patient/homework/${id}`;
  assert.equal(ok(await call("GET", "/api/patient/homework", { as: u.pat })).tasks.length, 1);
  assert.equal(ok(await call("GET", "/api/patient/homework", { as: u.otherPat })).tasks.length, 0);
  assert.equal((await call("GET", own, { as: u.otherPat })).status, 404);
  assert.equal((await call("POST", `${own}/complete`, { as: u.pat, body: { postSuds: 10 } })).status, 409, "it has to be started first");
  assert.equal((await call("POST", `${own}/start`, { as: u.pat, body: { preSuds: 101 } })).status, 400);
  ok(await call("POST", `${own}/start`, { as: u.pat, body: { preSuds: 70, expectation: "I will panic" } }));
  assert.equal((await call("PATCH", `/api/therapist/homework/${id}`, { as: u.doc, body: { title: "Changed" } })).status, 409);
  ok(await call("POST", `${own}/complete`, { as: u.pat, body: { postSuds: 30, actualOutcome: "I was fine" } }));
  const p = ok(await call("GET", `/api/therapist/patients/${u.pat.id}/progress`, { as: u.doc }));
  assert.equal(p.homework[0].postSuds, 30);
  assert.equal(p.snapshot.homeworkAverageChange, -40);
  assert.ok(p.timeline.some((t: any) => t.kind === "homework.completed"));
  assert.ok(p.scenes[0].levels.length > 0 && p.weekly.length > 0);
  assert.doesNotMatch(JSON.stringify(p), /SECRET/);
  const d = ok(await call("GET", "/api/dashboard", { as: u.doc }));
  assert.equal(d.patientProgress[0].homeworkDone, 1);
  assert.equal(typeof d.approvals.total, "number");
});

test("isolation: no other therapist, patient or administrator reaches a patient's clinical data", async () => {
  const patient = `/api/therapist/patients/${u.pat.id}`, session = `/api/sessions/${s.first}`;
  for (const path of [patient, `${patient}/progress`, `${patient}/decisions`, `${patient}/gate?sceneId=${s.pool}&level=1`, session, `${session}/events`, `${session}/stream`, `${session}/report`, `${session}/commands`]) {
    assert.equal((await call("GET", path, { as: u.otherDoc })).status, 404, path);
    for (const as of [u.otherPat, u.admin]) assert.ok([403, 404].includes((await call("GET", path, { as })).status), path);
    assert.equal((await call("GET", path)).status, 401, path);
  }
  assert.equal((await call("POST", `${session}/feedback`, { as: u.otherPat, body: { pace: "SAME" } })).status, 404);
  for (const as of [u.doc, u.pat]) for (const path of ["/api/admin/audit", "/api/admin/retention"]) assert.equal((await call("GET", path, { as })).status, 403);
});

test("audit: administrators see who did what, not clinical reasons; nobody can change it", async () => {
  const { entries } = ok(await call("GET", "/api/admin/audit?group=gate", { as: u.admin }));
  assert.ok(entries.length >= 2);
  assert.ok(entries.every((e: any) => e.reason === undefined && e.metadata === undefined));
  assert.equal(entries[0].actorName, "doc Test");
  await assert.rejects(prisma.auditLog.updateMany({ data: { action: "x" } }), /append-only/);
  await assert.rejects(prisma.auditLog.deleteMany({}), /append-only/);
  assert.ok(await prisma.auditLog.count({ where: { action: "progress.viewed", patientId: u.pat.id } }));
});

test("a stop request closes its level again and cancels increases that are still waiting", async () => {
  const id = await schedule();
  ok(await call("PUT", `/api/therapist/patients/${u.pat.id}/gate-rule`, { as: u.doc, body: { maxEndSuds: 30, maxPeakSuds: 80, minStageSeconds: 180, minSuccessfulVisits: 1, maxStopRequests: 0, maxLevelJump: 2, levelCeiling: null } }));
  const token = await pair(id);
  ok(await call("POST", `/api/sessions/${id}/start`, { as: u.doc }));
  const send = (changes: unknown, overrideReason?: string) => call("POST", `/api/sessions/${id}/commands`, { as: u.doc, body: { changes, ...(overrideReason ? { overrideReason } : {}) } });
  const report = (events: unknown[]) => call("POST", "/api/vr/telemetry", { bearer: token, body: { events } });
  const fetchCommands = async () => ok(await call("GET", "/api/vr/commands", { bearer: token })).commands as { id: string }[];
  ok(await report(telemetry(1)), 202);
  const up = ok(await send({ exposureStage: 2 }), 201).command;
  assert.equal((await fetchCommands()).length, 1);
  ok(await call("POST", `/api/vr/commands/${up.id}/result`, { bearer: token, body: { status: "APPLIED" } }));
  // The therapist raises and eases something, and the patient stops before the headset asks for the changes.
  const waiting = ok(await send({ exposureStage: 3 }, "Agreed with the patient beforehand"), 201).command;
  const easing = ok(await send({ waterMovement: 0 }), 201).command;
  ok(await report([{ type: "patient.stop_requested", occurredAt: ago(0), data: { stage: 2, method: "hold_menu", emergencyExit: true } }, { type: "parameter.applied", occurredAt: ago(0), data: { exposureStage: 1, reason: "patient_exit" } }]), 202);
  assert.equal((await prisma.sceneCommand.findUniqueOrThrow({ where: { id: waiting.id } })).status, "EXPIRED");
  assert.deepEqual((await fetchCommands()).map((c) => c.id), [easing.id], "only the easing change still reaches the headset");
  const again = await send({ exposureStage: 2 });
  assert.equal(again.body.code, "STAGE_GATE_BLOCKED", "level 1 went well, but the patient just stopped at level 2");
  assert.equal(again.body.errors.maxAllowedLevel, 1);
  ok(await send({ exposureStage: 2 }, "The patient asked to try again"), 201);
  ok(await call("POST", `/api/sessions/${id}/cancel`, { as: u.doc, body: {} }).then((r) => r.status === 200 ? r : call("POST", `/api/sessions/${id}/complete`, { as: u.doc, body: {} })));
});

test("lost commands: easing is handed over again, an increase never is, and silence becomes visible", async () => {
  const id = await schedule();
  const token = await pair(id);
  ok(await call("POST", `/api/sessions/${id}/start`, { as: u.doc }));
  const send = async (changes: unknown) => ok(await call("POST", `/api/sessions/${id}/commands`, { as: u.doc, body: { changes, overrideReason: "Agreed with the patient beforehand" } }), 201).command.id as string;
  const fetchCommands = async () => (ok(await call("GET", "/api/vr/commands", { bearer: token })).commands as { id: string }[]).map((c) => c.id);
  const older = (ids: string[], seconds: number) => prisma.sceneCommand.updateMany({ where: { id: { in: ids } }, data: { deliveredAt: new Date(Date.now() - seconds * 1000) } });
  const status = async (command: string) => (await prisma.sceneCommand.findUniqueOrThrow({ where: { id: command } })).status;

  const pause = await send({ pauseExposure: true });
  const raise = await send({ exposureStage: 2 });
  assert.deepEqual(await fetchCommands(), [pause, raise]);
  assert.deepEqual(await fetchCommands(), [], "not before the headset had time to answer");
  await older([pause, raise], 6);
  assert.deepEqual(await fetchCommands(), [pause], "the pause is handed over again, the increase is not");
  await older([raise], 13);
  await flagUnconfirmedCommands();
  assert.equal(await status(raise), "UNCONFIRMED");
  assert.equal(await status(pause), "DELIVERED", "it was just sent again");
  assert.ok(await prisma.sessionEvent.count({ where: { sessionId: id, type: "command.unconfirmed" } }));
  // A result that arrives late still counts.
  ok(await call("POST", `/api/vr/commands/${raise}/result`, { bearer: token, body: { status: "FAILED", message: "Paused" } }));
  assert.equal(await status(raise), "FAILED");

  // Resuming raises the exposure, so it isn't repeated; and it makes the older pause obsolete.
  const resume = await send({ pauseExposure: false });
  assert.deepEqual(await fetchCommands(), [resume]);
  await older([pause, resume], 6);
  assert.deepEqual(await fetchCommands(), []);

  // At most three times.
  const calm = await send({ waterMovement: 0 });
  for (let i = 0; i < 3; i++) { assert.deepEqual(await fetchCommands(), [calm]); await older([calm], 6); }
  assert.deepEqual(await fetchCommands(), []);
  ok(await call("POST", `/api/sessions/${id}/complete`, { as: u.doc, body: {} }));
  assert.equal(await status(calm), "EXPIRED");
});

test("a session that was never closed is flagged once, and ends when its headset was last seen", async () => {
  const id = await schedule();
  const token = await pair(id);
  ok(await call("POST", `/api/sessions/${id}/start`, { as: u.doc }));
  ok(await call("POST", "/api/vr/telemetry", { bearer: token, body: { events: telemetry(1) } }), 202);
  await flagUnfinishedSessions();
  const flagged = async () => ok(await call("GET", "/api/dashboard", { as: u.doc })).unfinished.some((x: any) => x.id === id);
  assert.equal(await flagged(), false, "a running session is left alone");
  const back = 3 * 3600_000;
  await prisma.therapySession.update({ where: { id }, data: { startedAt: new Date(Date.now() - back), vrLastSeenAt: new Date(Date.now() - back + 900_000) } });
  await prisma.sessionEvent.updateMany({ where: { sessionId: id }, data: { createdAt: new Date(Date.now() - back + 900_000) } });
  await flagUnfinishedSessions();
  await flagUnfinishedSessions();
  assert.equal(await flagged(), true);
  assert.equal(await prisma.notification.count({ where: { userId: u.doc.id, type: "session.unfinished" } }), 1);
  // Its headset comes back: the session is running after all.
  ok(await call("POST", "/api/vr/heartbeat", { bearer: token, body: { state: "RUNNING" } }));
  assert.equal(await flagged(), false);
  await prisma.sessionEvent.updateMany({ where: { sessionId: id }, data: { createdAt: new Date(Date.now() - back + 900_000) } });
  await prisma.therapySession.update({ where: { id }, data: { needsReviewAt: new Date() } });
  const done = ok(await call("POST", `/api/sessions/${id}/complete`, { as: u.doc, body: {} })).session;
  assert.equal(done.durationMinutes, 15);
  assert.equal(done.needsReview, false);
});

test("a scene the headset doesn't have can't be planned", async () => {
  const scenes = ok(await call("GET", "/api/scenes")).scenes as { id: string; slug: string; headsetAvailable: boolean }[];
  assert.deepEqual(scenes.filter((x) => !x.headsetAvailable).map((x) => x.slug), ["acrophobia-heights"]);
  const heights = scenes.find((x) => !x.headsetAvailable)!.id;
  const planned = await call("POST", "/api/sessions", { as: u.doc, body: { patientId: u.pat.id, sceneId: heights, scheduledAt: nextSlot() } });
  assert.equal(planned.body.code, "SCENE_NOT_IN_HEADSET");
  const id = await schedule();
  assert.equal((await call("PATCH", `/api/sessions/${id}`, { as: u.doc, body: { sceneId: heights } })).body.code, "SCENE_NOT_IN_HEADSET");
  // Planned before the scene was marked.
  await prisma.therapySession.update({ where: { id }, data: { sceneId: heights, sceneConfig: {} } });
  assert.equal((await call("POST", `/api/sessions/${id}/vr/pairing`, { as: u.doc })).body.code, "SCENE_NOT_IN_HEADSET");
  ok(await call("POST", `/api/sessions/${id}/cancel`, { as: u.doc, body: {} }));
});

test("messaging: an update from one API instance reaches a page on another; revoked access closes it", async () => {
  const id = await schedule();
  const stream = await fetch(`${otherBase}/api/sessions/${id}/stream`, { headers: { Cookie: u.doc.cookie } });
  assert.equal(stream.status, 200);
  let text = "";
  let closed = false;
  void (async () => { try { for await (const chunk of stream.body as any) text += Buffer.from(chunk).toString(); } catch { /* connection closed */ } closed = true; })();
  await until(() => text.includes("vr.status"), "the first message");
  const token = await pair(id);
  await until(() => text.includes('"CONNECTED"'), "the connection on the other instance");
  ok(await call("POST", "/api/vr/telemetry", { bearer: token, body: { events: [1, 2, 3].map((n) => ({ type: "suds.reported", occurredAt: new Date(Date.now() + n).toISOString(), data: { suds: 40 + n } })) } }), 202);
  await until(() => text.includes('"suds":43'), "telemetry");
  assert.ok(text.indexOf('"suds":41') < text.indexOf('"suds":42') && text.indexOf('"suds":42') < text.indexOf('"suds":43'), "in order");
  ok(await call("POST", "/api/vr/telemetry", { bearer: token, body: { events: [{ type: "error", data: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`k${i}`, "x".repeat(490)])) }] } }), 202);
  await until(() => text.includes("vr.error"), "an event too large for a notification");
  const { therapists } = ok(await call("GET", "/api/patient/therapists", { as: u.pat }));
  ok(await call("DELETE", `/api/patient/therapists/${therapists[0].linkId}`, { as: u.pat }));
  await until(() => closed, "the stream to close");
  assert.match(text, /access\.revoked/);
  assert.equal((await call("GET", `/api/sessions/${s.first}/events`, { as: u.doc })).status, 404, "history is closed too");
  assert.equal(ok(await call("GET", "/api/therapist/approvals", { as: u.doc })).recommendations.length, 0);
});

test("retention: raw telemetry goes, results stay, and the audit log ages out", async () => {
  await prisma.therapySession.update({ where: { id: s.first }, data: { endedAt: new Date(Date.now() - 400 * 86400_000), exposureSummary: Prisma.DbNull } });
  await prisma.auditLog.create({ data: { actorRole: "SYSTEM", action: "test.old", createdAt: new Date(Date.now() - 2200 * 86400_000) } });
  const result = await runRetention();
  assert.ok((result!.run.deleted as any).telemetryEvents > 0);
  const row = await prisma.therapySession.findUniqueOrThrow({ where: { id: s.first }, include: { events: true } });
  assert.equal(row.events.length, 0);
  assert.equal((row.exposureSummary as any).peakSuds, 60, "results were computed before the events were deleted");
  assert.equal(await prisma.auditLog.count({ where: { action: "test.old" } }), 0);
  assert.ok((await prisma.sessionEvent.count()) > 0, "recent events stay");
  assert.equal(ok(await call("GET", "/api/admin/retention", { as: u.admin })).runs.length, 1);
});

test("scene suggestions: private profile, recorded choices, rejection until something changes", async () => {
  // An earlier test ended this access.
  await prisma.therapistPatientLink.updateMany({ where: { therapistId: u.doc.id, patientId: u.pat.id }, data: { status: "ACTIVE", endedAt: null } });
  const path = `/api/therapist/patients/${u.pat.id}`;
  const body = { fears: { pools: 60, openSea: 0, deepWater: 0, sharks: 70, heights: 90 }, triggers: ["CROWDS", "CROWDS"], motionSickness: "NONE", goal: "sharks", goalNote: "PRIVATE-GOAL" };
  for (const as of [u.otherDoc, u.pat, u.admin]) {
    for (const sub of ["fear-profile", "scene-suggestions"]) assert.ok([403, 404].includes((await call("GET", `${path}/${sub}`, { as })).status));
    assert.ok([403, 404].includes((await call("PUT", `${path}/fear-profile`, { as, body })).status));
  }
  assert.equal(ok(await call("GET", `${path}/fear-profile`, { as: u.doc })).profile, null);
  assert.equal((await call("PUT", `${path}/fear-profile`, { as: u.doc, body: { ...body, fears: { ...body.fears, pools: 101 } } })).status, 400);
  // Earlier tests in this file left sessions behind; a calm one last makes the starting point known.
  await prisma.therapySession.updateMany({ where: { patientId: u.pat.id }, data: { observation: null, feedbackPace: null } });
  await prisma.therapySession.create({ data: { therapistId: u.doc.id, patientId: u.pat.id, sceneId: s.pool, status: "COMPLETED", scheduledAt: new Date(), endedAt: new Date(), sceneConfig: { exposureStage: 1 }, telemetryPurgedAt: new Date() } });
  assert.deepEqual(ok(await call("PUT", `${path}/fear-profile`, { as: u.doc, body })).profile.triggers, ["CROWDS"]);

  const first = ok(await call("GET", `${path}/scene-suggestions`, { as: u.doc }));
  const slugs = first.suggestions.map((x: any) => x.scene.slug);
  assert.equal(slugs[0], "squalophobia-sharks");
  assert.ok(slugs.includes("aquaphobia-poolside"));
  assert.ok(first.heldBack.some((x: any) => x.scene.slug === "acrophobia-heights"));
  assert.ok(!JSON.stringify([first.suggestions, first.heldBack]).includes("PRIVATE-GOAL"));
  const sharks = first.suggestions[0].scene.id, sea = (await prisma.scene.findUniqueOrThrow({ where: { slug: "aquaphobia-sea" } })).id;

  const create = async (sceneId: string, shown: boolean) => ok(await call("POST", "/api/sessions", { as: u.doc, body: { patientId: u.pat.id, sceneId, scheduledAt: nextSlot(), ...(shown ? { suggestionsShown: true } : {}) } }), 201).session.id as string;
  const decision = (sessionId: string) => prisma.sceneSuggestionDecision.findFirst({ where: { sessionId } });
  assert.equal((await decision(await create(sharks, true)))?.decision, "ACCEPTED");
  assert.equal((await decision(await create(sea, true)))?.decision, "OTHER_SCENE");
  assert.equal(await decision(await create(sharks, false)), null);

  const reject = () => call("POST", `${path}/scene-suggestions/reject`, { as: u.doc, body: { sceneId: sharks, reason: "Not now" } });
  assert.ok(!ok(await reject()).suggestions.some((x: any) => x.scene.id === sharks));
  assert.equal((await reject()).body.code, "NOT_SUGGESTED");
  ok(await call("PUT", `${path}/fear-profile`, { as: u.doc, body }));
  assert.equal(ok(await call("GET", `${path}/scene-suggestions`, { as: u.doc })).suggestions[0].scene.id, sharks, "a changed profile brings it back");
  const log = ok(await call("GET", `${path}/decisions`, { as: u.doc })).decisions.map((d: any) => d.action);
  for (const action of ["suggestion.accepted", "suggestion.other_scene", "suggestion.rejected", "fear_profile.saved"]) assert.ok(log.includes(action), action);
  assert.equal(await prisma.auditLog.count({ where: { OR: [{ reason: { contains: "PRIVATE-GOAL" } }, { action: "fear_profile.saved", metadata: { not: Prisma.DbNull } }] } }), 0);
});
