/* Emails through a real SMTP conversation, sending the link again, and the way back in without phone and recovery codes. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server, type Socket } from "node:net";
import type { AddressInfo } from "node:net";
import { PASSWORD, call, logged, ok, prisma, setUp, tearDown, u, until } from "./helpers.js";

const { totp, currentStep, resetTwoFactor } = await import("../src/services/twoFactor.js");
const { checkMailSettings } = await import("../src/utils/mailer.js");
const { SYSTEM_ACTOR } = await import("../src/services/audit.js");

/** The smallest mail server that nodemailer accepts. */
const inbox: { to: string; raw: string; text: string }[] = [];
let refuse = false; let smtp: Server; const sockets = new Set<Socket>();
const decode = (raw: string) => raw.split(/\r\n(?=--)/).map((part) => {
  const [head = "", ...body] = part.split("\r\n\r\n"); const content = body.join("\r\n\r\n");
  if (/base64/i.test(head)) return Buffer.from(content, "base64").toString("utf8");
  return /quoted-printable/i.test(head) ? Buffer.from(content.replace(/=\r\n/g, "").replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), "latin1").toString("utf8") : content;
}).join("\n");
before(async () => {
  await setUp();
  smtp = createServer((socket) => {
    sockets.add(socket); socket.on("error", () => {});
    let to = "", data: string | null = null, buffer = "";
    const say = (line: string) => socket.write(`${line}\r\n`);
    say("220 test");
    socket.on("data", (chunk) => {
      buffer += chunk.toString("latin1");
      for (;;) {
        if (data !== null) {
          const end = buffer.indexOf("\r\n.\r\n"); if (end < 0) return;
          inbox.push({ to, raw: buffer.slice(0, end), text: decode(buffer.slice(0, end)) }); buffer = buffer.slice(end + 5); data = null; say("250 ok"); continue;
        }
        const end = buffer.indexOf("\r\n"); if (end < 0) return;
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 2);
        if (/^EHLO/i.test(line)) say("250 test");
        else if (/^RCPT/i.test(line)) { to = line.match(/<(.+)>/)![1]!; say(refuse ? `550 no such mailbox ${to}` : "250 ok"); }
        else if (/^DATA/i.test(line)) { data = ""; say("354 go"); }
        else if (/^QUIT/i.test(line)) { say("221 bye"); socket.end(); }
        else say("250 ok");
      }
    });
  });
  await new Promise<void>((resolve) => { smtp.listen(0, "127.0.0.1", () => resolve()); });
  process.env.SMTP_URL = `smtp://127.0.0.1:${(smtp.address() as AddressInfo).port}`;
  process.env.MAIL_FROM = "MindWell <no-reply@example.com>";
});
after(async () => { delete process.env.SMTP_URL; for (const s of sockets) s.destroy(); smtp.close(); await tearDown(); });

const mailTo = async (to: string, count = 1) => { await until(() => inbox.filter((m) => m.to === to).length >= count, `email ${count} to ${to}`); return inbox.filter((m) => m.to === to)[count - 1]!; };
const tokenIn = (mail: { text: string }) => mail.text.match(/token=([\w-]+)/)![1]!;
const register = (email: string) => call("POST", "/api/auth/register", { body: { email, password: PASSWORD, firstName: "Click-here", lastName: "Advert", role: "PATIENT" } });

test("a new account is confirmed with the link from the email, and the link can be sent again", async () => {
  ok(await register("new@example.com"), 201);
  const first = await mailTo("new@example.com");
  assert.match(first.text, /Please confirm your email/); assert.match(first.text, /يرجى تأكيد بريدك/);
  assert.ok(!/Click-here|Advert|therap|phobia|patient/i.test(first.text), "nothing a person typed, nothing about therapy");
  assert.equal((await call("POST", "/api/auth/login", { body: { email: "new@example.com", password: PASSWORD } })).body.code, "EMAIL_NOT_VERIFIED");

  const known = await call("POST", "/api/auth/resend-verification", { body: { email: "new@example.com" } });
  const second = await mailTo("new@example.com", 2);
  assert.equal((await call("GET", `/api/auth/verify-email?token=${tokenIn(first)}`)).status, 400, "the older link stops working");
  ok(await call("GET", `/api/auth/verify-email?token=${tokenIn(second)}`));
  assert.ok((await call("POST", "/api/auth/login", { body: { email: "new@example.com", password: PASSWORD } })).cookie);

  // Nobody can find out who has an account, and a confirmed account gets nothing.
  const before = inbox.length;
  for (const email of ["nobody@example.com", "new@example.com"]) assert.deepEqual(ok(await call("POST", "/api/auth/resend-verification", { body: { email } })), known.body);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(inbox.length, before);
});

test("a password is reset with the link from the email", async () => {
  ok(await call("POST", "/api/auth/forgot-password", { body: { email: "otherpat@example.com" } }));
  const token = tokenIn(await mailTo("otherpat@example.com"));
  ok(await call("POST", "/api/auth/reset-password", { body: { token, newPassword: "Another1!" } }));
  assert.ok((await call("POST", "/api/auth/login", { body: { email: "otherpat@example.com", password: "Another1!" } })).cookie);
});

test("when the mail server refuses, the account still exists, somebody is alerted, and no address is logged", async () => {
  refuse = true;
  ok(await register("lost@example.com"), 201);
  await until(() => logged.some((l) => l.event === "email.failed"), "the alert");
  refuse = false;
  assert.equal(logged.find((l) => l.event === "email.failed")!.alert, true);
  assert.ok(!JSON.stringify(logged).includes("@example.com"));
});

test("production doesn't start without a mail server", () => {
  const { SMTP_URL, NODE_ENV } = process.env;
  try { process.env.NODE_ENV = "production"; delete process.env.SMTP_URL; assert.throws(checkMailSettings, /SMTP_URL/); }
  finally { process.env.NODE_ENV = NODE_ENV; process.env.SMTP_URL = SMTP_URL; }
});

test("lost phone and recovery codes: only another administrator can reset it, with password and reason", async () => {
  const { secret } = ok(await call("POST", "/api/auth/2fa/setup", { as: u.doc, body: { password: PASSWORD } }));
  ok(await call("POST", "/api/auth/2fa/enable", { as: u.doc, body: { code: totp(secret, currentStep()) } }));
  const reset = (as: typeof u.doc | undefined, change: object = {}) => call("POST", "/api/admin/two-factor/reset", { ...(as ? { as } : {}), body: { email: "Doc@example.com", password: PASSWORD, reason: "Called on the clinic's number", ...change } });
  assert.equal((await reset(undefined)).status, 401);
  for (const as of [u.doc, u.otherDoc, u.pat]) assert.equal((await reset(as)).status, 403);
  assert.equal((await reset(u.admin, { password: "wrong" })).body.code, "WRONG_PASSWORD");
  assert.equal((await reset(u.admin, { reason: "lost" })).body.code, "VALIDATION_ERROR");
  assert.equal((await reset(u.admin, { email: "admin@example.com" })).body.code, "OWN_ACCOUNT");
  assert.equal((await reset(u.admin, { email: "pat@example.com" })).body.code, "NOT_FOUND", "patients don't have it");
  assert.equal((await reset(u.admin, { email: "otherdoc@example.com" })).body.code, "NOT_ON");
  assert.ok((await prisma.user.findUniqueOrThrow({ where: { id: u.doc.id } })).totpEnabledAt, "nothing happened so far");

  // Five refused attempts are the limit, also for an administrator's session that somebody else is using.
  assert.equal((await reset(u.admin)).status, 429);
  await resetTwoFactor({ id: u.admin.id, role: "ADMIN" }, "doc@example.com", "Called on the clinic's number");
  assert.equal((await call("GET", "/api/dashboard", { as: u.doc })).status, 401, "signed out everywhere");
  assert.equal(await prisma.recoveryCode.count({ where: { userId: u.doc.id } }), 0);
  assert.match((await mailTo("doc@example.com")).text, /two-step sign-in/);
  assert.equal(await prisma.notification.count({ where: { userId: u.doc.id, type: "auth.two_factor_reset" } }), 1);
  const entry = await prisma.auditLog.findFirstOrThrow({ where: { action: "auth.two_factor_reset" } });
  assert.deepEqual([entry.actorId, entry.entityId, entry.reason], [u.admin.id, u.doc.id, "Called on the clinic's number"]);

  // Where it is required, the password alone then leads only to setting it up again.
  const { cookie } = await call("POST", "/api/auth/login", { body: { email: "doc@example.com", password: PASSWORD } });
  process.env.REQUIRE_TWO_FACTOR = "true";
  try { assert.equal((await call("GET", "/api/dashboard", { as: { id: u.doc.id, cookie: cookie! } })).body.code, "TWO_FACTOR_SETUP_REQUIRED"); } finally { delete process.env.REQUIRE_TWO_FACTOR; }

  // The way for the only administrator: a command on the server.
  const own = ok(await call("POST", "/api/auth/2fa/setup", { as: u.otherDoc, body: { password: PASSWORD } }));
  ok(await call("POST", "/api/auth/2fa/enable", { as: u.otherDoc, body: { code: totp(own.secret, currentStep()) } }));
  await resetTwoFactor(SYSTEM_ACTOR, "otherdoc@example.com", "Command on the server");
  assert.equal((await prisma.auditLog.findFirstOrThrow({ where: { action: "auth.two_factor_reset", entityId: u.otherDoc.id } })).actorRole, "SYSTEM");
});
