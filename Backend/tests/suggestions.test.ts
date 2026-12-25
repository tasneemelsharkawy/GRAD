/* Unit tests for the scene suggestions: example patients and the scene to expect for each. No database needed. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { SCENE_CATALOG } from "../src/scenes/catalog.js";
import { PATHWAYS, SCENE_FIT } from "../src/scenes/pathways.js";
import { highestLevel } from "../src/services/exposure.js";
import type { ExposureSummary, LevelResult } from "../src/services/exposure.js";
import { DEFAULT_RULE } from "../src/services/gate.js";
import { suggestScenes } from "../src/services/sceneSuggestions.js";
import type { FearProfileInput, SuggestionInput } from "../src/services/sceneSuggestions.js";

const POOL = "aquaphobia-poolside", SEA = "aquaphobia-sea", DEEP = "thalassophobia-deep-sea", SHARKS = "squalophobia-sharks", HEIGHTS = "acrophobia-heights";
const scenes = SCENE_CATALOG.map((s) => ({ slug: s.slug, name: s.name, topLevel: highestLevel(s.parameters), headsetAvailable: s.headsetAvailable ?? true }));
const profile = (fears: FearProfileInput["fears"], over: Partial<FearProfileInput> = {}): FearProfileInput => ({ fears, triggers: [], motionSickness: "NONE", goal: null, ...over });
const session = (level: number, over: Partial<LevelResult> = {}, more: Partial<ExposureSummary> = {}): ExposureSummary => {
  const l = { level, seconds: 300, sudsFirst: 60, sudsPeak: 60, sudsLast: 20, ratings: 3, stopRequests: 0, ...over };
  return { version: 1, levels: [l], suds: [], firstSuds: 60, peakSuds: 60, lastSuds: l.sudsLast, activeSeconds: 300, stopRequests: Array.from({ length: l.stopRequests }, () => ({ t: 1, level, method: null })), pauses: 0, cybersickness: null, interactions: {}, eventCount: 5, ...more };
};
function ask(over: Partial<SuggestionInput>, last?: { slug: string; observation?: string; feedbackPace?: string }) {
  const history = over.history ?? {};
  const latest = last ? { slug: last.slug, summary: history[last.slug]?.at(-1) ?? null, observation: last.observation ?? null, feedbackPace: last.feedbackPace ?? null } : null;
  const r = suggestScenes({ scenes, profile: null, history, used: Object.keys(history), latest, rule: DEFAULT_RULE, homework: null, rejected: [], ...over });
  return { ...r, slugs: r.suggestions.map((s) => s.slug), held: Object.fromEntries(r.heldBack.map((h) => [h.slug, h.reason.text])) };
}

test("pathways cover every scene, with levels that exist", () => {
  assert.deepEqual(Object.keys(SCENE_FIT).sort(), scenes.map((s) => s.slug).sort());
  for (const step of PATHWAYS.flat()) assert.ok(step.readyLevel <= scenes.find((s) => s.slug === step.slug)!.topLevel, step.slug);
});
test("nothing known: no suggestion", () => {
  const r = ask({});
  assert.equal(r.basis, "NONE");
  assert.deepEqual(r.slugs, []);
});
test("a new patient starts at level 1, and the easier scene comes first in the path", () => {
  const r = ask({ profile: profile({ pools: 60, openSea: 80 }, { goal: "openSea" }) });
  assert.equal(r.basis, "PROFILE");
  assert.deepEqual(r.slugs, [POOL]);
  assert.equal(r.suggestions[0]!.startLevel, 1);
  assert.match(r.held[SEA]!, /^Comes after/);
});
test("only the fear that is there: sharks are suggested to nobody else", () => {
  assert.deepEqual(ask({ profile: profile({ sharks: 70 }) }).slugs, [SHARKS]);
  assert.ok(!ask({ profile: profile({ pools: 90, openSea: 90, deepWater: 90 }) }).slugs.includes(SHARKS));
  assert.deepEqual(ask({ profile: profile({ pools: 20 }) }).slugs, [], "a weak fear is not enough");
});
test("a very strong fear gets a gentler way in", () => {
  const r = ask({ profile: profile({ deepWater: 90 }) });
  assert.deepEqual(new Set(r.slugs), new Set([DEEP, SEA]));
  assert.equal(r.slugs[0], SEA);
});
test("pool completed: the sea is next, from level 1 whatever was reached in the pool", () => {
  const r = ask({ profile: profile({ pools: 60, openSea: 70 }, { goal: "openSea" }), history: { [POOL]: [session(8)] }, homework: { preSuds: 70, postSuds: 40 } }, { slug: POOL });
  assert.equal(r.slugs[0], SEA);
  assert.equal(r.suggestions[0]!.startLevel, 1);
  assert.ok(r.suggestions[0]!.reasons.some((x) => x.text.startsWith("Next step after")));
  assert.equal(ask({ history: { [POOL]: [session(8)] } }, { slug: POOL }).slugs[0], SEA, "also without a profile");
});
test("in the middle of a scene: go on with it, never above the open level", () => {
  const good = ask({ profile: profile({ pools: 60 }), history: { [POOL]: [session(3)] } }, { slug: POOL });
  assert.deepEqual([good.slugs[0], good.suggestions[0]!.startLevel], [POOL, 3]);
  // Level 5 was reached with an override but not completed; only level 1 is open.
  const failed = ask({ profile: profile({ pools: 60 }), history: { [POOL]: [session(5, { sudsLast: 50 })] } }, { slug: POOL });
  assert.equal(failed.suggestions[0]!.startLevel, 1);
});
test("a practised scene whose fear the profile rules out is dropped, unless it leads to a feared one", () => {
  const history = { [SHARKS]: [session(2)], [SEA]: [session(2)] };
  assert.deepEqual(ask({ profile: profile({ deepWater: 60 }), history }, { slug: SEA }).slugs, [SEA]);
  assert.deepEqual(ask({ profile: profile({ sharks: 60 }), history }, { slug: SEA }).slugs, [SHARKS]);
});
test("after a hard session: easier in the same scene, and nothing new", () => {
  const fears = profile({ pools: 60, sharks: 90 });
  const good = session(3);
  const cases: [ExposureSummary, { observation?: string; feedbackPace?: string }][] = [
    [session(3, { stopRequests: 1 }), {}], [session(3, { sudsLast: 85 }), {}], [session(3, {}, { cybersickness: "strong" }), {}], [good, { observation: "OVERWHELMED" }], [good, { feedbackPace: "SLOWER" }],
  ];
  for (const [last, said] of cases) {
    const r = ask({ profile: fears, history: { [POOL]: [session(2), last] } }, { slug: POOL, ...said });
    assert.deepEqual(r.slugs, [POOL]);
    assert.equal(r.suggestions[0]!.startLevel, 2);
    assert.match(r.held[SHARKS]!, /difficult session/);
    assert.ok(r.suggestions[0]!.reasons.some((x) => x.effect === "caution"));
  }
  // The headset sent nothing, but the therapist's observation still counts.
  assert.deepEqual(ask({ profile: fears, used: [POOL] }, { slug: POOL, observation: "OVERWHELMED" }).slugs, [POOL]);
});
test("held back: not in the headset, strong motion sickness, rejected by the therapist", () => {
  assert.match(ask({ profile: profile({ heights: 90 }) }).held[HEIGHTS]!, /isn't available for sessions/);
  const sick = ask({ profile: profile({ deepWater: 60 }, { motionSickness: "STRONG" }) });
  assert.deepEqual(sick.slugs, []);
  assert.match(sick.held[DEEP]!, /moves a lot/);
  assert.match(ask({ profile: profile({ sharks: 60 }), rejected: [SHARKS] }).held[SHARKS]!, /not suitable/);
});
test("completed scenes are not suggested again, and there are never more than three", () => {
  assert.match(ask({ profile: profile({ sharks: 60 }), history: { [SHARKS]: [session(10)] } }, { slug: SHARKS }).held[SHARKS]!, /All levels/);
  const all = Object.fromEntries([POOL, SEA, DEEP, SHARKS].map((s) => [s, [session(2)]]));
  assert.equal(ask({ profile: profile({ pools: 50, openSea: 50, deepWater: 50, sharks: 50 }), history: all }, { slug: POOL }).slugs.length, 3);
});
