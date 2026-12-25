/* Emergency stop, lost headsets, withdrawn consent, absent therapists, stale commands and wrong clocks. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { ago, base, call, live, logged, ok, pair, prisma, schedule, setUp, tearDown, u, until } from "./helpers.js";

const { sweepAbsentTherapists, raiseAlerts } = await import("../src/services/presence.js");
const { flagUnconfirmedCommands } = await import("../src/services/commands.js");
const { RULES_VERSION } = await import("../src/services/gate.js");
const { clockCorrection } = await import("../src/routes/vr.routes.js");

before(setUp);
after(tearDown);

const back = (seconds: number) => new Date(Date.now() - seconds * 1000);
const send = async (id: string, changes: unknown, extra: object = {}) => call("POST", `/api/sessions/${id}/commands`, { as: u.doc, body: { changes, overrideReason: "Agreed with the patient beforehand", ...extra } });
const fetched = async (token: string) => (ok(await call("GET", "/api/vr/commands", { bearer: token })).commands as { id: string }[]).map((c) => c.id);
const status = async (id: string) => (await prisma.sceneCommand.findUniqueOrThrow({ where: { id } })).status;
const session = (id: string) => prisma.therapySession.findUniqueOrThrow({ where: { id } });
const heartbeat = (token: string) => call("POST", "/api/vr/heartbeat", { bearer: token, body: { state: "RUNNING" } });

test("emergency stop: works although the headset is silent, and calms it when it answers again", async () => {
  const { id, token } = await live();
  const waiting = ok(await send(id, { exposureStage: 2 }), 201).command.id;
  // The headset has said nothing for two minutes.
  await prisma.therapySession.update({ where: { id }, data: { vrLastSeenAt: back(120) } });
  const stop = ok(await call("POST", `/api/sessions/${id}/kill`, { as: u.doc, body: {} }));
  assert.deepEqual([stop.ended, stop.status, stop.endReason, stop.headsetReachable, stop.expiredCommands], [true, "COMPLETED", "KILL_SWITCH", false, 1]);
  assert.equal(stop.session.status, "COMPLETED");
  assert.equal(await status(waiting), "EXPIRED");
  assert.ok((await session(id)).endedAt);
  // Whatever the headset asks first when it is back, the answer is: go to the calm state.
  for (const r of [await heartbeat(token), await call("GET", "/api/vr/commands", { bearer: token }), await call("GET", "/api/vr/session", { bearer: token })]) {
    assert.equal(r.status, 401);
    assert.equal(r.body.code, "VR_SESSION_ENDED");
    assert.equal(r.body.forceSafeState, true);
  }
  // It can still report that it did, and the therapist sees that.
  ok(await call("POST", "/api/vr/telemetry", { bearer: token, body: { events: [{ type: "safe_state.entered", data: { reason: "KILL_SWITCH" } }] } }), 202);
  assert.equal(await prisma.sessionEvent.count({ where: { sessionId: id, type: "vr.safe_state.entered" } }), 1);
  assert.equal(ok(await call("POST", `/api/sessions/${id}/kill`, { as: u.doc, body: {} })).ended, false, "pressing it twice is not an error");
  assert.equal(await prisma.auditLog.count({ where: { action: "session.killed", entityId: id } }), 1);
});

test("emergency stop: administrators may use it without seeing the session; nobody else may", async () => {
  const { id, token } = await live();
  for (const [as, expected] of [[u.otherDoc, 404], [u.pat, 403], [u.otherPat, 403]] as const) assert.equal((await call("POST", `/api/sessions/${id}/kill`, { as, body: {} })).status, expected);
  assert.equal((await call("POST", `/api/sessions/${id}/kill`, { body: {} })).status, 401);
  assert.equal((await call("POST", `/api/sessions/${id}/kill`, { as: u.doc, body: { force: true } })).status, 400);
  assert.equal((await session(id)).status, "IN_PROGRESS");
  const list = ok(await call("GET", "/api/admin/live-sessions", { as: u.admin })).sessions;
  assert.ok(list.some((x: any) => x.id === id && x.vrStatus === "CONNECTED"));
  assert.ok(!/anxiety|notes|goal|firstName|"pat Test"/.test(JSON.stringify(list)));
  assert.equal((await call("GET", "/api/admin/live-sessions", { as: u.doc })).status, 403);
  const stop = ok(await call("POST", `/api/sessions/${id}/kill`, { as: u.admin, body: { reason: "Reported by the clinic" } }));
  assert.equal(stop.ended, true);
  assert.equal(stop.headsetReachable, true);
  assert.equal(stop.session, undefined, "no clinical content for administrators");
  assert.equal((await heartbeat(token)).body.forceSafeState, true);
  assert.equal(await prisma.notification.count({ where: { userId: u.doc.id, type: "session.killed" } }), 1);
  const entry = await prisma.auditLog.findFirstOrThrow({ where: { action: "session.killed", entityId: id } });
  assert.deepEqual([entry.actorRole, entry.reason, entry.rulesVersion], ["ADMIN", "Reported by the clinic", RULES_VERSION]);
});

test("emergency stop: a headset that was paired before the start is stopped too", async () => {
  const id = await schedule();
  const token = await pair(id);
  assert.equal(ok(await call("POST", `/api/sessions/${id}/kill`, { as: u.doc, body: {} })).status, "CANCELLED");
  assert.equal((await heartbeat(token)).body.forceSafeState, true);
});

test("a lost headset: its key is dead at once, the session goes on with another one", async () => {
  const { id, token } = await live();
  const waiting = ok(await send(id, { waterMovement: 0 }), 201).command.id;
  for (const [as, expected] of [[u.otherDoc, 404], [u.pat, 403]] as const) assert.equal((await call("POST", `/api/sessions/${id}/vr/revoke`, { as, body: { reason: "Stolen from the clinic" } })).status, expected);
  assert.equal((await call("POST", `/api/sessions/${id}/vr/revoke`, { as: u.doc, body: {} })).status, 400);
  assert.equal((await heartbeat(token)).status, 200);
  ok(await call("POST", `/api/sessions/${id}/vr/revoke`, { as: u.doc, body: { reason: "Stolen from the clinic" } }));
  const answer = await heartbeat(token);
  assert.deepEqual([answer.status, answer.body.forceSafeState, answer.body.reason], [401, true, "KEY_REVOKED"]);
  assert.equal((await call("POST", "/api/vr/telemetry", { bearer: token, body: { events: [{ type: "scene.started" }] } })).status, 401);
  // Nothing the blocked headset sends afterwards is accepted or recorded, and it is told to calm the scene each time.
  const ratingsBefore = await prisma.sessionEvent.count({ where: { sessionId: id } });
  for (const r of [
    await call("GET", "/api/vr/commands", { bearer: token }),
    await call("GET", "/api/vr/session", { bearer: token }),
    await call("POST", "/api/vr/telemetry", { bearer: token, body: { events: [{ type: "suds.reported", eventId: "after-block-0001", data: { suds: 90, stage: 1 } }] } }),
  ]) assert.deepEqual([r.status, r.body.forceSafeState], [401, true]);
  assert.equal(await prisma.sessionEvent.count({ where: { sessionId: id } }), ratingsBefore, "no rating or event from the blocked headset");
  assert.equal(await status(waiting), "EXPIRED", "nothing meant for that device reaches the next one");
  assert.equal((await prisma.auditLog.findFirstOrThrow({ where: { action: "vr.key_revoked", entityId: id } })).reason, "Stolen from the clinic");
  assert.equal((await session(id)).status, "IN_PROGRESS");
  const next = await pair(id);
  assert.equal((await heartbeat(next)).status, 200);
  assert.equal((await heartbeat(token)).body.forceSafeState, true, "pairing another headset doesn't bring the old key back");
  // An administrator can do the same.
  ok(await call("POST", `/api/sessions/${id}/vr/revoke`, { as: u.admin, body: { reason: "Reported lost" } }));
  assert.equal((await heartbeat(next)).status, 401);
  ok(await call("POST", `/api/sessions/${id}/complete`, { as: u.doc, body: {} }));
});

test("an ordinary disconnection leaves the scene as it is", async () => {
  const { id, token } = await live();
  ok(await call("DELETE", `/api/sessions/${id}/vr`, { as: u.doc }));
  assert.equal((await heartbeat(token)).body.forceSafeState, undefined);
  ok(await call("POST", `/api/sessions/${id}/complete`, { as: u.doc, body: {} }));
});

test("withdrawn consent ends the session, the headset's key and every open command", async () => {
  const { id, token } = await live();
  const waiting = ok(await send(id, { exposureStage: 2 }), 201).command.id;
  const proposed = (await prisma.sceneCommand.create({ data: { sessionId: id, createdById: u.doc.id, origin: "AI_ASSISTANT", changes: [], status: "PROPOSED" } })).id;
  for (const [as, expected] of [[u.otherPat, 404], [u.otherDoc, 404], [u.admin, 403]] as const) assert.equal((await call("POST", `/api/sessions/${id}/withdraw-consent`, { as, body: {} })).status, expected);
  assert.equal((await call("PATCH", `/api/sessions/${id}`, { as: u.doc, body: { checklist: { consent: false, healthScreening: true, stopSignal: true } } })).body.code, "CONSENT_IN_USE");
  const done = ok(await call("POST", `/api/sessions/${id}/withdraw-consent`, { as: u.pat, body: {} }));
  assert.equal(done.endReason, "CONSENT_WITHDRAWN");
  assert.equal(done.session.notes, undefined, "the patient gets the patient's view");
  assert.deepEqual([await status(waiting), await status(proposed)], ["EXPIRED", "EXPIRED"]);
  const row = await session(id);
  assert.equal((row.checklist as any).consent, false);
  assert.equal(row.status, "COMPLETED");
  const answer = await call("POST", "/api/vr/telemetry", { bearer: token, body: { events: [{ type: "suds.reported", data: { suds: 50 } }] } });
  assert.deepEqual([answer.status, answer.body.forceSafeState], [401, true], "nothing more is recorded");
  assert.equal(await prisma.auditLog.count({ where: { action: "consent.withdrawn", entityId: id, actorId: u.pat.id } }), 1);
  assert.equal(await prisma.notification.count({ where: { userId: u.doc.id, type: "consent.withdrawn" } }), 1);
  // The patient can also say it: the therapist records it.
  const second = await live();
  assert.equal(ok(await call("POST", `/api/sessions/${second.id}/withdraw-consent`, { as: u.doc, body: {} })).endReason, "CONSENT_WITHDRAWN");
});

test("a therapist who disappears: harder changes wait, the headset is told, and coming back clears it", async () => {
  const { id, token } = await live();
  assert.equal((await heartbeat(token)).body.therapistConnected, true);
  for (const [as, expected] of [[u.otherDoc, 404], [u.pat, 403], [u.admin, 403]] as const) assert.equal((await call("POST", `/api/sessions/${id}/presence`, { as, body: {} })).status, expected);
  const harder = ok(await send(id, { exposureStage: 2 }), 201).command.id;
  const easier = ok(await send(id, { waterMovement: 0 }), 201).command.id;
  await prisma.therapySession.update({ where: { id }, data: { therapistSeenAt: back(31) } });
  assert.deepEqual(await fetched(token), [easier], "held back before the next sweep has even run");
  await sweepAbsentTherapists();
  await sweepAbsentTherapists();
  assert.equal(await prisma.sessionEvent.count({ where: { sessionId: id, type: "therapist.disconnected" } }), 1);
  assert.equal((await heartbeat(token)).body.therapistConnected, false);
  // The alert comes once, and only after 30 seconds.
  await raiseAlerts();
  const alerts = () => logged.filter((l) => l.event === "session.alert" && l.sessionId === id && l.state === "THERAPIST_DISCONNECTED").length;
  assert.equal(alerts(), 0);
  await prisma.therapySession.update({ where: { id }, data: { therapistDisconnectedAt: back(31) } });
  await raiseAlerts();
  await raiseAlerts();
  assert.equal(alerts(), 1);
  ok(await call("POST", `/api/sessions/${id}/presence`, { as: u.doc, body: {} }));
  assert.equal((await heartbeat(token)).body.therapistConnected, true);
  assert.equal(await prisma.sessionEvent.count({ where: { sessionId: id, type: "therapist.reconnected" } }), 1);
  assert.deepEqual(await fetched(token), [harder], "still recent, so it goes out now");
  ok(await call("POST", `/api/sessions/${id}/complete`, { as: u.doc, body: {} }));
});

test("stale changes: an old increase is thrown away, an old pause is not, and one key makes one command", async () => {
  const { id, token } = await live();
  const idempotencyKey = "click-0001";
  const [a, b] = await Promise.all([send(id, { exposureStage: 2 }, { idempotencyKey }), send(id, { exposureStage: 2 }, { idempotencyKey })]);
  assert.equal(a.body.command.id, b.body.command.id);
  assert.deepEqual([a.status, b.status].sort(), [200, 201]);
  assert.equal((await send(id, { exposureStage: 3 }, { idempotencyKey })).body.code, "IDEMPOTENCY_KEY_REUSED");
  const pause = ok(await send(id, { pauseExposure: true }), 201).command.id;
  await prisma.sceneCommand.updateMany({ where: { sessionId: id }, data: { approvedAt: back(46) } });
  await prisma.therapySession.update({ where: { id }, data: { vrConnectedAt: back(100) } });
  assert.deepEqual(await fetched(token), [pause]);
  assert.equal(await status(a.body.command.id), "EXPIRED");
  // Sending the same request again later doesn't bring it back.
  assert.equal((await send(id, { exposureStage: 2 }, { idempotencyKey })).body.command.status, "EXPIRED");
  // An increase meant for the headset that was paired before this one.
  const early = ok(await send(id, { exposureStage: 2 }), 201).command.id;
  await prisma.therapySession.update({ where: { id }, data: { vrConnectedAt: new Date(Date.now() + 1000) } });
  assert.deepEqual(await fetched(token), []);
  assert.equal(await status(early), "EXPIRED");
  ok(await call("POST", `/api/sessions/${id}/complete`, { as: u.doc, body: {} }));
});

test("a silent change raises an alert after 30 seconds", async () => {
  const { id, token } = await live();
  const change = ok(await send(id, { exposureStage: 2 }), 201).command.id;
  assert.deepEqual(await fetched(token), [change]);
  await prisma.sceneCommand.update({ where: { id: change }, data: { deliveredAt: back(13) } });
  await flagUnconfirmedCommands();
  await prisma.sceneCommand.update({ where: { id: change }, data: { unconfirmedAt: back(31) } });
  await raiseAlerts();
  await raiseAlerts();
  assert.equal(logged.filter((l) => l.event === "session.alert" && l.commandId === change && l.state === "UNCONFIRMED" && l.alert === true).length, 1);
  ok(await call("POST", `/api/sessions/${id}/complete`, { as: u.doc, body: {} }));
});

test("wrong headset clock: connection windows ignore it, and results are put right", async () => {
  const { id, token } = await live();
  const ahead = (ms: number) => new Date(Date.now() + 7 * 3600_000 - ms).toISOString(); // the headset is seven hours ahead
  ok(await call("POST", "/api/vr/telemetry", { bearer: token, body: { sentAt: ahead(0), events: [
    { type: "scene.started", occurredAt: ahead(300_000), data: { stage: 1 } }, { type: "suds.reported", occurredAt: ahead(60_000), data: { suds: 40, stage: 1 } },
  ] } }), 202);
  const seen = (await session(id)).vrLastSeenAt!.getTime();
  assert.ok(Math.abs(Date.now() - seen) < 5000, "last seen is the server's time");
  ok(await call("POST", `/api/sessions/${id}/complete`, { as: u.doc, body: {} }));
  const level = ((await session(id)).exposureSummary as any).levels[0];
  assert.ok(Math.abs(level.seconds - 300) < 10, `five minutes, not seven hours (${level.seconds})`);
  const now = Date.parse("2026-01-01T12:00:00Z");
  assert.equal(clockCorrection(now, undefined, ["2026-01-01T11:00:00Z"]), 0, "an old event may simply have waited");
  assert.equal(clockCorrection(now, undefined, ["2026-01-01T13:00:00Z", undefined]), -3600_000, "but nothing lies in the future");
  assert.equal(clockCorrection(now, "2026-01-01T10:00:00Z", ["2026-01-01T09:00:00Z"]), 7200_000);
  assert.equal(clockCorrection(now, "2026-01-01T11:59:58Z", ["2026-01-01T11:59:50Z"]), 0, "network delay is not a wrong clock");
});

test("the live page hears about a stop", async () => {
  const { id } = await live();
  const stream = await fetch(`${base}/api/sessions/${id}/stream`, { headers: { Cookie: u.doc.cookie } });
  let text = "";
  void (async () => { try { for await (const chunk of stream.body as any) text += Buffer.from(chunk).toString(); } catch { /* closed */ } })();
  await until(() => text.includes("vr.status"), "the first message");
  ok(await call("POST", `/api/sessions/${id}/kill`, { as: u.admin, body: {} }));
  await until(() => text.includes('"status":"COMPLETED"') && text.includes("session.killed"), "the stop");
});

test("a headset that is silent for more than 30 seconds counts as disconnected, by the server's clock", async () => {
  const { sweepStaleVrConnections } = await import("../src/services/vrStatus.js");
  const { id } = await live();
  await prisma.therapySession.update({ where: { id }, data: { vrLastSeenAt: back(25) } });
  await sweepStaleVrConnections();
  assert.equal((await session(id)).vrStatus, "CONNECTED");
  await prisma.therapySession.update({ where: { id }, data: { vrLastSeenAt: back(31) } });
  await sweepStaleVrConnections(); await sweepStaleVrConnections();
  assert.equal((await session(id)).vrStatus, "DISCONNECTED");
  assert.equal(await prisma.sessionEvent.count({ where: { sessionId: id, type: "vr.connection_lost" } }), 1, "reported once");
});

test("a headset clock that is hours behind changes no timeout: last seen and the 30-second check use the server's clock", async () => {
  const { sweepStaleVrConnections } = await import("../src/services/vrStatus.js");
  const { id, token } = await live();
  const behind = new Date(Date.now() - 9 * 3600_000).toISOString(); // the headset thinks it is nine hours earlier
  ok(await call("POST", "/api/vr/telemetry", { bearer: token, body: { sentAt: behind, events: [{ type: "suds.reported", occurredAt: behind, eventId: "skew-behind-0001", data: { suds: 30, stage: 1 } }] } }), 202);
  const seen = (await session(id)).vrLastSeenAt!.getTime();
  assert.ok(Math.abs(Date.now() - seen) < 5000, "last seen is the server's time, not the headset's");
  await sweepStaleVrConnections();
  assert.equal((await session(id)).vrStatus, "CONNECTED", "a wrong clock doesn't make a live headset look silent");
  const rating = await prisma.sessionEvent.findFirstOrThrow({ where: { sessionId: id, type: "vr.suds.reported" }, orderBy: { createdAt: "desc" } });
  const ratedAt = Date.parse((rating.payload as { occurredAt: string }).occurredAt);
  assert.ok(Math.abs(Date.now() - ratedAt) < 60_000, "the rating is put right to the server's time, not nine hours ago");
  // A change waits by the server's clock too: approved 46 seconds ago (server time) is stale, whatever the headset says.
  const raise = ok(await send(id, { exposureStage: 2 }), 201).command.id;
  await prisma.sceneCommand.update({ where: { id: raise }, data: { approvedAt: back(46) } });
  assert.deepEqual(await fetched(token), []);
  assert.equal(await status(raise), "EXPIRED");
  ok(await call("POST", `/api/sessions/${id}/complete`, { as: u.doc, body: {} }));
});
