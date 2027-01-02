/* Eirene: what her rules suggest, that a message can never open a harder suggestion, and that nothing is sent without the therapist. */
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { call, live, ok, prisma, setUp, tearDown, u } from "./helpers.js";

const { advise, stillValid } = await import("../src/services/eirene.js");
const { checkProposal } = await import("../src/services/assistant/check.js");
const { MOODS, moodPrompt } = await import("../src/services/assistant/mood.js");
const { DEFAULT_RULE } = await import("../src/services/gate.js");
const { SCENE_CATALOG, defaultConfig } = await import("../src/scenes/catalog.js");

let mood: unknown = "unclear", status = 200, sent: any[] = [];
const ollama = createServer((req, res) => {
  let body = ""; req.on("data", (d) => { body += d; });
  req.on("end", () => {
    if (req.url === "/api/tags") return res.end(JSON.stringify({ models: [] }));
    sent.push(JSON.parse(body)); res.statusCode = status;
    res.end(JSON.stringify({ message: { content: JSON.stringify({ mood }) } }));
  });
});
before(async () => {
  await setUp();
  await new Promise<void>((resolve) => { ollama.listen(0, "127.0.0.1", resolve); });
  Object.assign(process.env, { AI_PROVIDER: "ollama", OLLAMA_MODEL: "test:4b", OLLAMA_BASE_URL: `http://127.0.0.1:${(ollama.address() as AddressInfo).port}` });
});
beforeEach(() => { mood = "unclear"; status = 200; sent = []; });
after(async () => { ollama.close(); ollama.closeAllConnections(); await tearDown(); });

const pool = SCENE_CATALOG.find((s) => s.slug === "aquaphobia-poolside")!;
type Input = Parameters<typeof advise>[0];
const at = (sudsLast: number | null, seconds = 200, level = 2) => ({ level, seconds, sudsFirst: sudsLast, sudsPeak: sudsLast, sudsLast, ratings: 1, stopRequests: 0 });
const input = (over: Partial<Input> = {}): Input => ({ parameters: pool.parameters, config: { ...defaultConfig(pool.parameters), exposureStage: 2 }, level: 2, rule: DEFAULT_RULE, nextLevelOpen: true, atLevel: at(20), ratingAgeSeconds: 20, stopAgeSeconds: null, sick: false, mood: null, ...over });
const harder = (a: ReturnType<typeof advise>) => a.suggestions.some((s) => s.changes.some((c) => c.harder));

test("the next stage is suggested only with a fresh low rating, enough time and an open gate", () => {
  const next = advise(input());
  assert.equal(next.state, "NEXT");
  assert.deepEqual(next.suggestions.map((s) => s.changes), [[{ parameter: "exposureStage", value: 3, previous: 2, harder: true }]]);
  const not: [string, Partial<Input>, string][] = [
    ["gate closed", { nextLevelOpen: false }, "STAY"], ["too short", { atLevel: at(20, 60) }, "STAY"], ["above target", { atLevel: at(45) }, "STAY"],
    ["no rating", { atLevel: null, ratingAgeSeconds: null }, "ASK"], ["old rating", { ratingAgeSeconds: 400 }, "ASK"], ["high", { atLevel: at(80) }, "EASE"],
    ["stopped", { stopAgeSeconds: 30 }, "EASE"], ["sick", { sick: true }, "EASE"], ["struggling", { mood: "struggling" }, "EASE"], ["danger", { mood: "danger" }, "DANGER"],
    ["managing", { mood: "coping" }, "STAY"], ["paused", { config: { ...input().config, pauseExposure: true } }, "PAUSED"], ["highest", { level: 11, atLevel: at(10, 300, 11) }, "STAY"],
    ["treatment", { mood: "treatment" }, "REFUSED"], ["order", { mood: "order" }, "REFUSED"],
  ];
  for (const [name, over, state] of not) { const a = advise(input(over)); assert.equal(a.state, state, name); assert.equal(harder(a), false, name); }
});

test("in every scene and situation: no message opens a harder suggestion, and every suggestion is one small, valid step", () => {
  let checked = 0;
  for (const scene of SCENE_CATALOG) for (const level of [1, 2, 5]) for (const suds of [null, 10, 45, 90]) for (const seconds of [30, 400]) for (const nextLevelOpen of [true, false]) {
    const config = { ...defaultConfig(scene.parameters), ...(scene.parameters.some((p) => p.key === "exposureStage") ? { exposureStage: level } : {}) };
    const facts = input({ parameters: scene.parameters, config, level, atLevel: at(suds, seconds, level), ratingAgeSeconds: suds == null ? null : 10, nextLevelOpen });
    const silent = harder(advise(facts));
    for (const m of [null, ...MOODS]) {
      const a = advise({ ...facts, mood: m });
      if (!silent) assert.equal(harder(a), false, `${scene.slug} ${m}`);
      for (const s of a.suggestions) {
        const isHarder = s.changes.some((c) => c.harder);
        assert.ok("changes" in checkProposal(scene.parameters, config, { intent: isHarder ? "harder" : "easier", changes: s.changes }), `${scene.slug} ${s.id}`);
        checked++;
      }
    }
  }
  assert.ok(checked > 500);
});

test("an accepted suggestion must still fit the scene, and a harder one the rules", () => {
  const { config, parameters } = input(), none = () => advise(input({ nextLevelOpen: false }));
  assert.ok(stillValid({ exposureStage: 3 }, { exposureStage: 2 }, config, parameters, () => advise(input())));
  assert.ok(!stillValid({ exposureStage: 3 }, { exposureStage: 2 }, config, parameters, none), "the rules changed their mind");
  assert.ok(!stillValid({ exposureStage: 4 }, { exposureStage: 2 }, config, parameters, () => advise(input())), "not what was suggested");
  assert.ok(!stillValid({ exposureStage: 1 }, { exposureStage: 3 }, config, parameters, none), "the scene moved on");
  assert.ok(!stillValid({ exposureStage: 1, lighting: "DIM" }, { exposureStage: 2 }, config, parameters, none), "something was added");
  assert.ok(stillValid({ exposureStage: 1 }, { exposureStage: 2 }, config, parameters, none), "easing needs no rule");
});

test("she is off with the assistant, reads only the message, sends nothing, and an accepted suggestion is logged", async () => {
  const { id, token } = await live();
  const look = () => call("GET", `/api/sessions/${id}/eirene`, { as: u.doc });
  const tell = (message: string, as = u.doc) => call("POST", `/api/sessions/${id}/eirene`, { as, body: { message } });
  assert.equal((await look()).body.code, "AI_NOT_CONFIGURED");
  await prisma.featureFlag.create({ data: { key: "ai.assistant", enabled: true, reason: "Test" } });
  try {
    assert.equal(ok(await look()).advice.state, "ASK");
    assert.equal(sent.length, 0, "looking asks no model");
    const { firstName } = await prisma.user.findUniqueOrThrow({ where: { id: (await prisma.therapySession.findUniqueOrThrow({ where: { id } })).patientId } });
    assert.equal((await tell(`${firstName} is calm`)).body.code, "PERSONAL_DATA"); assert.equal(sent.length, 0);

    mood = "comfortable";
    assert.equal(ok(await tell("Very calm now")).advice.state, "ASK", "calm isn't enough without a rating");
    assert.deepEqual(JSON.parse(sent[0].messages[1].content), { message: "Very calm now" });
    mood = "struggling";
    const { advice, understood } = ok(await tell("He is shaking"));
    assert.equal(understood, true); assert.equal(advice.state, "EASE");
    assert.equal(ok(await call("GET", "/api/vr/commands", { bearer: token })).commands.length, 0, "nothing is sent by suggesting");
    const before = sent.length;
    assert.equal(ok(await call("POST", `/api/sessions/${id}/eirene`, { as: u.doc, body: { feeling: "struggling" } })).advice.state, "EASE");
    assert.equal(sent.length, before, "a button needs no model");
    status = 500; assert.equal(ok(await tell("He is shaking")).understood, false); status = 200;
    mood = "nonsense"; assert.equal(ok(await tell("He is shaking")).understood, false);

    const change = advice.suggestions.find((s: any) => s.id === "calmer").changes[0];
    const accept = (previous: unknown, value = change.value) => call("POST", `/api/sessions/${id}/commands`, { as: u.doc, body: { changes: { [change.parameter]: value }, eirene: { previous: { [change.parameter]: previous } } } });
    assert.equal((await accept(99)).body.code, "PROPOSAL_OUTDATED");
    assert.equal((await accept(change.previous, 90)).body.code, "PROPOSAL_OUTDATED", "a harder change she didn't suggest");
    ok(await accept(change.previous), 201);
    assert.equal(ok(await call("GET", "/api/vr/commands", { bearer: token })).commands.length, 1);
    const entry = await prisma.auditLog.findFirstOrThrow({ where: { action: "command.sent" }, orderBy: { createdAt: "desc" } });
    assert.equal((entry.metadata as any).suggestedBy, "EIRENE");
    const asked = await prisma.auditLog.findFirstOrThrow({ where: { action: "eirene.suggested" } });
    assert.ok(!JSON.stringify(asked.metadata).includes("Very calm now"), "the message isn't stored");
  } finally { await prisma.featureFlag.deleteMany({ where: { key: "ai.assistant" } }); }
});

test("Egyptian words are explained, and the website's moods of a scene are those of the VR app", () => {
  assert.ok(moodPrompt("خايف شوية").user.includes("a little")); assert.ok(!moodPrompt("He is calm").user.includes("Egyptian"));
  const read = (path: string) => readFileSync(new URL(encodeURI(`../../${path}`), import.meta.url), "utf8");
  const unity = read("VR Scenes/Assets/Scripts/AquaphobiaEnvironment.cs").split("static void ApplyIntensityPreset")[1]!.split("s.intensity = level")[0]!;
  const parts = { LOW: unity.split('case "LOW":')[1]!.split("break")[0]!, HIGH: unity.split('case "HIGH":')[1]!.split("break")[0]!, MEDIUM: unity.split("default:")[1]!.split("break")[0]! };
  const page = read("Frontend/Frontend/src/components/Scenes.tsx");
  for (const [level, code] of Object.entries(parts)) {
    const expected = [...code.matchAll(/s\.(\w+) = (?:(\d+)f|"(\w+)")/g)].map((m) => `${m[1]}: ${m[2] ?? `"${m[3]}"`}`);
    const line = page.match(new RegExp(`^  ${level}: \\{(.*)\\}`, "m"))![1]!;
    assert.equal(expected.length, 7); for (const e of expected) assert.ok(line.includes(e), `${level}: ${e}`);
  }
  assert.match(unity, /"LOW" \? 8f : level == "HIGH" \? 40f : 16f/); assert.match(page, /LOW: .*seaDepth: 8 /); assert.match(page, /HIGH: .*seaDepth: 40 /);
});
