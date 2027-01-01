/*
 * Fuzz tests: thousands of made-up inputs that nobody would think of, against every route and the clinical rules.
 * They don't know the right answer, only what must never happen: a crash (500), an answer to somebody who may not have it,
 * a message that shows the inside of the server, or a rule that opens a level it should keep closed.
 *
 * The inputs are the same on every run, so a red test on GitHub is never bad luck. For new ones:
 *   FUZZ_SEED=random FUZZ_RUNS=100 npm run test:fuzz      The seed is printed; use it again to repeat a failure.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { request } from "node:http";
import fc from "fast-check";
import { z } from "zod";
import { base, live, logged, prisma, s, schedule, setUp, tearDown, u, type Who } from "./helpers.js";

const { appRoutes, keyOf } = await import("../src/api/openapi.js");
const { ENDPOINTS } = await import("../src/api/endpoints.js");
const { SCENE_CATALOG, defaultConfig, validateConfig, validateValue } = await import("../src/scenes/catalog.js");
const { closeAfterStop, evaluateGate, visitPasses } = await import("../src/services/gate.js");
const { highestLevel, summarizeExposure } = await import("../src/services/exposure.js");
const { recommend } = await import("../src/services/adaptive.js");
const { buildReport } = await import("../src/services/report.js");
const { TELEMETRY_TYPES } = await import("../src/scenes/telemetry.js");

const seed = process.env.FUZZ_SEED === "random" ? Math.floor(Math.random() * 2 ** 31) : Number(process.env.FUZZ_SEED) || 20261226;
const RUNS = Number(process.env.FUZZ_RUNS) || 6; // per route and person
console.log(`fuzz: FUZZ_SEED=${seed} FUZZ_RUNS=${RUNS}`);

// Made-up people ask for hundreds of emails, which development prints.
const print = console.log;
// Even with an AI model on this computer: made-up requests must not reach it.
process.env.AI_PROVIDER = "";
before(async () => { console.log = (...args: unknown[]) => { if (!String(args[0]).includes("[dev email]")) print(...args); }; await setUp(); });
after(async () => { console.log = print; await tearDown(); await rm(process.env.UPLOAD_DIR!, { recursive: true, force: true }); });

/* ---------------------------------- inputs ---------------------------------- */
const NASTY = ["", " ", "\u0000", "a\u0000b", "\ud800", "\u202e\u200f", "'; DROP TABLE \"User\"; --", "<script>alert(1)</script>", "../../../../etc/passwd", "%00", "%", "_", "\\", "${7*7}", "{{7*7}}", "__proto__", "constructor", "null", "NaN", "1e999", "-0",
  "0000-00-00", "2026-02-30", "9999-12-31T23:59:59.999Z", "+275760-09-13T00:00:00.000Z", "-000001-01-01T00:00:00Z", "2026-12-26T10:00:00+23:59", "١٢٣٤", "👩‍⚕️".repeat(50), "ا".repeat(5000), "a@b.c", "------------------------------------", "00000000-0000-0000-0000-000000000000"];
const nasty = fc.constantFrom(...NASTY);
const number = fc.oneof(fc.integer({ min: -5, max: 200 }), fc.constantFrom(0, -0, 0.5, 2 ** 31, 2 ** 53, 1e308, -1e308, 1e-320));
const junk: fc.Arbitrary<unknown> = fc.oneof(nasty, number, fc.boolean(), fc.constant(null), fc.array(nasty, { maxLength: 3 }), fc.dictionary(nasty, fc.oneof(nasty, number), { maxKeys: 3 }), fc.jsonValue({ maxDepth: 3 }));

type Json = { type?: string | string[]; properties?: Record<string, Json>; required?: string[]; items?: Json; enum?: unknown[]; const?: unknown; anyOf?: Json[]; oneOf?: Json[]; allOf?: Json[]; format?: string; pattern?: string; minimum?: number; maximum?: number; minLength?: number; maxLength?: number; maxItems?: number; minItems?: number; additionalProperties?: Json | boolean };
/** Values that mostly fit the schema: only those get past the first check and reach the code behind it. */
function fits(j: Json): fc.Arbitrary<unknown> {
  if (j.const !== undefined) return fc.constant(j.const);
  if (j.enum) return fc.constantFrom(...j.enum);
  const either = j.anyOf ?? j.oneOf;
  if (either) return fc.oneof(...either.map(fits));
  switch (Array.isArray(j.type) ? j.type[0] : j.type) {
    case "object": {
      const known = fc.record(Object.fromEntries(Object.entries(j.properties ?? {}).map(([k, v]) => [k, fits(v)])), { requiredKeys: j.required ?? [] });
      return typeof j.additionalProperties === "object" ? fc.dictionary(fc.oneof(fc.constantFrom("exposureStage", "waterDepth", "intensity"), nasty), fits(j.additionalProperties), { maxKeys: 4 }) : known;
    }
    case "array": return fc.array(fits(j.items ?? {}), { minLength: j.minItems ?? 0, maxLength: Math.min(j.maxItems ?? 4, Math.max(4, j.minItems ?? 0)) });
    case "integer": return fc.oneof(fc.integer({ min: Math.max(j.minimum ?? -10, -(2 ** 31)), max: Math.min(j.maximum ?? 1000, 2 ** 31 - 1) }), fc.constantFrom(j.minimum ?? 0, j.maximum ?? 1));
    case "number": return fc.oneof(fc.double({ min: j.minimum ?? -10, max: j.maximum ?? 1000, noNaN: true }), fc.constantFrom(j.minimum ?? 0, j.maximum ?? 1));
    case "boolean": return fc.boolean();
    case "null": return fc.constant(null);
    case "string": {
      if (j.format === "uuid") return fc.constantFrom(...ids);
      if (j.format === "email") return fc.constantFrom("doc@example.com", "pat@example.com", "nobody@example.com");
      if (j.format?.startsWith("date")) return fc.oneof(fc.date({ min: new Date("1890-01-01"), max: new Date("2100-01-01") }).map((d) => d.toISOString()), nasty);
      if (j.pattern) { try { return fc.oneof(fc.stringMatching(new RegExp(j.pattern)), nasty); } catch { /* a pattern fast-check can't read */ } }
      const min = j.minLength ?? 0, max = Math.max(min, Math.min(j.maxLength ?? 200, 5000));
      const sized = (text: string) => text.padEnd(min, "x").slice(0, max);
      return fc.oneof(nasty.map(sized), fc.fullUnicodeString({ minLength: min, maxLength: Math.min(max, min + 20) }).map(sized), fc.constantFrom(...ids).map(sized));
    }
    default: return junk;
  }
}
let ids: string[] = ["00000000-0000-0000-0000-000000000000"];
/** Mostly fitting, sometimes with one field spoiled or one too many, sometimes nonsense. */
function bodies(schema: z.ZodType | undefined): fc.Arbitrary<unknown> {
  if (!schema) return fc.oneof(fc.constant(undefined), junk);
  const good = fits(z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as Json);
  const spoiled = fc.tuple(good, fc.nat(), nasty, junk).map(([value, at, name, bad]) => {
    if (typeof value !== "object" || value === null) return bad;
    const keys = Object.keys(value);
    return { ...value, [keys.length && at % 3 ? keys[at % keys.length]! : name]: bad };
  });
  return fc.oneof({ weight: 5, arbitrary: good }, { weight: 3, arbitrary: spoiled }, { weight: 1, arbitrary: junk });
}

/* ---------------------------------- the server ---------------------------------- */
const INSIDE = /prisma|node_modules|\bat .+:\d+:\d+|postgres|ECONN|SELECT |INSERT |passwordHash|totpSecret|storageKey/i;
let visitor = 0;
type Call = { method: string; path: string; as?: Who | undefined; bearer?: string | undefined; body?: unknown };
async function send(c: Call) {
  const v = ++visitor;
  const response = await fetch(base + c.path, {
    method: c.method, signal: AbortSignal.timeout(10_000),
    // Everybody comes from an address of their own, so that the limits per address don't end the test early.
    headers: { "X-Forwarded-For": `10.${(v >> 16) & 255}.${(v >> 8) & 255}.${v & 255}`, ...(c.as ? { Cookie: c.as.cookie } : {}), ...(c.bearer ? { Authorization: `Bearer ${c.bearer}` } : {}), ...(c.body !== undefined ? { "Content-Type": "application/json" } : {}) },
    ...(c.body !== undefined && c.method !== "GET" ? { body: JSON.stringify(c.body) } : {}),
  });
  if (response.headers.get("content-type")?.includes("event-stream")) { await response.body?.cancel(); return { status: response.status, text: "" }; }
  return { status: response.status, text: await response.text() };
}
const describeCall = (c: Call, answer: { status: number; text: string }) =>
  `${c.method} ${c.path} ${JSON.stringify(c.body)?.slice(0, 600)} -> ${answer.status} ${answer.text.slice(0, 200)} ${JSON.stringify(logged.filter((l) => l.event === "http.unhandled_error").at(-1) ?? "").slice(0, 700)}`;

const byRole = { doc: "THERAPIST", otherDoc: "THERAPIST", pat: "PATIENT", otherPat: "PATIENT", admin: "ADMIN" } as const;
type Name = keyof typeof byRole;

test("no route crashes, answers the wrong person or shows its inside", { timeout: 1_200_000 }, async (t) => {
  const people = await prisma.user.findMany({ select: { id: true, tokenVersion: true, accountStatus: true, passwordHash: true } });
  const links = await prisma.therapistPatientLink.findMany();
  const scenes = await prisma.scene.findMany({ select: { id: true, headsetAvailable: true } });
  const reached = new Map<string, number>();
  const failures: string[] = [];
  let count = 0;
  for (const route of appRoutes()) {
    const endpoint = ENDPOINTS[keyOf(route)]!;
    // What an earlier route may have changed: people signed out, suspended or unlinked, or a scene switched off.
    for (const { id, ...rest } of people) await prisma.user.update({ where: { id }, data: { ...rest, totpEnabledAt: null, totpSecret: null } });
    await prisma.featureFlag.deleteMany();
    for (const scene of scenes) await prisma.scene.update({ where: { id: scene.id }, data: scene });
    for (const l of links) await prisma.therapistPatientLink.update({ where: { id: l.id }, data: { status: "ACTIVE" } });
    const needsSession = /sessions|\/vr\//.test(route.path);
    const session = needsSession ? await live() : null, planned = needsSession ? await schedule() : null;
    const recent = async (rows: Promise<{ id: string }[]>) => (await rows).map((r) => r.id);
    const latest = { orderBy: { createdAt: "desc" }, take: 3, select: { id: true } } as const;
    const own: Record<string, string[]> = {
      sessions: [...(session ? [session.id, planned!] : []), ...(await recent(prisma.therapySession.findMany({ where: { patientId: u.pat.id }, ...latest })))],
      patients: [u.pat.id], requests: links.map((l) => l.id), therapists: route.path.includes("admin") ? [u.doc.id] : links.map((l) => l.id),
      homework: await recent(prisma.homeworkTask.findMany(latest)), recommendations: await recent(prisma.exposureRecommendation.findMany(latest)),
      commands: await recent(prisma.sceneCommand.findMany(latest)), notifications: await recent(prisma.notification.findMany(latest)), scenes: ["aquaphobia-poolside"], flags: ["scene.aquaphobia-poolside", "ai.assistant"],
    };
    ids = [...new Set([...Object.values(own).flat(), s.pool, u.doc.id, u.pat.id, "00000000-0000-0000-0000-000000000000"])].filter((v) => /^[0-9a-f-]{36}$/.test(v));

    const names = [...route.path.matchAll(/([\w-]+)\/:(\w+)/g)];
    const params = fc.record(Object.fromEntries(names.map(([, group, name]) => {
      const real = own[group!]?.length ? own[group!]! : ids;
      return [name!, name === "decision" ? fc.constantFrom("approve", "modify", "reject", "x") : fc.oneof({ weight: 6, arbitrary: fc.constantFrom(...real) }, { weight: 1, arbitrary: fc.constantFrom(...ids) }, { weight: 1, arbitrary: nasty.filter((v) => v !== "" && v !== "." && v !== ".." && v !== "\ud800") })];
    })));
    const shape = endpoint.query ? (z.toJSONSchema(endpoint.query, { io: "input", unrepresentable: "any" }) as Json) : null;
    const text = (v: unknown) => (typeof v === "string" ? v.toWellFormed() : JSON.stringify(v) ?? "");
    const query = shape ? fc.oneof({ weight: 3, arbitrary: fits(shape) }, { weight: 2, arbitrary: fc.dictionary(fc.constantFrom(...Object.keys(shape.properties ?? { x: 0 }), "x"), fc.oneof(nasty, number)) }).map((q) => new URLSearchParams(Object.entries(q as object).filter(([, v]) => v !== undefined).map(([k, v]) => [k, text(v)])).toString()) : fc.constant("");

    for (const who of [...(Object.keys(byRole) as Name[]), null]) {
      const property = fc.asyncProperty(params, query, bodies(endpoint.body), async (p, q, body) => {
        const path = route.path.replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(String((p as Record<string, unknown>)[name]))) + (q ? `?${q}` : "");
        const c: Call = { method: route.method, path, as: who ? u[who] : undefined, bearer: route.headset && who === "doc" ? session!.token : undefined, body: route.method === "GET" ? undefined : body };
        const answer = await send(c); count++;
        if (answer.status < 400) reached.set(keyOf(route), (reached.get(keyOf(route)) ?? 0) + 1);
        const wrong = (what: string) => assert.fail(`${what}, as ${who ?? "nobody"}: ${describeCall(c, answer)}`);
        if (answer.status >= 500 && !answer.text.includes("AI_NOT_CONFIGURED")) wrong("it crashed");
        if (answer.status >= 400 && INSIDE.test(answer.text.replace(/"path":"[^"]*"/g, ""))) wrong("the message shows the inside of the server");
        // An unreadable body is refused before anybody asks who sent it.
        const unreadable = answer.status === 400 && /"BAD_(JSON|REQUEST)"/.test(answer.text);
        if (route.signedIn && !who && answer.status !== 401 && answer.status !== 429 && !unreadable) wrong("it answered somebody who isn't signed in");
        if (route.roles && who && !route.roles.includes(byRole[who]) && ![401, 403, 429].includes(answer.status) && !unreadable) wrong("it answered the wrong role");
        // What belongs to doc and pat is nobody else's business.
        const theirs = names.some(([, group, name]) => ["sessions", "patients"].includes(group!) && own[group!]!.includes(String((p as Record<string, unknown>)[name!])));
        if (theirs && (who === "otherDoc" || who === "otherPat") && answer.status < 400) wrong("it answered an outsider");
      });
      const result = await fc.check(property, { seed, numRuns: RUNS, endOnFailure: true });
      if (result.failed) failures.push(String((result as { errorInstance?: Error; error?: string }).errorInstance ?? result.error).split("\n")[0]!);
    }
  }
  t.diagnostic(`${count} requests; ${reached.size} of ${appRoutes().length} routes also gave a normal answer`);
  assert.deepEqual([...new Set(failures)], [], "see above");
  // A fuzz test that only ever gets "400" tests nothing: most routes must have been really used.
  assert.ok(reached.size >= appRoutes().length * 0.5, `only ${reached.size} routes were reached: ${appRoutes().map(keyOf).filter((k) => !reached.has(k)).join(", ")}`);
});

test("broken requests get an error, not a crash", async () => {
  const { port } = new URL(base);
  const raw = (method: string, path: string, headers: Record<string, string>, body?: string | Buffer) => new Promise<number>((resolve, reject) => {
    const r = request({ host: "127.0.0.1", port, method, path, headers: { "X-Forwarded-For": "10.250.0.1", ...headers } }, (res) => { res.resume(); res.on("end", () => resolve(res.statusCode!)); });
    r.on("error", reject); r.end(body);
  });
  const JSON_TYPE = { "Content-Type": "application/json", Cookie: u.doc.cookie };
  const deep = "[".repeat(40_000) + "]".repeat(40_000);
  const cases: [string, string, Record<string, string>, (string | Buffer)?][] = [
    ["POST", "/api/sessions", JSON_TYPE, "{"], ["POST", "/api/sessions", JSON_TYPE, "null"], ["POST", "/api/sessions", JSON_TYPE, deep], ["POST", "/api/sessions", JSON_TYPE, Buffer.from([0xff, 0xfe, 0x00])],
    ["POST", "/api/sessions", { ...JSON_TYPE, "Content-Type": "application/json; charset=koi8-r" }, "{}"], ["POST", "/api/sessions", { ...JSON_TYPE, "Content-Encoding": "gzip" }, "not gzip"], ["POST", "/api/sessions", { ...JSON_TYPE, "Content-Encoding": "strange" }, "{}"],
    ["POST", "/api/sessions", { Cookie: u.doc.cookie, "Content-Type": "text/plain" }, "hello"], ["POST", "/api/sessions", { Cookie: u.doc.cookie }],
    ["POST", "/api/sessions", JSON_TYPE, `{"__proto__":{"role":"ADMIN"},"constructor":{"prototype":{"x":1}}}`], ["POST", "/api/contact", JSON_TYPE, `"${"x".repeat(200_000)}"`],
    ["GET", "/api/sessions/%E0%A4%A", JSON_TYPE], ["GET", "/api/scenes/%00", JSON_TYPE], ["GET", "/api/scenes/%", JSON_TYPE], ["GET", "//api//sessions", JSON_TYPE], ["GET", "/api/sessions?limit[]=1&limit[x]=2", JSON_TYPE],
    ["GET", "/api/sessions", { Cookie: "mindscene_session=%E0%A4%A; ;;=;a" }], ["GET", "/api/sessions", { Cookie: "x=".repeat(3000) }], ["GET", "/api/vr/session", { Authorization: "Bearer" }], ["GET", "/api/vr/session", { Authorization: "Bearer a.b.c" }],
    ["PATCH", "/api/auth/login", JSON_TYPE, "{}"], ["OPTIONS", "/api/sessions", { Origin: "https://evil.example" }], ["HEAD", "/api/sessions", JSON_TYPE],
  ];
  const wrong: string[] = [];
  for (const [method, path, headers, body] of cases) { const status = await raw(method, path, headers, body); if (status >= 500) wrong.push(`${method} ${path} ${JSON.stringify({ ...headers, Cookie: undefined })} ${String(body).slice(0, 40)} -> ${status}`); }
  assert.deepEqual(wrong, []);
  assert.equal(({} as { role?: string }).role, undefined, "nothing leaked into every object");
});

/* ---------------------------------- the rules ---------------------------------- */
const many = { seed, numRuns: Math.max(1000, RUNS * 100) };
const suds = fc.option(fc.integer({ min: 0, max: 100 }), { nil: null });
const level = fc.record({ level: fc.integer({ min: 1, max: 11 }), seconds: fc.integer({ min: 0, max: 2000 }), sudsFirst: suds, sudsPeak: suds, sudsLast: suds, ratings: fc.nat(20), stopRequests: fc.nat(3) });
const rule = fc.record({ maxEndSuds: fc.integer({ min: 0, max: 100 }), maxPeakSuds: fc.integer({ min: 0, max: 100 }), minStageSeconds: fc.integer({ min: 0, max: 1800 }), minSuccessfulVisits: fc.integer({ min: 1, max: 5 }), maxStopRequests: fc.nat(3), maxLevelJump: fc.integer({ min: 1, max: 3 }), levelCeiling: fc.option(fc.integer({ min: 1, max: 11 }), { nil: null }) });
const history = fc.array(fc.record({ levels: fc.uniqueArray(level, { selector: (l) => l.level, maxLength: 5 }) }), { maxLength: 6 });

test("the stage gate never opens more than the rule allows", () => {
  fc.assert(fc.property(history, rule, fc.integer({ min: 1, max: 11 }), (h, r, target) => {
    const gate = evaluateGate(h, r, target);
    const passed = Math.max(0, ...h.flatMap((x) => x.levels.filter((l) => visitPasses(l, r)).map((l) => l.level)));
    assert.ok(gate.maxAllowedLevel <= Math.max(1, passed + r.maxLevelJump), "further than one step from what went well");
    if (r.levelCeiling != null) assert.ok(gate.maxAllowedLevel <= Math.max(1, r.levelCeiling), "above the ceiling");
    assert.equal(gate.allowed, target <= gate.maxAllowedLevel);
    if (!gate.allowed && target > 1) assert.ok(gate.criteria.some((c) => !c.met), `closed, but every reason is met: ${JSON.stringify(gate)}`);
    // A stop can only ever close.
    const last = h.at(-1); if (last) { const after = closeAfterStop(gate, last); assert.ok(after.maxAllowedLevel <= gate.maxAllowedLevel && (gate.allowed || !after.allowed)); }
  }), many);
});

test("a scene never gets a value it can't have", () => {
  for (const scene of SCENE_CATALOG) {
    const keys = scene.parameters.map((p) => p.key), start = defaultConfig(scene.parameters);
    fc.assert(fc.property(fc.dictionary(fc.oneof(fc.constantFrom(...keys), nasty), fc.oneof(junk, number), { maxKeys: 5 }), (changes) => {
      const result = validateConfig(scene.parameters, changes, start);
      if (!result.ok) return void assert.ok(result.errors.length);
      assert.deepEqual(Object.keys(result.config).sort(), [...keys].sort());
      for (const p of scene.parameters) assert.equal(validateValue(p, result.config[p.key]), null);
    }), { ...many, numRuns: 400 });
  }
});

test("whatever a headset sends, results, reports and recommendations stay within the rules", () => {
  const at = fc.date({ min: new Date("2026-01-01"), max: new Date("2026-01-02") });
  const event = fc.record({ type: fc.constantFrom(...TELEMETRY_TYPES).map((t) => `vr.${t}`), createdAt: at, payload: fc.oneof(junk, fc.record({ occurredAt: fc.oneof(at.map((d) => d.toISOString()), nasty), suds: fc.oneof(number, junk), from: fc.integer({ min: 1, max: 11 }), to: fc.integer({ min: 1, max: 11 }), level: junk, parameter: nasty, value: junk, state: nasty }, { requiredKeys: [] })) });
  const scenes = SCENE_CATALOG.filter((x) => highestLevel(x.parameters) > 1);
  fc.assert(fc.property(fc.constantFrom(...scenes), fc.array(fc.array(event, { maxLength: 25 }), { minLength: 1, maxLength: 3 }), rule, fc.constantFrom(...(["CALM", "COPING", "AVOIDANT", "OVERWHELMED", null] as const)), fc.option(fc.nat(10), { nil: null }), (scene, sessions, r, observation, anxiety) => {
    const summaries = sessions.map((events) => summarizeExposure(events, 1, new Date("2026-01-02")));
    for (const x of summaries) for (const l of x.levels) {
      assert.ok(Number.isFinite(l.seconds) && l.seconds >= 0 && l.stopRequests >= 0);
      for (const v of [l.sudsFirst, l.sudsPeak, l.sudsLast]) assert.ok(v == null || (v >= 0 && v <= 100), `a rating of ${v}`);
      if (l.sudsPeak != null && l.sudsLast != null) assert.ok(l.sudsPeak >= l.sudsLast, "the highest rating is below the last one");
    }
    const config = defaultConfig(scene.parameters);
    const next = recommend({ parameters: scene.parameters, config, history: summaries, rule: r, anxietyBefore: anxiety, anxietyAfter: anxiety, observation, feedbackPace: null, preferences: {}, homework: null });
    if (next.factors.some((f) => f.effect === "ease")) { 
      assert.equal(next.direction, "EASE");
      assert.ok(next.proposedLevel <= Math.max(1, next.currentLevel - 1), "easier must be below the level that was too hard");
      // The level is compared with the one practised: the session may have ended on a lower one than that.
      assert.ok(next.changes.every((c) => c.category === "LEVEL" || !c.raisesExposure), "easier must never come back as harder");
    }
    if (next.direction === "ADVANCE") assert.ok(evaluateGate(summaries, r, next.proposedLevel).allowed, "it proposes a level the gate keeps closed");
    assert.ok(validateConfig(scene.parameters, Object.fromEntries(next.changes.map((c) => [c.parameter, c.value])), config).ok, `it proposes a value the scene can't have: ${JSON.stringify(next.changes)}`);
    for (const language of ["en", "ar"] as const) {
      const report = JSON.stringify(buildReport({ scene, startedAt: new Date("2026-01-01"), endedAt: new Date("2026-01-02"), plannedMinutes: 30, summary: summaries.at(-1)! }, language));
      assert.ok(!/undefined|NaN|\[object/.test(report.replaceAll('"NaN"', "")), report);
    }
  }), { ...many, numRuns: 1000 });
});
