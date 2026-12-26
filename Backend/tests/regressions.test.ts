/* One test for each bug found in review, so that none of them comes back. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { PASSWORD, call, live, nextSlot, ok, prisma, schedule, setUp, tearDown, u, until } from "./helpers.js";

before(setUp);
after(tearDown);

const session = (id: string) => prisma.therapySession.findUniqueOrThrow({ where: { id } });
const telemetry = (token: string, events: object[]) => call("POST", "/api/vr/telemetry", { bearer: token, body: { events } });
/** Makes the database refuse one kind of write while `during` runs: the server fails half-way, as in a real outage. */
async function failing(table: string, when: string, event: "INSERT" | "UPDATE", during: () => Promise<void>) {
  await prisma.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION test_outage() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'simulated outage'; END $$`);
  await prisma.$executeRawUnsafe(`CREATE TRIGGER test_outage BEFORE ${event} ON "${table}" FOR EACH ROW WHEN (${when}) EXECUTE FUNCTION test_outage()`);
  try { await during(); } finally { await prisma.$executeRawUnsafe(`DROP TRIGGER test_outage ON "${table}"`); }
}

test("a stop request that the server failed to act on works when the headset sends it again", async () => {
  const { id, token } = await live();
  const raise = ok(await call("POST", `/api/sessions/${id}/commands`, { as: u.doc, body: { changes: { exposureStage: 3 }, overrideReason: "Agreed with the patient beforehand" } }), 201).command.id as string;
  assert.equal((await session(id)).authorizedLevel, 3);
  const stop = [{ type: "patient.stop_requested", eventId: "stop-request-0001" }];
  await failing("TherapySession", `OLD."authorizedLevel" IS NOT NULL AND NEW."authorizedLevel" IS NULL`, "UPDATE", async () => {
    assert.equal((await telemetry(token, stop)).status, 500);
  });
  ok(await telemetry(token, stop), 202);
  assert.equal((await session(id)).authorizedLevel, null, "the earlier permission no longer holds");
  assert.equal((await prisma.sceneCommand.findUniqueOrThrow({ where: { id: raise } })).status, "EXPIRED");
  assert.deepEqual(ok(await call("GET", "/api/vr/commands", { bearer: token })).commands, [], "the headset never gets the increase");
  assert.equal(await prisma.sessionEvent.count({ where: { sessionId: id, type: "vr.patient.stop_requested" } }), 1);

  // The same request once more (its answer got lost) is not a new stop: what the therapist allowed since then stays.
  ok(await call("POST", `/api/sessions/${id}/commands`, { as: u.doc, body: { changes: { exposureStage: 2 }, overrideReason: "The patient wants to go on" } }), 201);
  assert.equal(ok(await telemetry(token, stop), 202).duplicates, 1);
  assert.equal((await session(id)).authorizedLevel, 2);
});

test("a very high rating still reaches the therapist when the server failed later in the same batch", async () => {
  const { id, token } = await live();
  const batch = [{ type: "suds.reported", eventId: "high-rating-0001", data: { suds: 95, stage: 1 } }, { type: "scene.started", eventId: "scene-start-0001" }];
  await failing("SessionEvent", `NEW."type" = 'vr.scene.started'`, "INSERT", async () => { assert.equal((await telemetry(token, batch)).status, 500); });
  const told = () => prisma.notification.count({ where: { userId: u.doc.id, type: "crisis.high_rating", link: `/therapist/sessions/${id}` } });
  assert.equal(await told(), 0);
  ok(await telemetry(token, batch), 202);
  assert.equal(await told(), 1);
  ok(await telemetry(token, batch), 202);
  assert.equal(await told(), 1, "told once, however often it is sent");
});

test("once a patient withdraws access, the therapist can't read or change any of their sessions", async () => {
  const { id } = await live();
  const planned = await schedule();
  ok(await call("PATCH", `/api/sessions/${id}`, { as: u.doc, body: { notes: "Private note" } }));
  const listed = async (query = "scope=all") => (ok(await call("GET", `/api/sessions?${query}`, { as: u.doc })).sessions as { id: string }[]).map((x) => x.id);
  assert.ok((await listed()).includes(id));
  const link = await prisma.therapistPatientLink.findUniqueOrThrow({ where: { therapistId_patientId: { therapistId: u.doc.id, patientId: u.pat.id } } });
  ok(await call("DELETE", `/api/patient/therapists/${link.id}`, { as: u.pat }));
  try {
    assert.equal((await call("GET", `/api/sessions/${id}`, { as: u.doc })).status, 404);
    assert.equal((await call("PATCH", `/api/sessions/${id}`, { as: u.doc, body: { notes: "Changed" } })).status, 404);
    for (const [method, path] of [["POST", "complete"], ["POST", "cancel"], ["DELETE", "vr"]] as const) assert.equal((await call(method, `/api/sessions/${planned}/${path}`, { as: u.doc, ...(method === "POST" ? { body: {} } : {}) })).status, 404, path);
    assert.deepEqual(await listed(), []);
    assert.deepEqual(await listed(`scope=all&patientId=${u.pat.id}`), []);
    const board = await call("GET", "/api/dashboard?dayStart=" + new Date(Date.now() - 3600_000).toISOString(), { as: u.doc });
    assert.deepEqual([ok(board).today, board.body.upcoming], [[], []]);
    // The emergency stop always answers, but it is no way around this either.
    for (const path of ["kill", "withdraw-consent"]) assert.equal(ok(await call("POST", `/api/sessions/${id}/${path}`, { as: u.doc, body: {} })).session, undefined, path);
    assert.equal((await session(id)).notes, "Private note");
    // The patient still sees their own sessions, and another therapist's work goes on.
    ok(await call("GET", `/api/sessions/${id}`, { as: u.pat }));
  } finally {
    await prisma.therapistPatientLink.update({ where: { id: link.id }, data: { status: "ACTIVE", endedAt: null } });
  }
  ok(await call("GET", `/api/sessions/${id}`, { as: u.doc }));
});

test("wrong passwords block one account at one address, not everybody who shares the address", async () => {
  const login = (email: string, password: string, ip = "10.8.0.1") => call("POST", "/api/auth/login", { headers: { "X-Forwarded-For": ip }, body: { email, password } }).then((r) => r.status);
  for (let i = 0; i < 5; i++) assert.equal(await login("otherpat@example.com", "Wrong-pass1!"), 401);
  assert.equal(await login(" OtherPat@example.com ", PASSWORD), 429, "however the address is written");
  assert.equal(await login("doc@example.com", PASSWORD), 200, "a colleague can sign in");
  assert.equal(await login("otherpat@example.com", PASSWORD, "10.8.0.2"), 200, "and so can the owner, from somewhere else");

  process.env.RATE_LIMIT_SIGN_IN_ADDRESS = "3";
  try {
    for (let i = 0; i < 3; i++) assert.equal(await login(`guess${i}@example.com`, "Wrong-pass1!", "10.8.0.3"), 401);
    assert.equal(await login("guess9@example.com", "Wrong-pass1!", "10.8.0.3"), 429, "one address can't try many accounts");
  } finally { delete process.env.RATE_LIMIT_SIGN_IN_ADDRESS; }

  // Changing the password counts per account too, and apart from signing in.
  const change = (as: typeof u.doc) => call("POST", "/api/auth/change-password", { as, headers: { "X-Forwarded-For": "10.8.0.4" }, body: { currentPassword: "Wrong-pass1!", newPassword: "N3w-Passw0rd!" } }).then((r) => r.status);
  for (let i = 0; i < 5; i++) assert.equal(await change(u.otherPat), 400);
  assert.equal(await change(u.otherPat), 429);
  assert.equal(await change(u.otherDoc), 400);
});

test("a session can't be cancelled at the moment it starts", async () => {
  const id = await schedule();
  const waiting = async (n: number) => Number((await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)[0]!.n) >= n;
  // Holding the row makes both requests read "scheduled" before either may write; the start is first in the queue.
  const [start, cancel] = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "TherapySession" WHERE "id" = ${id}::uuid FOR UPDATE`;
    const first = call("POST", `/api/sessions/${id}/start`, { as: u.doc });
    await until(() => waiting(1), "the start to wait");
    const second = call("POST", `/api/sessions/${id}/cancel`, { as: u.pat, body: {} });
    await until(() => waiting(2), "the cancellation to wait");
    return [first, second].map((p) => ({ p }));
  }, { timeout: 30_000 });
  ok(await start!.p);
  const refused = await cancel!.p;
  assert.deepEqual([refused.status, refused.body.code], [409, "INVALID_STATUS"]);
  assert.equal((await session(id)).status, "IN_PROGRESS");
  assert.equal((await session(id)).cancelledAt, null);
  assert.equal(await prisma.auditLog.count({ where: { action: "session.cancelled", entityId: id } }), 0);
  assert.equal(await prisma.notification.count({ where: { type: "session.cancelled", link: `/therapist/sessions/${id}` } }), 0);
});

test("neither the therapist nor the patient can be booked twice for the same time", async () => {
  const at = new Date(nextSlot()).getTime() + 30 * 86400_000;
  const book = (minutes: number, plannedMinutes = 30, as = u.doc, patientId = u.pat.id) => call("POST", "/api/sessions", { as, body: { patientId, scheduledAt: new Date(at + minutes * 60_000).toISOString(), plannedMinutes } });
  // Five at the same moment (a double click, two open pages): one is made.
  const together = await Promise.all(Array.from({ length: 5 }, () => book(0)));
  assert.deepEqual(together.map((r) => r.status).sort(), [201, 409, 409, 409, 409]);
  assert.equal(together.find((r) => r.status === 409)!.body.code, "TIME_TAKEN");
  const first = together.find((r) => r.status === 201)!.body.session.id as string;
  assert.equal((await book(-20)).status, 409, "ends inside it");
  assert.equal((await book(29)).status, 409, "starts inside it");
  assert.equal((await book(-10, 60)).status, 409, "surrounds it");
  const next = ok(await book(30), 201).session.id as string; // right after it is fine

  const links = [[u.otherDoc.id, u.pat.id], [u.doc.id, u.otherPat.id]] as const;
  await prisma.therapistPatientLink.createMany({ data: links.map(([therapistId, patientId]) => ({ therapistId, patientId, status: "ACTIVE" as const })) });
  try {
    assert.equal((await book(0, 30, u.otherDoc, u.pat.id)).status, 409, "the patient is with another therapist");
    assert.equal((await book(0, 30, u.doc, u.otherPat.id)).status, 409, "the therapist is with another patient");
    ok(await book(0, 30, u.otherDoc, u.otherPat.id), 201);
  } finally { await prisma.therapistPatientLink.deleteMany({ where: { OR: links.map(([therapistId, patientId]) => ({ therapistId, patientId })) } }); }

  // Moving or lengthening follows the same rule; a session never stands in its own way.
  const move = (id: string, body: object) => call("PATCH", `/api/sessions/${id}`, { as: u.doc, body });
  assert.equal((await move(next, { scheduledAt: new Date(at + 10 * 60_000).toISOString() })).body.code, "TIME_TAKEN");
  assert.equal((await move(first, { plannedMinutes: 45 })).body.code, "TIME_TAKEN");
  ok(await move(next, { scheduledAt: new Date(at + 35 * 60_000).toISOString() }));
  ok(await move(first, { plannedMinutes: 35 }));
  ok(await call("POST", `/api/sessions/${first}/cancel`, { as: u.doc, body: {} }));
  ok(await book(0), 201); // a cancelled session frees its time
});
