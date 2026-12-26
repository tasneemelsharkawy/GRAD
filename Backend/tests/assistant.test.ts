/* The AI scene assistant, with a stand-in for Ollama: what is sent, what comes back, and what the server lets through. */
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { call, live, logged, ok, prisma, schedule, setUp, tearDown, u } from "./helpers.js";

const { getAssistantProvider } = await import("../src/services/assistant/index.js");
const { REFUSALS, checkProposal, hasPersonalData, makesHarder } = await import("../src/services/assistant/check.js");
const { PROMPT_VERSION } = await import("../src/services/assistant/ollama.js");
const { SCENE_CATALOG, defaultConfig } = await import("../src/scenes/catalog.js");

let answer: unknown, status = 200, requests: any[] = [], meanwhile: (() => Promise<unknown>) | null = null;
const ollama = createServer((req, res) => {
  let body = "";
  req.on("data", (part) => { body += part; });
  req.on("end", async () => {
    if (req.url === "/api/tags") return res.end(JSON.stringify({ models: [{ name: "test:4b", digest: "abc123" }] }));
    requests.push(JSON.parse(body));
    await meanwhile?.();
    res.statusCode = status;
    res.end(JSON.stringify({ message: { content: typeof answer === "string" ? answer : JSON.stringify(answer) } }));
  });
});
const propose = (intent: string, changes: Record<string, unknown>) => ({ kind: "proposal", intent, changes: Object.entries(changes).map(([parameter, value]) => ({ parameter, value })) });
const ask = (id: string, instruction = "Move further from the pool", as = u.doc) => call("POST", `/api/sessions/${id}/assistant`, { as, body: { instruction } });
const commands = async (id: string) => ok(await call("GET", `/api/sessions/${id}/commands`, { as: u.doc })).commands as any[];
const switchTo = (enabled: boolean) => call("PUT", "/api/admin/flags/ai.assistant", { as: u.admin, body: { enabled, reason: "Trying it in development" } });

let session: { id: string; token: string };
before(async () => {
  await setUp();
  await new Promise<void>((resolve) => { ollama.listen(0, "127.0.0.1", resolve); });
  Object.assign(process.env, { AI_PROVIDER: "ollama", OLLAMA_MODEL: "test:4b", OLLAMA_BASE_URL: `http://127.0.0.1:${(ollama.address() as AddressInfo).port}` });
  session = await live();
});
beforeEach(() => { answer = propose("easier", { distanceFromPool: 7 }); status = 200; requests = []; meanwhile = null; });
after(async () => { ollama.close(); ollama.closeAllConnections(); await tearDown(); });

test("it is off until an administrator switches it on, and the switch works at once", async () => {
  assert.equal((await ask(session.id)).body.code, "AI_NOT_CONFIGURED");
  ok(await switchTo(true));
  assert.deepEqual(ok(await call("GET", "/api/assistant/status", { as: u.doc })), { configured: true, provider: "ollama" });
  ok(await switchTo(false));
  assert.equal((await ask(session.id)).body.code, "AI_NOT_CONFIGURED");
  assert.equal(requests.length, 0);
  ok(await switchTo(true));
});

test("production, a missing NODE_ENV, another computer and a cloud model are all refused", async () => {
  const saved = { ...process.env };
  try {
    for (const env of ["production", "staging", undefined]) {
      if (env) process.env.NODE_ENV = env; else delete process.env.NODE_ENV;
      assert.equal(await getAssistantProvider(), null, String(env));
    }
    process.env.NODE_ENV = "test";
    assert.ok(await getAssistantProvider());
    for (const url of ["https://ollama.com", "http://192.168.1.5:11434", "http://localhost.example.com", "nonsense"]) { process.env.OLLAMA_BASE_URL = url; assert.equal(await getAssistantProvider(), null, url); }
    process.env.OLLAMA_BASE_URL = saved.OLLAMA_BASE_URL;
    for (const model of ["qwen3.5:cloud", "qwen3.5:397b-cloud"]) { process.env.OLLAMA_MODEL = model; assert.equal(await getAssistantProvider(), null, model); }
    process.env.OLLAMA_MODEL = saved.OLLAMA_MODEL;
    for (const name of ["other", "constructor"]) { process.env.AI_PROVIDER = name; assert.equal(await getAssistantProvider(), null, name); }
  } finally { for (const key of ["NODE_ENV", "OLLAMA_BASE_URL", "OLLAMA_MODEL", "AI_PROVIDER"]) process.env[key] = saved[key]; }
});

test("a proposal waits for the therapist, is logged with the model, and reaches the headset only after approval", async () => {
  const { result, command } = ok(await ask(session.id), 201);
  assert.deepEqual(result, { kind: "proposal", intent: "easier" });
  assert.deepEqual([command.status, command.origin, command.changes], ["PROPOSED", "AI_ASSISTANT", [{ parameter: "distanceFromPool", value: 7, previous: 4.5 }]]);
  const waiting = () => call("GET", "/api/vr/commands", { bearer: session.token });
  assert.equal(ok(await waiting()).commands.length, 0);
  const { metadata } = await prisma.auditLog.findFirstOrThrow({ where: { action: "command.proposed", entityId: command.id } }) as any;
  assert.deepEqual([metadata.provider, metadata.model, metadata.modelVersion, metadata.promptVersion], ["ollama", "test:4b", "abc123", PROMPT_VERSION]);
  ok(await call("POST", `/api/sessions/${session.id}/commands/${command.id}/approve`, { as: u.doc, body: {} }));
  assert.deepEqual(ok(await waiting()).commands.map((c: any) => c.id), [command.id]);
});

test("the model sees the scene and the instruction, and nothing about the patient", async () => {
  await ask(session.id);
  const sent = JSON.stringify(requests[0]);
  for (const secret of [u.pat.id, u.doc.id, session.id, "111111111", "pat@example.com", "patientCode", "notes"]) assert.ok(!sent.includes(secret), secret);
  assert.deepEqual(Object.keys(JSON.parse(requests[0].messages[1].content)).sort(), ["current", "instruction", "scene", "settings"]);
});

test("an instruction that identifies the patient is refused before it is sent or stored", async () => {
  const before = await prisma.sceneCommand.count();
  for (const text of ["Move Pat further away", "Write to someone@example.com", "Patient 111 111 111 needs calm water"]) assert.equal((await ask(session.id, text)).body.code, "PERSONAL_DATA", text);
  assert.equal(requests.length, 0);
  assert.equal(await prisma.sceneCommand.count(), before);
  const ahmed = { firstName: "أحمد", lastName: "José" };
  for (const text of ["أبعد احمد عن المسبح", "اجعل الماء أهدأ لأحمد", "calmer for JOSE", "اتصل ٠١٠١٢٣٤٥٦٧٨"]) assert.ok(hasPersonalData(text, ahmed), text);
  for (const text of ["Set the depth to 0.5 m and sound to 40", "أبعد المريض عن المسبح", "Josephine Street"]) assert.ok(!hasPersonalData(text, ahmed), text);
});

test("a harder scene that nobody asked for never becomes a proposal; one that was asked for is marked", async () => {
  for (const intent of ["easier", "other"]) for (const changes of [{ exposureStage: 11 }, { distanceFromPool: 0 }, { distanceFromPool: 9, waterMovement: 80 }, { lighting: "DIM" }, { ambientVolume: 90 }]) {
    answer = propose(intent, changes);
    assert.equal(ok(await ask(session.id)).result.message, REFUSALS.HARDER.message, JSON.stringify(changes));
  }
  answer = propose("harder", { exposureStage: 2 });
  const { command } = ok(await ask(session.id, "Go to the next stage"), 201);
  assert.deepEqual((await commands(session.id)).find((c) => c.id === command.id).changes, [{ parameter: "exposureStage", value: 2, previous: 1, harder: true }]);
  // Asking an AI is no way around the stage gate.
  assert.equal((await call("POST", `/api/sessions/${session.id}/commands/${command.id}/approve`, { as: u.doc, body: {} })).body.code, "STAGE_GATE_BLOCKED");
});

test("what the scene can't do, and what changes nothing, is not proposed", async () => {
  for (const changes of [{ distanceFromPool: 50 }, { distanceFromPool: 7.3 }, { distanceFromPool: "7" }, { sharkCount: 1 }]) {
    answer = propose("easier", changes);
    assert.equal(ok(await ask(session.id)).result.message, REFUSALS.INVALID.message, JSON.stringify(changes));
  }
  const pool = SCENE_CATALOG[0]!.parameters, now = defaultConfig(pool);
  assert.deepEqual(checkProposal(pool, now, { intent: "easier", changes: [{ parameter: "distanceFromPool", value: 4.5 }] }), { refusal: { kind: "unsupported", message: REFUSALS.UNCHANGED.message } });
  assert.deepEqual(checkProposal(pool, now, { intent: "easier", changes: [{ parameter: "distanceFromPool", value: 4.5 }, { parameter: "waterMovement", value: 10 }] }), { changes: { waterMovement: 10 } });
  assert.ok("refusal" in checkProposal(pool, now, { intent: "easier", changes: [{ parameter: "waterMovement", value: 10 }, { parameter: "waterMovement", value: 5 }] }), "the same setting twice");
  assert.ok(makesHarder(pool.find((p) => p.key === "pauseExposure")!, true, false), "ending a pause counts as harder");
});

test("questions and refusals are passed on, refusals in fixed words", async () => {
  answer = { kind: "clarification", message: "كم مترًا؟" };
  assert.deepEqual(ok(await ask(session.id)).result, answer);
  for (const reason of ["NO_SETTING", "CLINICAL", "RULES", "DANGER"] as const) {
    answer = { kind: "unsupported", reason, message: "Take two pills" };
    assert.deepEqual(ok(await ask(session.id)).result, { kind: "unsupported", message: REFUSALS[reason].message });
  }
});

test("when the model fails, the therapist is told to carry on by hand", async () => {
  const before = await prisma.sceneCommand.count();
  for (const bad of ['{"kind":"propo', "", "null", { kind: "other" }, { kind: "proposal", changes: [] }, propose("easier", {})]) {
    answer = bad;
    const r = await ask(session.id);
    assert.deepEqual([r.status, r.body.code], [503, "AI_UNAVAILABLE"], JSON.stringify(bad));
  }
  status = 500;
  assert.equal((await ask(session.id)).body.code, "AI_UNAVAILABLE");
  const url = process.env.OLLAMA_BASE_URL;
  process.env.OLLAMA_BASE_URL = "http://127.0.0.1:1";
  assert.equal((await ask(session.id, "Secret words here")).body.code, "AI_UNAVAILABLE");
  process.env.OLLAMA_BASE_URL = url;
  assert.equal(await prisma.sceneCommand.count(), before);
  assert.ok(logged.some((l) => l.event === "assistant.no_answer"));
  assert.ok(!JSON.stringify(logged).includes("Secret words"), "instructions stay out of the log");
});

test("a new proposal replaces the one still waiting, and an outdated one can't be approved", async () => {
  const first = ok(await ask(session.id), 201).command.id;
  const second = ok(await ask(session.id), 201).command.id;
  const list = await commands(session.id);
  assert.deepEqual([first, second].map((id) => list.find((c) => c.id === id).status), ["EXPIRED", "PROPOSED"]);
  const config = (await prisma.therapySession.findUniqueOrThrow({ where: { id: session.id } })).sceneConfig as object | null;
  await prisma.therapySession.update({ where: { id: session.id }, data: { sceneConfig: { ...defaultConfig(SCENE_CATALOG[0]!.parameters), ...config, distanceFromPool: 9 } } });
  assert.equal((await call("POST", `/api/sessions/${session.id}/commands/${second}/approve`, { as: u.doc, body: {} })).body.code, "PROPOSAL_OUTDATED");
});

test("only the therapist of a running session with a headset can ask", async () => {
  assert.equal((await ask(session.id, "Calmer water", u.pat)).status, 403);
  assert.equal((await ask(session.id, "Calmer water", u.otherDoc)).status, 404);
  assert.equal((await call("POST", `/api/sessions/${session.id}/assistant`, { as: u.doc, body: { instruction: "ok" } })).status, 400);
  assert.equal((await ask(await schedule())).body.code, "INVALID_STATUS");
  assert.equal(requests.length, 0);
  // The session ends while the model is still thinking.
  const before = await prisma.sceneCommand.count();
  answer = propose("easier", { waterMovement: 0 });
  meanwhile = async () => ok(await call("POST", `/api/sessions/${session.id}/complete`, { as: u.doc, body: {} }));
  assert.equal((await ask(session.id)).body.code, "INVALID_STATUS");
  assert.equal(await prisma.sceneCommand.count(), before);
});
