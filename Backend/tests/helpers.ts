/* Shared by the API tests: a server, one account per role, and requests as one of them. */
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

if (!process.env.TEST_DATABASE_URL) throw new Error("Set TEST_DATABASE_URL to an empty test database to run the API tests.");
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.JWT_SECRET ||= "test-secret";
process.env.NODE_ENV = "test";
// Never the folder and key of a real installation.
process.env.UPLOAD_DIR = path.join(tmpdir(), "mindscene-test-uploads");
process.env.DOCUMENT_KEY = "only-for-the-tests-".repeat(3);
// Lets each pairing come from an address of its own; the limit of ten a minute is per address.
process.env.TRUST_PROXY = "1";

const { default: app } = await import("../src/app.js");
export const { prisma } = await import("../src/lib/prisma.js");
const { syncSceneCatalog } = await import("../src/services/scenes.js");
const { startSessionHub, stopSessionHub } = await import("../src/services/sessionHub.js");
const { hashPassword } = await import("../src/utils/password.js");
const { LEGAL_VERSION } = await import("../src/services/consent.js");
const { setLogSink } = await import("../src/lib/logger.js");

/** Every line the server logged. */
export const logged: Record<string, any>[] = [];
setLogSink((_level, line) => { logged.push(JSON.parse(line)); });

export type Who = { id: string; cookie: string };
export const u = {} as Record<"doc" | "otherDoc" | "pat" | "otherPat" | "admin", Who>;
export const s: Record<string, any> = {};
export const PASSWORD = "Passw0rd!";
/** What the last step of the sign-up sends. */
export const consent = { version: LEGAL_VERSION, language: "en", terms: true, privacy: true, healthData: true };
let server: Server;
export let base = "";

export async function call(method: string, path: string, opts: { body?: unknown; as?: Who; bearer?: string; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...opts.headers };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.as) headers.Cookie = opts.as.cookie;
  if (opts.bearer) headers.Authorization = `Bearer ${opts.bearer}`;
  const response = await fetch(base + path, { method, headers, ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}) });
  const text = await response.text();
  let body: any = text;
  try { body = JSON.parse(text); } catch { /* not JSON */ }
  return { status: response.status, body, headers: response.headers, cookie: response.headers.get("set-cookie")?.split(";")[0] };
}
export const ok = (r: { status: number; body: any }, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.body)); return r.body; };
export async function until(check: () => Promise<boolean> | boolean, what: string, ms = 20_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await check()) return; await new Promise((r) => setTimeout(r, 100)); }
  throw new Error(`Timed out waiting for ${what}`);
}

export async function setUp() {
  await prisma.$executeRawUnsafe(`TRUNCATE "FeatureFlag","AuditLog","RetentionRun","Scene","User" CASCADE`);
  await syncSceneCatalog();
  await startSessionHub();
  await new Promise<void>((resolve) => { server = app.listen(0, () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const passwordHash = await hashPassword(PASSWORD);
  for (const [key, role] of [["doc", "THERAPIST"], ["otherDoc", "THERAPIST"], ["pat", "PATIENT"], ["otherPat", "PATIENT"], ["admin", "ADMIN"]] as const) {
    const user = await prisma.user.create({ data: {
      email: `${key}@example.com`.toLowerCase(), passwordHash, firstName: key, lastName: "Test", role, accountStatus: "ACTIVE", emailVerifiedAt: new Date(),
      ...(role === "THERAPIST" ? { therapistProfile: { create: { verificationStatus: "APPROVED" } } } : {}), ...(role === "PATIENT" ? { patientProfile: { create: { patientCode: key === "pat" ? "111111111" : "222222222" } } } : {}),
    } });
    if (role !== "ADMIN") await prisma.consent.createMany({ data: (["TERMS", "PRIVACY", ...(role === "PATIENT" ? ["HEALTH_DATA" as const] : [])] as const).map((kind) => ({ userId: user.id, kind, version: LEGAL_VERSION, language: "en" })) });
    u[key] = { id: user.id, cookie: (await call("POST", "/api/auth/login", { body: { email: user.email, password: PASSWORD } })).cookie! };
  }
  await prisma.therapistPatientLink.createMany({ data: [
    { therapistId: u.doc.id, patientId: u.pat.id, status: "ACTIVE", respondedAt: new Date() }, { therapistId: u.otherDoc.id, patientId: u.otherPat.id, status: "ACTIVE", respondedAt: new Date() },
  ] });
  s.pool = (await prisma.scene.findUniqueOrThrow({ where: { slug: "aquaphobia-poolside" } })).id;
}
export async function tearDown() { server.close(); server.closeAllConnections(); await stopSessionHub(); await prisma.$disconnect(); }

export const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
/** A time of its own for every session: nobody can be booked twice for the same time. */
let slots = 0;
export const nextSlot = () => new Date(Date.now() + 3600_000 + slots++ * 30 * 60_000).toISOString();
export async function schedule(stage = 1) {
  const id = ok(await call("POST", "/api/sessions", { as: u.doc, body: { patientId: u.pat.id, sceneId: s.pool, scheduledAt: nextSlot(), sceneConfig: { exposureStage: stage } } }), 201).session.id as string;
  ok(await call("PATCH", `/api/sessions/${id}`, { as: u.doc, body: { checklist: { consent: true, healthScreening: true, stopSignal: true }, anxietyBefore: 6 } }));
  return id;
}
let pairings = 0;
export async function pair(id: string) {
  const { pairingCode } = ok(await call("POST", `/api/sessions/${id}/vr/pairing`, { as: u.doc }), 201);
  return ok(await call("POST", "/api/vr/connect", { body: { pairingCode, deviceName: "Quest" }, headers: { "X-Forwarded-For": `10.0.0.${++pairings}` } })).token as string;
}
/** A started session with a connected headset. */
export async function live() {
  const id = await schedule();
  const token = await pair(id);
  ok(await call("POST", `/api/sessions/${id}/start`, { as: u.doc }));
  return { id, token };
}
