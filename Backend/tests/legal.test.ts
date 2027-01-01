/* What the law and the terms ask of MindScene: adults only, therapists with a valid licence, suspension, and patients' rights to their data. */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { PASSWORD, call, consent, live, logged, nextSlot, ok, pair, prisma, s, schedule, setUp, tearDown, u, until } from "./helpers.js";

const { addWorkingDays, isoDay, today } = await import("../src/lib/dates.js");
const { remindLicenses } = await import("../src/services/license.js");

const { codeLimiter } = await import("../src/routes/twoFactor.routes.js");

before(setUp);
// Wrong passwords are counted per account, and these tests give more of them than a person would.
beforeEach(() => { for (const user of Object.values(u)) codeLimiter.resetKey(user.id); });
after(tearDown);

const days = (n: number) => isoDay(new Date(today().getTime() + n * 86_400_000))!;
const birthday = (years: number, plusDays = 0) => { const d = today(); return isoDay(new Date(Date.UTC(d.getUTCFullYear() - years, d.getUTCMonth(), d.getUTCDate() + plusDays)))!; };
const PDF = Buffer.from("%PDF-1.4\n%test\n").toString("base64");
const upload = (documentType: string) => call("POST", "/api/therapist/documents", { as: u.doc, body: { documentType, fileName: "file.pdf", mimeType: "application/pdf", data: PDF } });
const profileOf = (userId: string) => prisma.therapistProfile.findUniqueOrThrow({ where: { userId } });
const told = (userId: string, type: string) => prisma.notification.count({ where: { userId, type } });
const heartbeat = (token: string) => call("POST", "/api/vr/heartbeat", { bearer: token, body: { state: "RUNNING" } });
const newSession = () => call("POST", "/api/sessions", { as: u.doc, body: { patientId: u.pat.id, sceneId: s.pool, scheduledAt: nextSlot() } });
const reason = "The licence was withdrawn by the ministry";
const signInAgain = async (who: "doc" | "pat") => { u[who].cookie = (await call("POST", "/api/auth/login", { body: { email: `${who}@example.com`, password: PASSWORD } })).cookie!; };

test("nobody under 18 gets an account, whatever their role", async () => {
  let n = 0;
  const register = (role: string, profile: object | undefined) => call("POST", "/api/auth/register", { body: { email: `age${n++}@example.com`, password: PASSWORD, firstName: "Sara", lastName: "Mahmoud", role, consent, ...(profile ? { profile } : {}) } });
  for (const role of ["PATIENT", "THERAPIST"]) {
    assert.equal((await register(role, undefined)).status, 400, "the date of birth is required");
    assert.equal((await register(role, {})).status, 400);
    const young = await register(role, { dateOfBirth: birthday(18, 1) });
    assert.equal(young.status, 400);
    assert.match(JSON.stringify(young.body), /at least 18/);
    assert.equal((await register(role, { dateOfBirth: "2000-02-31" })).status, 400, "a day that doesn't exist");
    ok(await register(role, { dateOfBirth: birthday(18) }), 201); // 18 today
  }
  assert.equal(await prisma.user.count({ where: { email: { startsWith: "age" } } }), 2);
  // Nor can the date be changed to a child's, or removed, afterwards.
  for (const dateOfBirth of [birthday(17), null]) assert.equal((await call("PATCH", "/api/profile", { as: u.pat, body: { dateOfBirth } })).status, 400);
  assert.equal(ok(await call("PATCH", "/api/profile", { as: u.pat, body: { dateOfBirth: "1990-05-06" } })).patient.dateOfBirth, "1990-05-06");
});

test("a degree is not a licence, and an administrator enters until when the licence is valid", async () => {
  await prisma.therapistProfile.update({ where: { userId: u.doc.id }, data: { verificationStatus: "INCOMPLETE" } });
  ok(await call("PATCH", "/api/profile", { as: u.doc, body: { professionalTitle: "Psychologist", specialization: "Phobias", licenseNumber: "EG-1", licenseExpiresAt: days(400), supervisorName: "Prof. Samir Adel", supervisorLicenseNumber: "EG-2" } }));
  assert.equal((await call("PATCH", "/api/profile", { as: u.doc, body: { licenseExpiresAt: days(-1) } })).status, 400, "already expired");
  ok(await upload("DEGREE_CERTIFICATE"), 201);
  const refused = await call("POST", "/api/therapist/verification/submit", { as: u.doc });
  assert.equal(refused.body.code, "PROFILE_INCOMPLETE");
  const review = (body: object) => call("POST", `/api/admin/therapists/${u.doc.id}/review`, { as: u.admin, body });
  // A profile that was sent in before this rule existed.
  await prisma.therapistProfile.update({ where: { userId: u.doc.id }, data: { verificationStatus: "PENDING_REVIEW" } });
  assert.equal((await review({ decision: "APPROVED", licenseExpiresAt: null })).body.code, "LICENSE_MISSING");
  await prisma.therapistProfile.update({ where: { userId: u.doc.id }, data: { verificationStatus: "INCOMPLETE" } });
  ok(await upload("LICENSE"), 201);
  ok(await call("POST", "/api/therapist/verification/submit", { as: u.doc }));
  for (const body of [{ licenseExpiresAt: days(5) }, { supervisorName: "Somebody else" }]) assert.equal((await call("PATCH", "/api/profile", { as: u.doc, body })).body.code, "LICENSE_LOCKED");
  // The page sends the unchanged values too.
  ok(await call("PATCH", "/api/profile", { as: u.doc, body: { licenseExpiresAt: days(400), bio: "New text" } }));
  assert.equal((await review({ decision: "APPROVED" })).status, 400, "the date can't be forgotten");
  assert.equal((await review({ decision: "APPROVED", licenseExpiresAt: days(-1) })).status, 400);
  ok(await review({ decision: "APPROVED", licenseExpiresAt: days(300) }));
  const own = ok(await call("GET", "/api/profile", { as: u.doc })).therapist;
  assert.deepEqual([own.licenseExpiresAt, own.licenseExpired, own.canRenewLicense, own.supervisorName], [days(300), false, false, "Prof. Samir Adel"]);
  assert.equal((await upload("LICENSE")).body.code, "DOCUMENTS_LOCKED", "nothing to renew yet");
});

test("an expired licence stops new work with patients, never the care for a running session", async () => {
  const { id, token } = await live();
  const planned = await schedule();
  await prisma.therapistProfile.update({ where: { userId: u.doc.id }, data: { licenseExpiresAt: new Date(days(0)) } });
  ok(await newSession(), 201); // the last day still counts
  await prisma.therapistProfile.update({ where: { userId: u.doc.id }, data: { licenseExpiresAt: new Date(days(-1)) } });
  for (const r of [await newSession(), await call("POST", `/api/sessions/${planned}/start`, { as: u.doc }), await call("POST", "/api/therapist/patients/requests", { as: u.doc, body: { patientCode: "222222222" } }),
    await call("POST", `/api/therapist/patients/${u.pat.id}/homework`, { as: u.doc, body: { category: "BREATHING", title: "Slow breathing", instructions: "Five minutes" } })]) assert.equal(r.body.code, "LICENSE_EXPIRED");
  ok(await heartbeat(token));
  ok(await call("POST", `/api/sessions/${id}/commands`, { as: u.doc, body: { changes: { intensity: "LOW" } } }), 201);
  ok(await call("POST", `/api/sessions/${id}/complete`, { as: u.doc, body: { anxietyAfter: 3 } }));
  assert.equal(ok(await call("GET", "/api/patient/therapists", { as: u.pat })).therapists[0].therapist.verified, false);

  // Reminded once, also when the job runs again.
  await remindLicenses(); await remindLicenses();
  assert.deepEqual([await told(u.doc.id, "license.expiring"), await told(u.admin.id, "license.expiring_admin")], [1, 1]);

  // The therapist sends the new one without losing the approval, and an administrator enters its date.
  assert.equal((await upload("NATIONAL_ID")).body.code, "DOCUMENTS_LOCKED");
  ok(await upload("LICENSE"), 201);
  assert.equal(await told(u.admin.id, "license.renewed"), 1);
  assert.equal((await newSession()).body.code, "LICENSE_EXPIRED", "uploading is not enough");
  const enter = (licenseExpiresAt: string | null, as = u.admin) => call("POST", `/api/admin/therapists/${u.doc.id}/license`, { as, body: { licenseExpiresAt } });
  assert.equal((await enter(days(500), u.doc)).status, 403);
  assert.equal((await enter(days(-1))).status, 400);
  ok(await enter(days(500)));
  const p = await profileOf(u.doc.id);
  assert.deepEqual([p.verificationStatus, isoDay(p.licenseExpiresAt), p.licenseRemindedAt], ["APPROVED", days(500), null]);
  ok(await newSession(), 201);
});

test("a therapist who removes a patient in the middle of a session ends it, and the headset calms down", async () => {
  const { id, token } = await live();
  const planned = await schedule();
  ok(await heartbeat(token));
  const answer = ok(await call("DELETE", `/api/therapist/patients/${u.pat.id}`, { as: u.doc }));
  assert.deepEqual([answer.sessionEnded, answer.headsetSilent], [true, false]);
  const row = await prisma.therapySession.findUniqueOrThrow({ where: { id } });
  assert.deepEqual([row.status, row.endReason], ["COMPLETED", "ACCESS_ENDED"]);
  assert.equal((await prisma.therapySession.findUniqueOrThrow({ where: { id: planned } })).status, "CANCELLED");
  const next = await heartbeat(token);
  assert.deepEqual([next.status, next.body.forceSafeState], [401, true]);
  assert.equal(await told(u.pat.id, "session.access_ended"), 1);
  assert.equal(await prisma.auditLog.count({ where: { action: "session.access_ended", entityId: id } }), 1);
  assert.equal(ok(await call("GET", `/api/sessions/${id}`, { as: u.pat })).session.endReason, "ACCESS_ENDED");
  await prisma.therapistPatientLink.updateMany({ where: { therapistId: u.doc.id, patientId: u.pat.id }, data: { status: "ACTIVE", endedAt: null } });
});

test("removing a patient whose headset has gone silent says so", async () => {
  const { id } = await live();
  await prisma.therapySession.update({ where: { id }, data: { vrLastSeenAt: new Date(Date.now() - 120_000) } });
  assert.equal(ok(await call("DELETE", `/api/therapist/patients/${u.pat.id}`, { as: u.doc })).headsetSilent, true);
  await prisma.therapistPatientLink.updateMany({ where: { therapistId: u.doc.id, patientId: u.pat.id }, data: { status: "ACTIVE", endedAt: null } });
});

test("a suspended therapist is out at once: no session runs on, no live view stays open", async () => {
  const { id, token } = await live();
  const planned = await schedule();
  // A headset that is already connected to a session that hasn't started.
  const waiting = await schedule(); const waitingToken = await pair(waiting);
  const suspend = (body: object, as = u.admin, who = u.doc.id) => call("POST", `/api/admin/therapists/${who}/suspend`, { as, body });
  const reinstate = (body: object) => call("POST", `/api/admin/therapists/${u.doc.id}/reinstate`, { as: u.admin, body });
  assert.equal((await suspend({ reason, password: PASSWORD }, u.doc)).status, 403);
  assert.equal((await suspend({ reason, password: "wrong" })).body.code, "WRONG_PASSWORD");
  assert.equal((await suspend({ reason: "short", password: PASSWORD })).status, 400);
  assert.equal((await suspend({ reason, password: PASSWORD }, u.admin, u.pat.id)).status, 404, "only therapists");
  assert.equal((await reinstate({ reason, password: PASSWORD })).body.code, "INVALID_STATUS");
  assert.equal((await prisma.therapySession.findUniqueOrThrow({ where: { id } })).status, "IN_PROGRESS");

  codeLimiter.resetKey(u.admin.id);
  const answer = ok(await suspend({ reason, password: PASSWORD }));
  assert.equal(answer.endedSessions, 2);
  assert.ok(answer.cancelledSessions >= 1);
  assert.deepEqual((await prisma.therapySession.findMany({ where: { id: { in: [id, planned, waiting] } }, orderBy: { createdAt: "asc" } })).map((x) => x.status), ["COMPLETED", "CANCELLED", "CANCELLED"]);
  for (const t of [token, waitingToken]) assert.equal((await heartbeat(t)).body.forceSafeState, true);
  assert.equal((await call("GET", "/api/sessions", { as: u.doc })).status, 403);
  assert.equal((await call("POST", "/api/auth/login", { body: { email: "doc@example.com", password: PASSWORD } })).body.code, "ACCOUNT_SUSPENDED");
  assert.equal(await told(u.pat.id, "therapist.unavailable"), 1, "told once, however many sessions");
  assert.ok(!JSON.stringify(await prisma.notification.findMany({ where: { userId: u.pat.id } })).includes(reason), "the patient isn't told why");
  assert.equal((await prisma.auditLog.findFirstOrThrow({ where: { action: "account.suspended" } })).reason, reason);
  assert.equal((await suspend({ reason, password: PASSWORD })).body.code, "INVALID_STATUS");

  ok(await reinstate({ reason: "The complaint was withdrawn", password: PASSWORD }));
  await signInAgain("doc");
  ok(await newSession(), 201);
});

test("a patient takes a copy of their data: theirs, complete, and without the therapist's notes", async () => {
  const { id, token } = await live();
  ok(await call("POST", "/api/vr/telemetry", { bearer: token, body: { sentAt: new Date().toISOString(), events: [{ type: "suds.reported", occurredAt: new Date().toISOString(), eventId: "rating-legal-1", data: { suds: 47, stage: 1, context: "interval" } }] } }), 202);
  ok(await call("PATCH", `/api/sessions/${id}`, { as: u.doc, body: { notes: "PRIVATE-NOTE" } }));
  ok(await call("POST", `/api/sessions/${id}/complete`, { as: u.doc, body: { observation: "OVERWHELMED" } }));
  const take = (password: string, as = u.pat) => call("POST", "/api/patient/data/export", { as, body: { password } });
  assert.equal((await take("wrong")).body.code, "WRONG_PASSWORD");
  assert.equal((await take(PASSWORD, u.doc)).status, 403);
  const r = await take(PASSWORD);
  const copy = ok(r);
  assert.match(r.headers.get("cache-control") ?? "", /no-store/);
  assert.equal(copy.account.email, "pat@example.com");
  const mine = copy.sessions.find((x: { headsetEvents: { payload: { suds?: number } }[] }) => x.headsetEvents.some((e) => e.payload?.suds === 47));
  assert.ok(mine, "with what the headset measured");
  assert.ok(copy.consents.length >= 3 && copy.accessLog.some((e: { by: string }) => e.by === "THERAPIST"));
  const text = JSON.stringify(copy);
  for (const hidden of ["PRIVATE-NOTE", "OVERWHELMED", "passwordHash", "otherpat", "tokenVersion"]) assert.ok(!text.includes(hidden), hidden);
  assert.equal(await prisma.auditLog.count({ where: { action: "data.exported", actorId: u.pat.id } }), 1);
});

test("requests go into a register with a deadline, and only an administrator answers them", async () => {
  // Thursday 24 December 2026: Friday and Saturday don't count.
  assert.equal(isoDay(addWorkingDays(new Date("2026-12-24T10:00:00Z"), 6)), "2027-01-03");
  const ask = (body: object, as = u.pat) => call("POST", "/api/patient/data/requests", { as, body });
  assert.equal((await ask({ kind: "CORRECTION" })).status, 400, "what is wrong?");
  const { request } = ok(await ask({ kind: "CORRECTION", note: "My birthday is wrong" }), 201);
  assert.equal((await ask({ kind: "CORRECTION", note: "Once more please" })).body.code, "ALREADY_REQUESTED");
  const both = await Promise.all([ask({ kind: "RESTRICTION", note: "Stop the reminders" }), ask({ kind: "RESTRICTION", note: "Stop the reminders" })]);
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 409], "also when sent twice at once");
  assert.equal(await told(u.admin.id, "data.requested"), 2);

  const listed = async (status = "OPEN") => ok(await call("GET", `/api/admin/data-requests?status=${status}`, { as: u.admin })).requests as Record<string, unknown>[];
  assert.ok(!/pat@example|pat Test/.test(JSON.stringify(await listed())), "by code, not by name");
  assert.equal((await call("GET", "/api/admin/data-requests", { as: u.pat })).status, 403);
  const decide = (id: string, body: object, as = u.admin) => call("POST", `/api/admin/data-requests/${id}/decision`, { as, body });
  assert.equal((await decide(request.id, { decision: "COMPLETED", answer: "We corrected it", password: PASSWORD }, u.doc)).status, 403);
  assert.equal((await decide(request.id, { decision: "COMPLETED", answer: "We corrected it", password: "wrong" })).body.code, "WRONG_PASSWORD");
  ok(await decide(request.id, { decision: "COMPLETED", answer: "We corrected it", password: PASSWORD }));
  assert.equal((await decide(request.id, { decision: "REFUSED", answer: "Changed our mind", password: PASSWORD })).body.code, "INVALID_STATUS");
  assert.equal((await listed("CLOSED"))[0]!.answer, "We corrected it");
  const own = ok(await call("GET", "/api/patient/data/requests", { as: u.pat })).requests;
  assert.equal(own.find((x: { id: string }) => x.id === request.id).answer, "We corrected it");
  assert.equal((await ask({ kind: "CORRECTION", note: "Now something else" })).status, 201, "a new one after the answer");

  const open = own.find((x: { kind: string }) => x.kind === "RESTRICTION");
  assert.equal((await call("POST", `/api/patient/data/requests/${open.id}/cancel`, { as: u.otherPat })).status, 404);
  ok(await call("POST", `/api/patient/data/requests/${open.id}/cancel`, { as: u.pat }));
  // One that came by phone.
  const enter = (patientCode: string) => call("POST", "/api/admin/data-requests", { as: u.admin, body: { patientCode, kind: "COPY", note: "Asked by phone" } });
  assert.equal((await enter("999999999")).status, 404);
  ok(await enter("222222222"), 201);
  assert.equal((await listed()).find((x) => x.patientCode === "222222222")!.enteredByAdmin, true);
});

test("a granted deletion removes the patient everywhere and nobody else", async () => {
  await call("POST", "/api/contact", { body: { name: "Pat", email: "PAT@example.com", topic: "Privacy", message: "Please delete everything about me" } });
  ok(await call("PUT", `/api/therapist/patients/${u.pat.id}/fear-profile`, { as: u.doc, body: { fears: { pools: 70, openSea: 0, deepWater: 0, sharks: 0, heights: 0 }, triggers: [], motionSickness: "NONE", goal: "pools" } }));
  ok(await call("POST", `/api/therapist/patients/${u.pat.id}/homework`, { as: u.doc, body: { category: "BREATHING", title: "Slow breathing", instructions: "Five minutes" } }), 201);
  const { request } = ok(await call("POST", "/api/patient/data/requests", { as: u.pat, body: { kind: "DELETION", note: "I don't want this any more" } }), 201);
  const decide = (body: object) => call("POST", `/api/admin/data-requests/${request.id}/decision`, { as: u.admin, body: { answer: "We deleted everything", password: PASSWORD, ...body } });
  assert.equal((await decide({ decision: "COMPLETED", password: "wrong" })).body.code, "WRONG_PASSWORD");
  assert.equal((await decide({ decision: "COMPLETED" })).body.code, "SESSION_RUNNING", "a session ended a moment ago");
  assert.ok(await prisma.user.findUnique({ where: { id: u.pat.id } }));
  await prisma.therapySession.updateMany({ where: { patientId: u.pat.id }, data: { endedAt: new Date(Date.now() - 3600_000), cancelledAt: new Date(Date.now() - 3600_000) } });
  await prisma.therapySession.updateMany({ where: { patientId: u.pat.id, status: "SCHEDULED" }, data: { vrStatus: "NOT_CONNECTED", endedAt: null } });
  const others = { users: await prisma.user.count(), links: await prisma.therapistPatientLink.count({ where: { patientId: u.otherPat.id } }) };
  const auditBefore = await prisma.auditLog.count({ where: { patientId: u.pat.id } });
  ok(await decide({ decision: "COMPLETED" }));

  assert.equal(await prisma.user.count(), others.users - 1);
  assert.equal(await prisma.therapistPatientLink.count({ where: { patientId: u.otherPat.id } }), others.links);
  // Every table that has a column for a patient or a user, also one that somebody adds later.
  const columns = await prisma.$queryRaw<{ table_name: string; column_name: string }[]>`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND data_type = 'uuid' AND table_name <> 'AuditLog'`;
  for (const c of columns) {
    const [{ n }] = await prisma.$queryRawUnsafe<[{ n: number }]>(`SELECT count(*)::int AS n FROM "${c.table_name}" WHERE "${c.column_name}" = $1::uuid`, u.pat.id);
    assert.equal(n, 0, `${c.table_name}.${c.column_name}`);
  }
  assert.equal(await prisma.contactMessage.count(), 0);
  const left = JSON.stringify([await prisma.notification.findMany(), await prisma.dataRequest.findMany()]);
  for (const trace of ["pat Test", u.pat.id, "I don't want this", "birthday"]) assert.ok(!left.includes(trace), trace);
  const kept = await prisma.dataRequest.findUniqueOrThrow({ where: { id: request.id } });
  assert.deepEqual([kept.status, kept.userId, kept.patientCode, kept.answer], ["COMPLETED", null, "111111111", "We deleted everything"]);
  assert.equal(await prisma.dataRequest.count({ where: { patientCode: "111111111", status: "OPEN" } }), 0);
  assert.ok(await prisma.auditLog.count({ where: { patientId: u.pat.id } }) > auditBefore, "the trail stays");
  assert.equal((await call("GET", "/api/profile", { as: u.pat })).status, 401);
  assert.equal((await decide({ decision: "COMPLETED" })).body.code, "INVALID_STATUS");
  await until(() => !logged.some((l) => l.event === "http.unhandled_error"), "no crash", 1000);
});
