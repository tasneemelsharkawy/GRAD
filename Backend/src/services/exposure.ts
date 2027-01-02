import type { ParameterDefinition, SceneConfig } from "../scenes/catalog.js";

/*
 * Turns scene settings into one exposure level, and headset events into results per level.
 * Pure functions: the stage gate, the adaptive recommendations, the reports and the charts all build on these.
 */

/* ------------------------------------------------------------------ levels */

const has = (parameters: ParameterDefinition[], key: string) => parameters.some((p) => p.key === key);
const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

/** The scene's exposure level: its stage, or for the heights scene (no stages) a level from floor, edge and rail. */
export function exposureLevel(parameters: ParameterDefinition[], config: SceneConfig | null): number {
  const value = (key: string) => config?.[key] ?? parameters.find((p) => p.key === key)?.default;
  if (has(parameters, "exposureStage")) return num(value("exposureStage"), 1);
  if (has(parameters, "floorLevel")) {
    return Math.ceil(num(value("floorLevel"), 1) / 5) + (num(value("distanceFromEdge"), 5) < 1.5 ? 1 : 0) + (value("safetyRail") === false ? 1 : 0);
  }
  return 1;
}
export function highestLevel(parameters: ParameterDefinition[]): number {
  const stage = parameters.find((p) => p.key === "exposureStage");
  return stage?.type === "number" ? stage.max : has(parameters, "floorLevel") ? 8 : 1;
}

/** Which way a setting raises the exposure: 1 when a higher value is harder, -1 when a lower value is harder. */
const RAISES: Record<string, 1 | -1> = {
  exposureStage: 1, intensity: 1, waterDepth: 1, seaDepth: 1, waveHeight: 1, waterMovement: 1, waterLevel: -1, waterClarity: -1,
  distanceFromPool: -1, distanceFromWater: -1, distanceFromEdge: -1, deepWaterFloat: 1, submergedView: 1, poolActivity: 1, beachActivity: 1,
  sharkCount: 1, sharkSize: 1, sharkDistance: -1, floorLevel: 1, safetyRail: -1, crowdSize: 1, lighting: 1, weather: 1,
  breathingGuide: -1, safetyReminders: -1, gazeTargets: -1,
};
const ENUM_ORDER: Record<string, string[]> = {
  intensity: ["LOW", "MEDIUM", "HIGH"], sharkSize: ["SMALL", "MEDIUM", "LARGE"],
};
export function raisesExposure(key: string, previous: unknown, value: unknown): boolean {
  const direction = RAISES[key];
  if (!direction || previous === value) return false;
  const rank = (v: unknown) => (typeof v === "number" ? v : typeof v === "boolean" ? Number(v) : (ENUM_ORDER[key]?.indexOf(String(v)) ?? 0));
  return (rank(value) - rank(previous)) * direction > 0;
}

const LOUDER = new Set(["ambientVolume", "waterSoundVolume"]);
/**
 * Stricter than the stage gate, which doesn't rate light, weather or sound: here darker, stormier and louder count as harder
 * too, and so does ending a pause. Used for the AI's proposals and for changes on their way to the headset.
 * The options of a setting are listed from the easiest to the hardest.
 */
export function makesHarder(def: ParameterDefinition, previous: unknown, value: unknown): boolean {
  if (def.object) return (def.harder ?? []).includes(value as string) && !def.harder!.includes(previous as string);
  if (def.key === "pauseExposure") return previous === true && value === false;
  if (LOUDER.has(def.key)) return Number(value) > Number(previous);
  if (def.type === "enum") return def.options.findIndex((o) => o.value === value) > def.options.findIndex((o) => o.value === previous);
  return raisesExposure(def.key, previous, value);
}

/**
 * The level a live change amounts to. A stage bundles depth, distance and float, so setting those directly must count
 * as the stage they belong to; otherwise "1.3 m of water" would pass a gate that "stage 9" does not.
 * Returns null when nothing in the change raises the exposure: easing is never gated.
 */
export function requestedLevel(parameters: ParameterDefinition[], changes: Record<string, unknown>, current: SceneConfig): number | null {
  const raising = Object.entries(changes).filter(([key, value]) => raisesExposure(key, current[key], value));
  if (!raising.length) return null;
  let level = exposureLevel(parameters, { ...current, ...changes } as SceneConfig);
  if (!has(parameters, "exposureStage")) return level;
  for (const [key, value] of raising) {
    const n = num(value, 0);
    let implied = 1;
    if (key === "waterDepth") implied = n <= 0 ? 1 : n <= 0.25 ? 6 : n <= 0.55 ? 7 : n <= 0.9 ? 8 : 9;
    else if (key === "deepWaterFloat") implied = 10;
    else if (key === "submergedView") implied = 11;
    else if (key === "distanceFromPool" || key === "distanceFromWater" || key === "distanceFromEdge") implied = n < 2 ? 3 : n < 4.5 ? 2 : 1;
    else if (key === "sharkSize") implied = value === "LARGE" ? 7 : value === "MEDIUM" ? 4 : 1;
    // Stages 8-10 are at sea, where 80, 50 and 25 m separate the stages; before that the sharks are behind glass.
    else if (key === "sharkDistance") implied = num(current.exposureStage, 1) >= 8 ? (n < 50 ? 10 : n < 80 ? 9 : 8) : n < 1.8 ? 7 : n < 2 ? 6 : n < 3 ? 5 : n < 8 ? 3 : 1;
    level = Math.max(level, implied);
  }
  return Math.min(level, highestLevel(parameters));
}

/* ----------------------------------------------------------------- results */

export type LevelResult = { level: number; seconds: number; sudsFirst: number | null; sudsPeak: number | null; sudsLast: number | null; ratings: number; stopRequests: number };
export type ExposureSummary = {
  version: 1;
  levels: LevelResult[];
  suds: { t: number; value: number; level: number }[];
  firstSuds: number | null; peakSuds: number | null; lastSuds: number | null;
  activeSeconds: number;
  stopRequests: { t: number; level: number; method: string | null }[];
  pauses: number;
  cybersickness: "none" | "mild" | "strong" | null;
  interactions: Record<string, number>;
  eventCount: number;
};
export type RawEvent = { type: string; payload: unknown; createdAt: Date };

const MAX_SERIES = 300;
const SICKNESS = ["none", "mild", "strong"] as const;

/** Results of one session from the events its headset sent. Nothing is estimated: what was not reported stays null. */
export function summarizeExposure(raw: RawEvent[], startLevel: number, endedAt: Date | null, levelOf?: (applied: Record<string, unknown>) => number): ExposureSummary {
  const events = raw
    .map((e) => {
      const p = (e.payload ?? {}) as Record<string, unknown>;
      const occurred = typeof p.occurredAt === "string" ? Date.parse(p.occurredAt) : NaN;
      return { type: e.type.replace(/^vr\./, ""), p, at: Number.isNaN(occurred) ? e.createdAt.getTime() : occurred };
    })
    .sort((a, b) => a.at - b.at);
  const start = events.find((e) => e.type === "scene.started")?.at ?? events[0]?.at ?? 0;
  const seconds = (at: number) => Math.max(0, Math.round((at - start) / 1000));

  const levels = new Map<number, LevelResult & { summarySeconds: number }>();
  const at = (level: number) => {
    let r = levels.get(level);
    if (!r) { r = { level, seconds: 0, sudsFirst: null, sudsPeak: null, sudsLast: null, ratings: 0, stopRequests: 0, summarySeconds: 0 }; levels.set(level, r); }
    return r;
  };
  const rate = (r: LevelResult, first: number | null, peak: number | null, last: number | null) => {
    r.sudsFirst ??= first;
    if (peak != null) r.sudsPeak = Math.max(r.sudsPeak ?? 0, peak);
    if (last != null) r.sudsLast = last;
  };
  const score = (v: unknown) => (typeof v === "number" && v >= 0 && v <= 100 ? v : null);

  // The first change tells which level the session started from; the stored settings only show where it ended.
  const firstChange = events.find((e) => e.type === "stage.changed")?.p.from;
  let level = typeof firstChange === "number" ? firstChange : startLevel;
  let runningSince: number | null = null;
  let activeSeconds = 0;
  let pauses = 0;
  let sickness = -1;
  const suds: ExposureSummary["suds"] = [];
  const stopRequests: ExposureSummary["stopRequests"] = [];
  const interactions: Record<string, number> = {};
  const settle = (until: number) => {
    if (runningSince == null) return;
    const spent = Math.max(0, (until - runningSince) / 1000);
    activeSeconds += spent;
    at(level).seconds += spent;
    runningSince = null;
  };
  const moveTo = (next: number, when: number) => {
    const running = runningSince != null;
    settle(when);
    level = next;
    if (running) runningSince = when;
  };

  for (const e of events) {
    const stage = typeof e.p.stage === "number" ? e.p.stage : null;
    switch (e.type) {
      case "scene.started": case "scene.resumed":
        settle(e.at);
        if (stage != null) level = stage;
        runningSince = e.at;
        break;
      case "scene.paused": settle(e.at); pauses++; break;
      case "scene.stopped": settle(e.at); break;
      case "stage.changed": if (typeof e.p.to === "number") moveTo(e.p.to, e.at); break;
      case "parameter.applied": {
        const next = typeof e.p.exposureStage === "number" ? e.p.exposureStage : levelOf?.(e.p);
        if (next != null && next !== level) moveTo(next, e.at);
        break;
      }
      case "suds.reported": {
        const value = score(e.p.suds) ?? score(e.p.value);
        if (value == null) break;
        suds.push({ t: seconds(e.at), value, level: stage ?? level });
        // Ratings before and after the exposure belong to the session, not to a level.
        if (e.p.context !== "pre" && e.p.context !== "post") { const r = at(stage ?? level); r.ratings++; rate(r, value, value, value); }
        break;
      }
      case "stage.summary":
        if (stage == null) break;
        rate(at(stage), score(e.p.sudsFirst), score(e.p.sudsPeak), score(e.p.sudsLast));
        at(stage).summarySeconds += num(e.p.seconds, 0);
        break;
      case "patient.stop_requested":
        settle(e.at);
        stopRequests.push({ t: seconds(e.at), level: stage ?? level, method: typeof e.p.method === "string" ? e.p.method : null });
        at(stage ?? level).stopRequests++;
        break;
      case "cybersickness.reported":
        sickness = Math.max(sickness, typeof e.p.level === "number" ? Math.min(2, Math.round(e.p.level)) : SICKNESS.indexOf(e.p.level as "none"));
        break;
      case "patient.interaction":
        if (typeof e.p.kind === "string") interactions[e.p.kind] = (interactions[e.p.kind] ?? 0) + 1;
        break;
    }
  }
  settle(endedAt?.getTime() ?? events[events.length - 1]?.at ?? 0);

  const results = [...levels.values()]
    // The headset's own stage summaries know the exact active time, so they win over the time worked out here.
    .map(({ summarySeconds, ...r }) => ({ ...r, seconds: Math.round(summarySeconds || r.seconds) }))
    .filter((r) => r.seconds > 0 || r.sudsPeak != null || r.stopRequests > 0)
    .sort((a, b) => a.level - b.level);
  const peaks = [...suds.map((s) => s.value), ...results.flatMap((r) => (r.sudsPeak != null ? [r.sudsPeak] : []))];
  const every = Math.ceil(suds.length / MAX_SERIES) || 1;
  return {
    version: 1,
    levels: results,
    suds: suds.filter((_, i) => i % every === 0 || i === suds.length - 1),
    firstSuds: suds[0]?.value ?? results[0]?.sudsFirst ?? null,
    peakSuds: peaks.length ? Math.max(...peaks) : null,
    lastSuds: suds[suds.length - 1]?.value ?? results[results.length - 1]?.sudsLast ?? null,
    activeSeconds: Math.round(activeSeconds) || results.reduce((sum, r) => sum + r.seconds, 0),
    stopRequests, pauses,
    cybersickness: SICKNESS[sickness] ?? null,
    interactions,
    eventCount: raw.length,
  };
}
