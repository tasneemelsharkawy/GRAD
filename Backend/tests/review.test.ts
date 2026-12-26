/* What comes after a session: the safety review, help after a very high rating, the replay and the feature switches. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { ago, call, live, ok, prisma, s, setUp, tearDown, u } from "./helpers.js";

const { reviewFinishedSessions, safetyReasons } = await import("../src/services/safetyReview.js");
const { FLAGS, flagOn, setFlag } = await import("../src/services/flags.js");
const { syncSceneCatalog } = await import("../src/services/scenes.js");
const { crisisThreshold } = await import("../src/services/crisis.js");
const { getAssistantProvider } = await import("../src/services/assistant/index.js");

before(setUp);
after(tearDown);

let n = 0;
const send = (token: string, ...events: { type: string; data?: object; occurredAt?: string }[]) => call("POST", "/api/vr/telemetry", { bearer: token, body: { events: events.map((e) => ({ eventId: `review-${++n}-${"x".repeat(6)}`, ...e })) } });
const rating = (suds: number, occurredAt = new Date().toISOString()) => ({ type: "suds.reported", occurredAt, data: { suds, stage: 1, context: "interval" } });
const finish = async (id: string) => ok(await call("POST", `/api/sessions/${id}/complete`, { as: u.doc, body: { anxietyAfter: 4 } }));
const flagsOf = async (as = u.doc) => ok(await call("GET", "/api/therapist/safety-flags", { as })).flags as any[];

test("safety review: each reason is found, and a quiet session has none", () => {
  const e = (type: string, payload: unknown = {}) => ({ type, payload });
  const codes = (events: { type: string; payload: unknown }[], endReason: string | null = null) => safetyReasons({ endReason }, events, 80).map((r) => r.code);
  assert.deepEqual(codes([e("vr.suds.reported", { suds: 80 }), e("vr.suds.reported", { suds: 20 })]), [], "at the limit is not above it");
  assert.deepEqual(codes([e("vr.suds.reported", { suds: 81 })]), ["PEAK_SUDS"]);
  assert.deepEqual(codes([e("vr.patient.stop_requested")]), ["STOP"]);
  assert.deepEqual(codes([], "KILL_SWITCH"), ["STOP"]);
  assert.deepEqual(codes([], "CONSENT_WITHDRAWN"), ["CONSENT"]);
  assert.deepEqual(codes([e("vr.connection_lost"), e("therapist.disconnected")]), ["DISCONNECT", "DISCONNECT"]);
});

test("safety review: a finished session is flagged once, shown to its therapist only, and closed by them", async () => {
  const quiet = await live(); await send(quiet.token, rating(30)); await finish(quiet.id);
  const hard = await live(); await send(hard.token, rating(85), { type: "patient.stop_requested", occurredAt: new Date().toISOString() });
  await reviewFinishedSessions();
  assert.equal((await flagsOf()).length, 0, "a running session is not reviewed");
  await finish(hard.id);
  // Connections lost after the end are normal: the headset was taken off.
  await prisma.sessionEvent.create({ data: { sessionId: hard.id, source: "SYSTEM", type: "vr.connection_lost", createdAt: new Date(Date.now() + 5000) } });
  await reviewFinishedSessions(); await reviewFinishedSessions();
  const flags = await flagsOf();
  assert.deepEqual(flags.map((f) => f.sessionId), [hard.id]);
  assert.deepEqual(flags[0].reasons.map((r: any) => r.code), ["PEAK_SUDS", "STOP"]);
  assert.deepEqual(flags[0].reasons[0].params, { peak: 85, limit: 80 });
  assert.equal(await prisma.notification.count({ where: { userId: u.doc.id, type: "safety.flagged" } }), 1);
  assert.equal(await prisma.auditLog.count({ where: { action: "safety.flagged", entityId: hard.id } }), 1);

  assert.deepEqual(await flagsOf(u.otherDoc), []);
  assert.equal((await call("GET", `/api/therapist/safety-flags?patientId=${u.pat.id}`, { as: u.otherDoc })).status, 404);
  assert.equal((await call("GET", "/api/therapist/safety-flags?patientId=nonsense", { as: u.doc })).status, 400);
  for (const as of [u.pat, u.admin]) assert.equal((await call("GET", "/api/therapist/safety-flags", { as })).status, 403);
  const path = `/api/therapist/safety-flags/${flags[0].id}/acknowledge`;
  assert.equal((await call("POST", path, { as: u.otherDoc, body: {} })).status, 404);
  assert.equal((await call("POST", path, { as: u.pat, body: {} })).status, 403);
  assert.equal((await call("POST", path, { as: u.doc, body: { hide: true } })).status, 400);
  ok(await call("POST", path, { as: u.doc, body: { note: "Talked about it by phone" } }));
  assert.equal((await flagsOf()).length, 0);
  assert.equal((await prisma.auditLog.findFirstOrThrow({ where: { action: "safety.reviewed" } })).reason, "Talked about it by phone");
});

test("safety review: a high rating that arrives late still flags the session", async () => {
  const { id, token } = await live(); await send(token, rating(40)); await finish(id);
  await reviewFinishedSessions(); assert.equal((await flagsOf()).length, 0);
  ok(await send(token, rating(88, ago(1000))), 202);
  await reviewFinishedSessions(); assert.deepEqual((await flagsOf()).map((f) => f.sessionId), [id]);
});

test("help: a very high rating shows the patient where to get help and tells the therapist, once", async () => {
  assert.equal(crisisThreshold(), 90);
  const { id, token } = await live();
  await send(token, rating(89));
  assert.equal(ok(await call("GET", "/api/patient/crisis", { as: u.pat })).notice, null);
  await send(token, rating(90)); await send(token, rating(97));
  const notice = ok(await call("GET", "/api/patient/crisis", { as: u.pat })).notice;
  assert.deepEqual(Object.keys(notice).sort(), ["createdAt", "id"], "no number and no verdict");
  const told = await prisma.notification.findMany({ where: { userId: u.doc.id, type: "crisis.high_rating" } });
  assert.equal(told.length, 1); assert.match(told[0]!.body, /not a diagnosis/);
  assert.equal(await prisma.auditLog.count({ where: { action: "crisis.help_shown", entityId: id } }), 1);

  assert.equal(ok(await call("GET", "/api/patient/crisis", { as: u.otherPat })).notice, null);
  assert.equal((await call("GET", "/api/patient/crisis", { as: u.doc })).status, 403);
  const path = `/api/patient/crisis/${notice.id}/dismiss`;
  assert.equal((await call("POST", path, { as: u.otherPat, body: {} })).status, 404);
  assert.equal((await call("POST", path, { as: u.doc, body: {} })).status, 403);
  assert.equal((await call("POST", path, { as: u.pat, body: { x: 1 } })).status, 400);
  ok(await call("POST", path, { as: u.pat, body: {} }));
  assert.equal(ok(await call("GET", "/api/patient/crisis", { as: u.pat })).notice, null);
  await finish(id);
});

test("help: also after practice at home, and the threshold can be set", async () => {
  process.env.CRISIS_SUDS_THRESHOLD = "70";
  try {
    const task = ok(await call("POST", `/api/therapist/patients/${u.pat.id}/homework`, { as: u.doc, body: { category: "BREATHING", title: "Slow breathing", instructions: "Five minutes in the evening" } }), 201).task;
    ok(await call("POST", `/api/patient/homework/${task.id}/start`, { as: u.pat, body: { preSuds: 60 } }));
    assert.equal(ok(await call("GET", "/api/patient/crisis", { as: u.pat })).notice, null);
    ok(await call("POST", `/api/patient/homework/${task.id}/complete`, { as: u.pat, body: { postSuds: 75 } }));
    assert.ok(ok(await call("GET", "/api/patient/crisis", { as: u.pat })).notice);
    process.env.CRISIS_SUDS_THRESHOLD = "high"; assert.throws(crisisThreshold);
  } finally { delete process.env.CRISIS_SUDS_THRESHOLD; }
});

test("replay: the events in the order in which they happened, with the same access rule as the live page", async () => {
  const { id, token } = await live();
  assert.equal((await call("GET", `/api/sessions/${id}/replay`, { as: u.doc })).status, 409, "only after the session");
  await prisma.therapySession.update({ where: { id }, data: { startedAt: new Date(Date.now() - 100_000) } });
  await send(token, rating(20, ago(10_000))); await send(token, rating(55, ago(60_000))); // the older one arrives later
  await finish(id);
  const { events } = ok(await call("GET", `/api/sessions/${id}/replay`, { as: u.doc }));
  assert.deepEqual(events.filter((e: any) => e.type === "vr.suds.reported").map((e: any) => [e.payload.suds, Math.round(e.seconds / 10) * 10]), [[55, 40], [20, 90]]);
  assert.ok(events.every((e: any, i: number) => !i || e.seconds >= events[i - 1].seconds));
  for (const [as, status] of [[u.otherDoc, 404], [u.pat, 403], [u.admin, 403]] as const) assert.equal((await call("GET", `/api/sessions/${id}/replay`, { as })).status, status);
  assert.equal(await prisma.auditLog.count({ where: { action: "session.replayed", entityId: id } }), 1);
  const link = { therapistId: u.doc.id, patientId: u.pat.id };
  await prisma.therapistPatientLink.updateMany({ where: link, data: { status: "REVOKED" } });
  assert.equal((await call("GET", `/api/sessions/${id}/replay`, { as: u.doc })).status, 404, "not after the patient took access back");
  await prisma.therapistPatientLink.updateMany({ where: link, data: { status: "ACTIVE" } });
});

test("feature switches: a scene can be switched off with a reason, by administrators only", async () => {
  const key = "scene.aquaphobia-poolside", path = `/api/admin/flags/${key}`, body = { enabled: false, reason: "Waiting for its headset test" };
  for (const as of [u.doc, u.pat]) { assert.equal((await call("PUT", path, { as, body })).status, 403); assert.equal((await call("GET", "/api/admin/flags", { as })).status, 403); }
  assert.equal((await call("PUT", path, { as: u.admin, body: { enabled: false, reason: "no" } })).status, 400);
  assert.equal((await call("PUT", "/api/admin/flags/unknown", { as: u.admin, body })).status, 404);
  const { flags } = ok(await call("PUT", path, { as: u.admin, body }));
  assert.deepEqual([flags.find((f: any) => f.key === key).enabled, flags.find((f: any) => f.key === key).updatedBy], [false, "admin Test"]);
  await syncSceneCatalog(); // a restart must not switch it on again
  const plan = { patientId: u.pat.id, sceneId: s.pool, scheduledAt: new Date(Date.now() + 3600_000).toISOString() };
  assert.equal((await call("POST", "/api/sessions", { as: u.doc, body: plan })).body.code, "SCENE_NOT_IN_HEADSET");
  assert.equal((await prisma.auditLog.findFirstOrThrow({ where: { action: "flag.changed" } })).reason, body.reason);
  ok(await call("PUT", path, { as: u.admin, body: { enabled: true, reason: "The test was repeated" } }));
  ok(await call("POST", "/api/sessions", { as: u.doc, body: plan }), 201);
});

test("feature switches: in production AI stays off, and no scene is on without a decision", async () => {
  const on = { enabled: true, reason: "Trying to switch it on" };
  assert.equal((await call("PUT", "/api/admin/flags/scene.acrophobia-heights", { as: u.admin, body: on })).body.code, "FEATURE_NOT_READY");
  process.env.NODE_ENV = "production";
  try { await assert.rejects(setFlag({ id: u.admin.id, role: "ADMIN" }, "ai.assistant", true, on.reason), { code: "FEATURE_NOT_READY" }); } finally { process.env.NODE_ENV = "test"; }
  // Not even a row written straight into the table switches it on.
  await prisma.featureFlag.create({ data: { key: "ai.assistant", enabled: true, reason: "By hand" } });
  process.env.NODE_ENV = "production";
  try { assert.equal(await flagOn("ai.assistant"), false); assert.equal(await getAssistantProvider(), null); } finally { process.env.NODE_ENV = "test"; }
  await prisma.featureFlag.deleteMany();
  process.env.NODE_ENV = "production";
  try { for (const f of FLAGS) assert.equal(await flagOn(f.key), false, f.key); } finally { process.env.NODE_ENV = "test"; }
});
