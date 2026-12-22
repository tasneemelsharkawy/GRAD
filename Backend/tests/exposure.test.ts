/* Unit tests for the exposure analysis, the stage gate, the recommendations and the report text. No database needed. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { SCENE_CATALOG, defaultConfig, validateConfig } from "../src/scenes/catalog.js";
import { exposureLevel, requestedLevel, summarizeExposure } from "../src/services/exposure.js";
import type { ExposureSummary, LevelResult } from "../src/services/exposure.js";
import { DEFAULT_RULE, closeAfterStop, evaluateGate } from "../src/services/gate.js";
import { recommend } from "../src/services/adaptive.js";
import type { AdaptiveInput } from "../src/services/adaptive.js";
import { buildReport } from "../src/services/report.js";

const scene = (slug: string) => SCENE_CATALOG.find((s) => s.slug === slug)!.parameters;
const pool = scene("aquaphobia-poolside");
const level = (over: Partial<LevelResult>): LevelResult => ({ level: 1, seconds: 300, sudsFirst: 60, sudsPeak: 60, sudsLast: 20, ratings: 3, stopRequests: 0, ...over });
const summary = (levels: LevelResult[], over: Partial<ExposureSummary> = {}): ExposureSummary => ({ version: 1, levels, suds: [], firstSuds: 60, peakSuds: 60, lastSuds: 20, activeSeconds: 300, stopRequests: [], pauses: 0, cybersickness: null, interactions: {}, eventCount: 5, ...over });

test("summary: time, distress and stop requests are assigned to the right level", () => {
  const t0 = Date.parse("2026-01-01T10:00:00.000Z");
  const e = (type: string, seconds: number, data: object = {}) => ({ type: `vr.${type}`, payload: { ...data, occurredAt: new Date(t0 + seconds * 1000).toISOString() }, createdAt: new Date(t0 + 999_000) });
  const s = summarizeExposure([
    e("stage.changed", 200, { from: 2, to: 3 }), e("scene.started", 0), e("suds.reported", 60, { suds: 50 }), e("suds.reported", 190, { value: 30 }), // out of order, both rating names
    e("scene.paused", 250), e("scene.resumed", 300), e("suds.reported", 310, { suds: 70 }), e("patient.stop_requested", 320, { method: "button" }), e("suds.reported", 400, { suds: 10, context: "post" }),
  ], 3, new Date(t0 + 500_000));
  assert.deepEqual(s.levels.map((l) => [l.level, l.seconds, l.sudsFirst, l.sudsPeak, l.sudsLast, l.stopRequests]), [[2, 200, 50, 50, 30, 0], [3, 70, 70, 70, 70, 1]]);
  assert.equal(s.activeSeconds, 270, "paused time and time after the stop do not count");
  assert.equal(s.lastSuds, 10);
  assert.equal(s.stopRequests[0]!.t, 320);
});

test("levels: live settings can't slip past the gate that their stage has", () => {
  const now = defaultConfig(pool);
  assert.equal(requestedLevel(pool, { waterDepth: 1.3 }, now), 9);
  assert.equal(requestedLevel(pool, { deepWaterFloat: true }, now), 10);
  assert.equal(requestedLevel(pool, { submergedView: true }, now), 11);
  assert.equal(requestedLevel(pool, { distanceFromPool: 9, waterMovement: 0 }, now), null, "easing is never gated");
  const heights = scene("acrophobia-heights");
  assert.ok(exposureLevel(heights, { ...defaultConfig(heights), floorLevel: 30, safetyRail: false }) > exposureLevel(heights, defaultConfig(heights)));
});

test("gate: opens one level at a time, and a recent setback closes it", () => {
  assert.equal(evaluateGate([], DEFAULT_RULE, 1).allowed, true);
  assert.equal(evaluateGate([], DEFAULT_RULE, 2).allowed, false);
  const good = summary([level({ level: 1 }), level({ level: 2 })]);
  assert.equal(evaluateGate([good], DEFAULT_RULE, 3).allowed, true);
  assert.equal(evaluateGate([good], DEFAULT_RULE, 4).allowed, false);
  for (const bad of [{ sudsLast: 55 }, { sudsPeak: 90 }, { seconds: 60 }, { stopRequests: 1 }, { sudsLast: null, sudsPeak: null }]) {
    const gate = evaluateGate([good, summary([level({ level: 2, ...bad })])], DEFAULT_RULE, 3);
    assert.equal(gate.allowed, false, JSON.stringify(bad));
    assert.ok(gate.criteria.some((c) => !c.met));
  }
  assert.equal(evaluateGate([good], { ...DEFAULT_RULE, levelCeiling: 2 }, 3).allowed, false);
  assert.equal(evaluateGate([good], { ...DEFAULT_RULE, minSuccessfulVisits: 2 }, 3).allowed, false);
  assert.equal(evaluateGate([good, good], { ...DEFAULT_RULE, minSuccessfulVisits: 2 }, 3).allowed, true);
});

test("gate: a stop request during the session closes that level again", () => {
  const now = summary([level({ level: 1 }), level({ level: 2, sudsLast: 85, sudsPeak: 85, stopRequests: 1 })]);
  const gate = (target: number, rule = DEFAULT_RULE) => closeAfterStop(evaluateGate([now], rule, target), now);
  assert.equal(evaluateGate([now], DEFAULT_RULE, 2).allowed, true, "level 1 went well, so level 2 counts as open between sessions");
  assert.equal(gate(2).allowed, false);
  assert.equal(gate(2).maxAllowedLevel, 1);
  assert.ok(gate(2).criteria.some((c) => !c.met));
  assert.equal(gate(3).criteria.filter((c) => c.text.includes("stop requests")).length, 1, "listed once");
  assert.equal(gate(1).allowed, true, "the first level is always possible");
  assert.equal(gate(2, { ...DEFAULT_RULE, maxStopRequests: 1 }).allowed, true, "the therapist's own limit counts");
});

const input = (over: Partial<AdaptiveInput> = {}): AdaptiveInput => ({
  parameters: pool, config: { ...defaultConfig(pool), exposureStage: 7, waterDepth: 0.55, waterMovement: 40, waterClarity: 60 }, history: [summary([level({ level: 7 })])], rule: DEFAULT_RULE,
  anxietyBefore: 6, anxietyAfter: 3, observation: "COPING", feedbackPace: "SAME", preferences: {}, homework: null, ...over,
});
test("recommendations: every direction, with a reason for each change and only valid settings", () => {
  const up = recommend(input());
  assert.equal(up.direction, "ADVANCE");
  assert.equal(up.proposedLevel, 8);
  const ease = recommend(input({ observation: "OVERWHELMED" }));
  assert.equal(ease.direction, "EASE");
  assert.equal(ease.proposedLevel, 6);
  for (const category of ["LEVEL", "DEPTH", "DISTANCE", "VISIBILITY", "WAVES", "REASSURANCE"]) assert.ok(ease.changes.some((c) => c.category === category), category);
  assert.ok(ease.changes.every((c) => !c.raisesExposure), "easing never raises anything");
  assert.equal(recommend(input({ feedbackPace: "SLOWER" })).direction, "HOLD");
  assert.equal(recommend(input({ homework: { preSuds: 80, postSuds: 75 } })).direction, "HOLD");
  assert.equal(recommend(input({ rule: { ...DEFAULT_RULE, levelCeiling: 7 } })).direction, "HOLD", "never proposes past the gate");
  assert.equal(recommend(input({ preferences: { calmWater: true } })).changes.find((c) => c.parameter === "waterMovement")!.value, 20);
  for (const { slug, parameters } of SCENE_CATALOG) for (const observation of ["CALM", "OVERWHELMED", "AVOIDANT"] as const) for (const lvl of [1, 5, 8]) {
    const config = { ...defaultConfig(parameters), ...(parameters.some((p) => p.key === "exposureStage") ? { exposureStage: lvl } : {}) };
    const r = recommend(input({ parameters, config, observation, history: [summary([level({ level: lvl })])] }));
    const plan = validateConfig(parameters, Object.fromEntries(r.changes.map((c) => [c.parameter, c.value])), config);
    assert.ok(plan.ok, `${slug} ${observation}: ${JSON.stringify(plan)}`);
    assert.ok(r.changes.every((c) => c.reason.text.length > 10) && r.factors.length > 0);
  }
});

test("reports exist in both languages and only state what was measured", () => {
  const base = { scene: { slug: "aquaphobia-poolside", name: "Aquaphobia: Poolside" }, startedAt: null, endedAt: null, plannedMinutes: 20 };
  const none = buildReport({ ...base, summary: summary([], { firstSuds: null, peakSuds: null, lastSuds: null, activeSeconds: 0 }) }, "en").sections;
  assert.match(none.distress, /No distress/);
  const ar = buildReport({ ...base, summary: summary([level({})]) }, "ar").sections;
  for (const text of Object.values(ar)) assert.match(text, /[\u0600-\u06FF]/);
  assert.doesNotMatch(Object.values(ar).join(" ").replace(/SUDS/g, ""), /[A-Za-z]/, "no English left in the Arabic report");
});
