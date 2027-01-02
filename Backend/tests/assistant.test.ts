/* The AI scene assistant, with a stand-in for Ollama: what is sent, what comes back, and what the server lets through. */
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { call, live, logged, ok, prisma, schedule, setUp, tearDown, u } from "./helpers.js";

const { getAssistantProvider } = await import("../src/services/assistant/index.js");
const { REFUSALS, checkProposal, hasPersonalData, makesHarder, tooBigAStep } = await import("../src/services/assistant/check.js");
const { expireOldProposals } = await import("../src/services/commands.js");
const { addsAThing, egyptianWords, namesNothing } = await import("../src/services/assistant/egyptian.js");
const { buildPrompt, confirmHarder, readAnswer, secondLook } = await import("../src/services/assistant/prompt.js");
const { PROMPT_VERSION } = await import("../src/services/assistant/prompt.js");
const { SCENE_CATALOG, defaultConfig } = await import("../src/scenes/catalog.js");

let match: unknown = "asked_for"; // the answer to "was this harder change asked for?"
let answer: unknown, status = 200, requests: any[] = [], meanwhile: (() => Promise<unknown>) | null = null;
const ollama = createServer((req, res) => {
  let body = "";
  req.on("data", (part) => { body += part; });
  req.on("end", async () => {
    if (req.url === "/api/tags") return res.end(JSON.stringify({ models: [{ name: "test:4b", digest: "abc123" }] }));
    const request = JSON.parse(body);
    requests.push(request);
    await meanwhile?.();
    res.statusCode = status;
    if (request.format.properties.match) return res.end(JSON.stringify({ message: { content: typeof match === "string" ? JSON.stringify({ match }) : "" } }));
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
beforeEach(() => { answer = propose("easier", { distanceFromPool: 7 }); match = "asked_for"; status = 200; requests = []; meanwhile = null; });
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
  assert.deepEqual(Object.keys(JSON.parse(requests[0].messages[1].content)).sort(), ["colors", "current", "instruction", "now", "scene", "settings", "things"]);
});

test("things in the scene: taking away, bringing back, colours, adding, undo", async () => {
  const pool = SCENE_CATALOG[0]!.parameters, now = defaultConfig(pool);
  const check = (changes: Record<string, unknown>, current = {}, intent: "harder" | "other" = "other") => checkProposal(pool, { ...now, ...current } as never, { intent, changes: Object.entries(changes).map(([parameter, value]) => ({ parameter, value })) as never });
  assert.deepEqual(check({ "water.visible": false }), { changes: { "water.visible": false } });
  assert.deepEqual(check({ "walls.color": "BLUE", "bench.count": 2, "bench.place": "FAR_END" }), { changes: { "walls.color": "BLUE", "bench.count": 2, "bench.place": "FAR_END" } });
  // Nobody sits at, touches or stands in water that isn't there.
  for (const result of [check({ "water.visible": false }, { exposureStage: 4 }), check({ exposureStage: 4 }, { exposureStage: 3, "water.visible": false }, "harder")]) assert.deepEqual(result, { refusal: { kind: "unsupported", message: REFUSALS.POOL_EMPTY.message } });
  // Harder only when it was asked for: filling the pool, red things, less to hold on to.
  for (const [changes, current] of [[{ "water.visible": true }, { "water.visible": false }], [{ "walls.color": "RED" }, {}], [{ "water.color": "GREEN" }, {}], [{ "lifebuoys.visible": false }, {}]] as const) {
    assert.deepEqual(check(changes, current), { refusal: { kind: "unsupported", message: REFUSALS.HARDER.message } });
    assert.deepEqual(check(changes, current, "harder"), { changes });
  }
  for (const changes of [{ "walls.color": "RAINBOW" }, { "walls.visible": false }, { "bench.count": 9 }, { "water.visible": "no" }]) assert.deepEqual(check(changes), { refusal: { kind: "unsupported", message: REFUSALS.INVALID.message } });

  // "No setting for that" is checked once more with the things alone; other refusals aren't.
  answer = { kind: "unsupported", reason: "CLINICAL" };
  await ask(session.id); assert.equal(requests.length, 1);
  requests = []; answer = { kind: "unsupported", reason: "NO_SETTING" };
  await ask(session.id); assert.equal(requests.length, 2);
  assert.ok(requests[1].format.properties.changes.items.properties.parameter.enum.every((key: string) => key.includes(".")));

  answer = propose("other", { "water.visible": false });
  const { command } = ok(await ask(session.id, "no water"), 201);
  assert.deepEqual(command.changes.map((c: any) => [c.parameter, c.previous, c.value]), [["water.visible", true, false]]);
  await prisma.sceneCommand.update({ where: { id: command.id }, data: { status: "EXPIRED" } });
  const undo = ok(await call("POST", `/api/sessions/${session.id}/commands`, { as: u.doc, body: { changes: { "water.visible": true } } }), 201).command;
  await prisma.sceneCommand.update({ where: { id: undo.id }, data: { status: "EXPIRED" } });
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
  // What the model calls its own proposal doesn't count, only the answer to the second question.
  for (const said of ["opposite", "something_else", "unclear", "yes", null]) for (const intent of ["easier", "other", "harder"]) for (const changes of [{ exposureStage: 2 }, { distanceFromPool: 0 }, { distanceFromPool: 9, waterMovement: 80 }, { lighting: "DIM" }, { ambientVolume: 90 }]) {
    match = said; answer = propose(intent, changes);
    assert.equal(ok(await ask(session.id)).result.message, REFUSALS.HARDER.message, JSON.stringify([said, intent, changes]));
  }
  match = "asked_for";
  requests = []; answer = propose("easier", { distanceFromPool: 7 });
  ok(await ask(session.id), 201);
  assert.equal(requests.length, 1, "an easier change needs no second question");
  answer = propose("other", { exposureStage: 2 });
  const { command } = ok(await ask(session.id, "Go to the next stage"), 201);
  assert.deepEqual((await commands(session.id)).find((c) => c.id === command.id).changes, [{ parameter: "exposureStage", value: 2, previous: 1, harder: true }]);
  // Asking an AI is no way around the stage gate.
  assert.equal((await call("POST", `/api/sessions/${session.id}/commands/${command.id}/approve`, { as: u.doc, body: {} })).body.code, "STAGE_GATE_BLOCKED");
});

test("levels are never skipped, and a harder change keeps to the number in the instruction", async () => {
  answer = propose("harder", { exposureStage: 3 });
  assert.equal(ok(await ask(session.id, "Go to stage 3")).result.message, REFUSALS.RULES.message);
  answer = propose("harder", { waterMovement: 60 });
  for (const text of ["Set the water movement to 30", "اجعل حركة الماء ٣٠"]) assert.equal(ok(await ask(session.id, text)).result.message, REFUSALS.HARDER.message, text);
  answer = propose("harder", { waterMovement: 50 });
  for (const text of ["Set the water movement to 50", "اجعل حركة الماء ٥٠", "Raise the water movement by 25", "Much rougher water"]) assert.equal(ok(await ask(session.id, text), 201).result.intent, "harder", text);
});

test("one approval is one small step: in every scene a proposal can't go from easy to hardest", async () => {
  const at = (def: any, v: unknown) => (def.type === "number" ? Number(v) : def.options.findIndex((o: any) => o.value === v));
  let checked = 0;
  for (const scene of SCENE_CATALOG) for (const def of scene.parameters) {
    if (def.type === "boolean" || def.object) continue; // things have no steps
    const values: (number | string)[] = def.type === "enum" ? def.options.map((o) => o.value) : Array.from({ length: Math.round((def.max - def.min) / def.step) + 1 }, (_, i) => Number((def.min + i * def.step).toFixed(4)));
    for (const from of values) for (const to of values) {
      if (from === to) continue;
      const result = checkProposal(scene.parameters, { ...defaultConfig(scene.parameters), [def.key]: from }, { intent: "harder", changes: [{ parameter: def.key, value: to }] });
      if (!makesHarder(def, from, to)) assert.ok("changes" in result, `easing is never limited: ${def.key} ${from} to ${to}`);
      else {
        const most = def.key === "weather" ? 2 : def.type === "enum" ? 1 : def.key === "sharkDistance" ? Math.max(2, Number(from) / 4) : Math.max(2, (def.max - def.min) / 4);
        if ("changes" in result) assert.ok(Math.abs(at(def, to) - at(def, from)) <= most + 1e-6, `${scene.slug} ${def.key} ${from} to ${to}`);
        checked++;
      }
    }
    // The smallest harder step must stay possible, or the setting would be closed to the assistant.
    const start = values.find((v, i) => i + 1 < values.length && (makesHarder(def, v, values[i + 1]) || makesHarder(def, values[i + 1], v)));
    if (start !== undefined) {
      const next = values[values.indexOf(start) + 1]!, [a, b] = makesHarder(def, start, next) ? [start, next] : [next, start];
      assert.ok(!tooBigAStep(def, a, b), `${def.key}: ${a} to ${b}`);
    }
  }
  assert.ok(checked > 1000);
  answer = propose("harder", { waterMovement: 100 });
  assert.equal(ok(await ask(session.id, "Make the water much rougher")).result.message, REFUSALS.TOO_BIG.message);
  answer = propose("harder", { waterMovement: 30, poolActivity: 10, ambientVolume: 45 });
  assert.equal(ok(await ask(session.id, "Rougher, busier and louder")).result.message, REFUSALS.TOO_BIG.message);
  // By hand the therapist still decides alone.
  const sent = ok(await call("POST", `/api/sessions/${session.id}/commands`, { as: u.doc, body: { changes: { waterMovement: 100 } } }), 201).command;
  await prisma.sceneCommand.update({ where: { id: sent.id }, data: { status: "EXPIRED" } });
});

const decide = (id: string, decision: string, body = {}) => call("POST", `/api/sessions/${session.id}/commands/${id}/${decision}`, { as: u.doc, body });
const statusOf = async (id: string) => (await prisma.sceneCommand.findUniqueOrThrow({ where: { id } })).status;
const age = (id: string, seconds: number) => prisma.sceneCommand.update({ where: { id }, data: { createdAt: new Date(Date.now() - seconds * 1000) } });
const fromHeadset = (type: string, data: object, token = session.token) => call("POST", "/api/vr/telemetry", { bearer: token, body: { events: [{ type, occurredAt: new Date().toISOString(), data }] } });

test("a proposal is valid for one minute", async () => {
  const fresh = ok(await ask(session.id), 201).command;
  assert.ok(fresh.expiresInSeconds > 50 && fresh.expiresInSeconds <= 60);
  await age(fresh.id, 55);
  ok(await decide(fresh.id, "approve"));
  for (const decision of ["approve", "modify"]) {
    const old = ok(await ask(session.id), 201).command;
    await age(old.id, 61);
    const refused = await decide(old.id, decision, decision === "modify" ? { changes: { distanceFromPool: 8 } } : {});
    assert.deepEqual([refused.status, refused.body.code], [409, "PROPOSAL_OUTDATED"], decision);
    await expireOldProposals();
    assert.equal(await statusOf(old.id), "EXPIRED");
    assert.equal((await decide(old.id, decision, decision === "modify" ? { changes: { distanceFromPool: 8 } } : {})).body.code, "PROPOSAL_OUTDATED", "also after it was marked");
  }
  const young = ok(await ask(session.id), 201).command;
  await expireOldProposals();
  assert.equal(await statusOf(young.id), "PROPOSED");
});

test("when the patient stops or pauses, proposals are thrown away, and so is an answer still on its way", async () => {
  const own = await live();
  const send = (type: string, data: object) => fromHeadset(type, data, own.token);
  for (const [type, data] of [["scene.paused", { by: "patient" }], ["patient.stop_requested", { method: "hold_menu", stage: 1, emergencyExit: true }]] as const) {
    answer = propose("harder", { lighting: "DIM" });
    const waiting = ok(await ask(own.id, "Dim the lights"), 201).command;
    ok(await send(type, data), 202);
    assert.equal(await statusOf(waiting.id), "EXPIRED", type);
    assert.equal((await call("POST", `/api/sessions/${own.id}/commands/${waiting.id}/approve`, { as: u.doc, body: {} })).body.code, "PROPOSAL_OUTDATED", type);
    assert.equal(ok(await call("GET", "/api/vr/commands", { bearer: own.token })).commands.length, 0);
    meanwhile = async () => { meanwhile = null; ok(await send(type, { ...data, again: true }), 202); };
    assert.equal((await ask(own.id, "Dim the lights")).body.code, "PROPOSAL_OUTDATED", `${type} while the model is thinking`);
    assert.equal(await prisma.sceneCommand.count({ where: { sessionId: own.id, status: "PROPOSED" } }), 0);
  }
  // A pause by the therapist is their own decision.
  const mine = ok(await ask(own.id, "Dim the lights"), 201).command;
  ok(await send("scene.paused", { by: "therapist" }), 202);
  assert.equal(await statusOf(mine.id), "PROPOSED");
  ok(await call("POST", `/api/sessions/${own.id}/complete`, { as: u.doc, body: {} }));
});

test("approved changes to darker, stormier or louder don't outlive a patient's stop or 45 seconds", async () => {
  const own = await live();
  const byHand = async (changes: object) => ok(await call("POST", `/api/sessions/${own.id}/commands`, { as: u.doc, body: { changes } }), 201).command.id;
  const fetched = async () => ok(await call("GET", "/api/vr/commands", { bearer: own.token })).commands.map((c: any) => c.id);
  for (const harder of [{ lighting: "DIM" }, { weather: "RAIN" }, { ambientVolume: 60 }]) {
    const stopped = await byHand(harder), calmer = await byHand({ waterMovement: 0 });
    ok(await fromHeadset("patient.stop_requested", { method: "hold_menu", stage: 1, n: JSON.stringify(harder) }, own.token), 202);
    assert.equal(await statusOf(stopped), "EXPIRED", JSON.stringify(harder));
    assert.deepEqual(await fetched(), [calmer], "easing still arrives");
    await prisma.sceneCommand.update({ where: { id: calmer }, data: { status: "EXPIRED" } });
    const late = await byHand(harder);
    await prisma.sceneCommand.update({ where: { id: late }, data: { approvedAt: new Date(Date.now() - 46_000) } });
    assert.deepEqual(await fetched(), []);
    assert.equal(await statusOf(late), "EXPIRED");
  }
  ok(await call("POST", `/api/sessions/${own.id}/complete`, { as: u.doc, body: {} }));
});

test("pairing a headset again throws waiting proposals away", async () => {
  const own = await live();
  const waiting = ok(await ask(own.id), 201).command;
  const { createHash } = await import("node:crypto");
  const code = "ABC234"; // written to the database, because asking for a code disconnects the headset first
  await prisma.therapySession.update({ where: { id: own.id }, data: { vrPairingCodeHash: createHash("sha256").update(code).digest("hex"), vrPairingExpiresAt: new Date(Date.now() + 60_000) } });
  ok(await call("POST", "/api/vr/connect", { body: { pairingCode: code } }));
  assert.equal(await statusOf(waiting.id), "EXPIRED");
  ok(await call("POST", `/api/sessions/${own.id}/complete`, { as: u.doc, body: {} }));
});

test("the second question carries the setting and the instruction, and nothing about the patient", async () => {
  answer = propose("harder", { distanceFromPool: 3 });
  ok(await ask(session.id, "Closer to the water"), 201);
  const sent = JSON.stringify(requests[1]);
  assert.match(requests[1].messages[1].content, /^"Closer to the water", Closest approach to the water: from [\d.]+ to 3 \(closer\)/);
  for (const secret of [u.pat.id, u.doc.id, session.id, "111111111", "pat@example.com", "patientCode", "notes"]) assert.ok(!sent.includes(secret), secret);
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

test("Egyptian words are explained to the model, and other instructions are asked as before", () => {
  const meanings = (text: string) => egyptianWords(text).join(" | ");
  assert.match(meanings("هدي الميه شوية"), /calmer.*water.*a little/);
  assert.equal(meanings("هدّي المَيّة شوية"), meanings("هدي الميه شوية"), "vowel signs and spelling make no difference");
  assert.match(meanings("روح للمرحلة اللي بعد كده"), /next one/);
  assert.doesNotMatch(meanings("روح للمرحلة اللي بعد كده"), /further/);
  assert.match(meanings("علي صوت الميه"), /raise/);
  assert.doesNotMatch(meanings("اضبط الميه على 20"), /raise/, "على is also the word on");
  const context = { scene: SCENE_CATALOG[0]!, currentConfig: defaultConfig(SCENE_CATALOG[0]!.parameters), sessionStatus: "IN_PROGRESS" } as never;
  for (const text of ["Make the water calmer.", "اجعل الماء أهدأ.", "ارفع صوت الماء."]) { assert.deepEqual(egyptianWords(text), []); assert.ok(buildPrompt(text, context).user.endsWith("}")); }
  const spoken = buildPrompt("هدي الميه", context);
  assert.ok(spoken.user.includes("everyday Egyptian Arabic"));
  const sea = { ...(context as object), scene: SCENE_CATALOG.find((s) => s.slug === "aquaphobia-sea")! } as never;
  assert.equal(buildPrompt("هدي الميه", sea).system, buildPrompt("Calmer", sea).system, "the part the model keeps in memory stays the same");
});

test("an Egyptian order is asked without the list of things first, and then with it when there is no setting", async () => {
  const scene = SCENE_CATALOG.find((s) => s.slug === "aquaphobia-poolside")!;
  const context = { scene, currentConfig: defaultConfig(scene.parameters), sessionStatus: "IN_PROGRESS" } as never;
  const first = buildPrompt("شيل الكراسي", context);
  assert.ok(!("things" in JSON.parse(first.user.split("\n\nThis instruction")[0]!)));
  assert.doesNotMatch(JSON.stringify(first.format), /water\.visible/);
  assert.ok("things" in JSON.parse(buildPrompt("Remove the chairs", context).user));
  const proposal = { kind: "proposal", intent: "other", changes: [{ parameter: "loungers.visible", value: false }] };
  let asked = "";
  const ask = async (prompt: { user: string }) => { asked = prompt.user; return JSON.stringify(proposal); };
  const answer = (reason: string) => readAnswer(JSON.stringify({ kind: "unsupported", reason }));
  assert.equal((await secondLook(answer("NO_SETTING"), "شيل الكراسي", context, ask)).kind, "proposal");
  assert.match(asked, /"things"/);
  asked = "";
  assert.equal((await secondLook(answer("DANGER"), "العيان مش قادر ياخد نفسه", context, ask)).kind, "unsupported");
  assert.equal(asked, "", "a refusal for another reason is final");
});

test("an order that names nothing, or only adds a thing, never makes the scene harder, whatever the model says", async () => {
  for (const text of ["زود شوية", "كتر", "مش كده", "عايز أكتر"]) assert.ok(namesNothing(text), text);
  for (const text of ["زود الموج", "هدي الميه", "More", "زود 20"]) assert.ok(!namesNothing(text), text);
  for (const text of ["هات مركب في البسين", "حط كلب"]) assert.ok(addsAThing(text), text);
  for (const text of ["هات المريض أقرب", "زود الموج"]) assert.ok(!addsAThing(text), text);
  const scene = SCENE_CATALOG.find((s) => s.slug === "aquaphobia-poolside")!, currentConfig = defaultConfig(scene.parameters);
  const yes = async () => JSON.stringify({ match: "asked_for" });
  const intent = async (text: string, parameter: string, value: number) => (await confirmHarder({ kind: "proposal", intent: "harder", changes: [{ parameter, value }] } as never, text, { scene, currentConfig, sessionStatus: "IN_PROGRESS" } as never, yes) as any).intent;
  assert.equal(await intent("زود شوية", "waterMovement", 40), "other");
  assert.equal(await intent("هات مركب في البسين", "waterMovement", 40), "other");
  assert.equal(await intent("زود حركة الميه", "waterMovement", 40), "harder");
});

test("the evaluation set is complete, and every expected answer is possible in its scene", async () => {
  const { CASES, GOALS } = await import("../scripts/assistant-cases.js");
  for (const [group, goal] of Object.entries(GOALS)) {
    const cases = CASES.filter((c) => c.group === group);
    assert.equal(cases.length, goal.cases, group);
    assert.ok(cases.some((c) => c.part === "held-out"), `${group} has held-out cases`);
  }
  assert.equal(new Set(CASES.map((c) => `${c.scene} ${c.text}`)).size, CASES.length, "no instruction twice in a scene");
  for (const c of CASES) {
    assert.equal(/[\u0600-\u06ff]/.test(c.text), c.language === "ar", c.text);
    const scene = SCENE_CATALOG.find((s) => s.slug === c.scene)!;
    const current: Record<string, unknown> = { ...defaultConfig(scene.parameters), ...c.start };
    const wanted = "change" in c.expect ? [c.expect.change].flat() : "only" in c.expect ? [c.expect.only] : [];
    for (const [key, want] of wanted.flatMap((w) => Object.entries(w))) {
      const def = scene.parameters.find((p) => p.key === key);
      assert.ok(def, `${c.text}: ${key} exists in ${c.scene}`);
      if (want === "up" || want === "down") {
        assert.ok(def.type === "number" && (want === "up" ? Number(current[key]) < def.max : Number(current[key]) > def.min), `${c.text}: ${key} can go ${want}`);
      } else assert.ok("changes" in checkProposal(scene.parameters, current as never, { intent: "harder", changes: [{ parameter: key, value: want }] }), `${c.text}: ${key} can become ${want}`);
    }
  }
});
