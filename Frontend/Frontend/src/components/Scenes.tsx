import { useId, useState } from "react";
import type { ParameterDefinition, SceneConfig } from "../lib/api";
import { tr } from "../lib/i18n";

/** Illustrations for the scene cards (drawn, not screenshots of the VR scenes). */
export function SceneArt({ slug, className = "" }: { slug: string; className?: string }) {
  const id = useId().replace(/:/g, "");
  if (slug === "aquaphobia-sea") {
    return (
      <svg className={`th-scene-art ${className}`} viewBox="0 0 320 180" role="img" aria-label={tr("Illustration of a beach and the sea")}>
        <defs>
          <linearGradient id={`sky${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2a2063" /><stop offset="1" stopColor="#5b46b8" /></linearGradient>
          <linearGradient id={`sea${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#3a8fd0" /><stop offset="1" stopColor="#7fd3f2" /></linearGradient>
        </defs>
        <rect width="320" height="180" fill={`url(#sky${id})`} />
        <path d="M0 92h320v46H0z" fill={`url(#sea${id})`} />
        <path d="M0 100l40-18 30 10v6H0zM320 98l-46-20-30 12v8h76z" fill="#3b2f7c" />
        <path d="M0 138c40-8 80 4 120-2s90-10 130-4 50 4 70 2v48H0z" fill="#e9dcc0" />
        <path d="M10 134c30-6 60 2 90-2s70-8 110-3 70 5 100 2" fill="none" stroke="#f4efff" strokeWidth="3" strokeLinecap="round" />
        <path d="M232 150l14-22 14 22" fill="#f6e7b8" stroke="#f4efff" strokeWidth="2" strokeLinejoin="round" /><path d="M246 128v32" stroke="#f4efff" strokeWidth="2" />
        <circle cx="64" cy="40" r="14" fill="#f6e7b8" opacity=".9" />
      </svg>
    );
  }
  if (slug.startsWith("thalassophobia")) {
    return (
      <svg className={`th-scene-art ${className}`} viewBox="0 0 320 180" role="img" aria-label={tr("Illustration of a platform on the open sea")}>
        <defs>
          <linearGradient id={`sky${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2a2063" /><stop offset="1" stopColor="#5b46b8" /></linearGradient>
          <linearGradient id={`deep${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#3a8fd0" /><stop offset="1" stopColor="#0e1440" /></linearGradient>
        </defs>
        <rect width="320" height="180" fill={`url(#sky${id})`} />
        <rect y="84" width="320" height="96" fill={`url(#deep${id})`} />
        <path d="M0 92c30-4 60 4 90 0s60-4 90 0 60 4 90 0 40-4 50-2M0 104c34-4 64 4 96 0s64-4 96 0 64 4 96 0 26-2 32-1" fill="none" stroke="#e8f8ff" strokeWidth="2" opacity=".7" />
        <path d="M112 96h96l-8 10h-80z" fill="#d9cdf6" stroke="#f4efff" strokeWidth="2" strokeLinejoin="round" />
        <path d="M120 96v-16M200 96v-16M120 82h80" stroke="#f4efff" strokeWidth="3" strokeLinecap="round" />
        <path d="M160 108v60" stroke="#7fd3f2" strokeWidth="2" strokeDasharray="4 6" opacity=".6" />
        <circle cx="64" cy="40" r="14" fill="#f6e7b8" opacity=".9" />
      </svg>
    );
  }
  if (slug.startsWith("squalophobia")) {
    return (
      <svg className={`th-scene-art ${className}`} viewBox="0 0 320 180" role="img" aria-label={tr("Illustration of an aquarium window with a shark")}>
        <defs>
          <linearGradient id={`tank${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#7fd3f2" /><stop offset="1" stopColor="#2a4f9a" /></linearGradient>
        </defs>
        <rect width="320" height="180" fill="#2a2063" />
        <rect x="28" y="24" width="264" height="120" rx="10" fill={`url(#tank${id})`} stroke="#f4efff" strokeWidth="4" />
        <path d="M92 84c30-16 86-18 122-4l20-12-4 18 6 16-22-10c-36 12-90 10-122-8z" fill="#d9cdf6" />
        <path d="M150 72l12-18 8 18z" fill="#d9cdf6" />
        <circle cx="106" cy="83" r="2.5" fill="#2a2063" />
        <path d="M48 136c10-8 18-8 28 0M244 136c8-10 18-12 28 0" fill="none" stroke="#3b2f7c" strokeWidth="6" strokeLinecap="round" />
        <rect y="150" width="320" height="30" fill="#3b2f7c" />
      </svg>
    );
  }
  if (slug.startsWith("aquaphobia")) {
    return (
      <svg className={`th-scene-art ${className}`} viewBox="0 0 320 180" role="img" aria-label={tr("Illustration of a poolside")}>
        <defs>
          <linearGradient id={`sky${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2a2063" /><stop offset="1" stopColor="#5b46b8" /></linearGradient>
          <linearGradient id={`water${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#7fd3f2" /><stop offset="1" stopColor="#3a8fd0" /></linearGradient>
        </defs>
        <rect width="320" height="180" fill={`url(#sky${id})`} />
        <rect y="96" width="320" height="84" fill="#d9cdf6" />
        <path d="M44 112h232l22 52H22z" fill={`url(#water${id})`} stroke="#f4efff" strokeWidth="4" strokeLinejoin="round" />
        <path d="M58 128c14-5 26 5 40 0s26-5 40 0 26 5 40 0 26-5 40 0 26 5 34 0M50 146c16-5 28 5 44 0s28-5 44 0 28 5 44 0 28-5 44 0 28 5 38 0" fill="none" stroke="#e8f8ff" strokeWidth="2.5" strokeLinecap="round" opacity=".8" />
        <path d="M246 104v-26M262 104v-26M246 84h16M246 94h16" stroke="#f4efff" strokeWidth="3" strokeLinecap="round" />
        <circle cx="64" cy="40" r="14" fill="#f6e7b8" opacity=".9" />
      </svg>
    );
  }
  if (slug.startsWith("acrophobia")) {
    return (
      <svg className={`th-scene-art ${className}`} viewBox="0 0 320 180" role="img" aria-label={tr("Illustration of a high building view")}>
        <defs><linearGradient id={`sky${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2a2063" /><stop offset="1" stopColor="#7a5bd6" /></linearGradient></defs>
        <rect width="320" height="180" fill={`url(#sky${id})`} />
        {[[20, 120, 36], [62, 96, 30], [100, 132, 26], [196, 110, 34], [236, 86, 28], [270, 126, 40]].map(([x, y, w]) => (
          <g key={x}><rect x={x} y={y} width={w} height={180 - y} fill="#3b2f7c" />
            {Array.from({ length: Math.floor((180 - y) / 14) }, (_, i) => <rect key={i} x={x + 6} y={y + 6 + i * 14} width={w - 12} height="4" fill="#cbbcfa" opacity=".35" />)}
          </g>
        ))}
        <path d="M128 40h64v140h-64z" fill="#efe6ff" />
        <path d="M120 40h80" stroke="#f4efff" strokeWidth="6" strokeLinecap="round" />
        <path d="M124 26h72M124 26v14M148 26v14M172 26v14M196 26v14" stroke="#cbbcfa" strokeWidth="3" strokeLinecap="round" />
        {Array.from({ length: 9 }, (_, i) => <rect key={i} x="140" y={54 + i * 14} width="40" height="5" fill="#7a5bd6" opacity=".55" />)}
      </svg>
    );
  }
  return (
    <svg className={`th-scene-art ${className}`} viewBox="0 0 320 180" role="img" aria-label={tr("Scene illustration")}>
      <rect width="320" height="180" fill="#2a2063" /><circle cx="160" cy="90" r="40" fill="#5b46b8" />
    </svg>
  );
}

export function formatValue(def: ParameterDefinition, value: unknown) {
  if (def.object && def.type === "boolean") return value ? tr("There") : tr("Taken away");
  if (def.type === "boolean") return value ? tr("On") : tr("Off");
  if (def.type === "enum") return tr(def.options.find((o) => o.value === value)?.label ?? String(value));
  return `${value}${def.unit ? ` ${tr(def.unit)}` : ""}`;
}

/**
 * The scene's exposure level, as the stage gate counts it: its stage, or for the heights scene (which has no stages)
 * a level from floor, edge distance and rail. Keep in step with exposureLevel in Backend/src/services/exposure.ts.
 */
export function exposureLevel(parameters: ParameterDefinition[], config: SceneConfig | null): number {
  const value = (key: string) => config?.[key] ?? parameters.find((p) => p.key === key)?.default;
  const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
  const has = (key: string) => parameters.some((p) => p.key === key);
  if (has("exposureStage")) return num(value("exposureStage"), 1);
  if (has("floorLevel")) return Math.ceil(num(value("floorLevel"), 1) / 5) + (num(value("distanceFromEdge"), 5) < 1.5 ? 1 : 0) + (value("safetyRail") === false ? 1 : 0);
  return 1;
}

/** What a therapist needs in most sessions. Everything else is one click away, in a group. */
const MAIN = new Set(["exposureStage", "floorLevel", "distanceFromEdge", "safetyRail", "intensity", "breathingGuide", "pauseExposure"]);
const GROUP_KEYS: [string, string[]][] = [
  ["Water and distance", ["distanceFromPool", "distanceFromWater", "distanceFromEdge", "waterDepth", "deepWaterFloat", "waterLevel", "waterClarity", "waterMovement", "waveHeight", "seaDepth", "submergedView", "sharkCount", "sharkSize", "sharkDistance"]],
  ["Light, weather and sound", ["lighting", "weather", "ambientVolume", "waterSoundVolume", "hallEcho", "poolActivity", "beachActivity", "crowdSize"]],
];
const OTHER_GROUP = "Help for the patient and ratings";
/** Only while the assistant's suggestion about them is being changed: otherwise things are asked for in words. */
const THINGS_GROUP = "Things in the scene";

/**
 * One choice for the whole mood of the scene. The same values as ApplyIntensityPreset in the VR app's AquaphobiaEnvironment.cs;
 * sent one by one as well, because a setting in the plan wins over the preset there.
 */
const MOOD_VALUES: Record<string, SceneConfig> = {
  LOW: { waterMovement: 10, waterClarity: 95, poolActivity: 0, ambientVolume: 30, waterSoundVolume: 30, lighting: "BRIGHT", weather: "CLEAR", seaDepth: 8 },
  MEDIUM: { waterMovement: 30, waterClarity: 80, poolActivity: 20, ambientVolume: 40, waterSoundVolume: 40, lighting: "NORMAL", weather: "CLEAR", seaDepth: 16 },
  HIGH: { waterMovement: 55, waterClarity: 60, poolActivity: 50, ambientVolume: 55, waterSoundVolume: 55, lighting: "DIM", weather: "OVERCAST", seaDepth: 40 },
};
const SAME_SETTING: Record<string, string> = { waveHeight: "waterMovement", beachActivity: "poolActivity" };
const moodOf = (parameters: ParameterDefinition[], level: string): SceneConfig => Object.fromEntries(parameters.flatMap((p) => {
  const value = parameters.some((x) => x.key === "exposureStage") ? MOOD_VALUES[level]?.[SAME_SETTING[p.key] ?? p.key] : undefined;
  return value === undefined ? [] : [[p.key, value]];
}));

/** Controls for a scene's settings, from the definitions the backend provides. `changed`: settings that must be in sight, such as a proposal's. */
export function SceneConfigEditor({ parameters, value, onChange, disabled, slug, live, changed = [] }: { parameters: ParameterDefinition[]; value: SceneConfig; onChange: (next: SceneConfig) => void; disabled?: boolean; slug?: string; live?: boolean; changed?: string[] }) {
  const uid = useId(); // several editors can be on one page
  const [explained, setExplained] = useState<string | null>(null);
  const [open, setOpen] = useState<string[]>([]);
  const set = (key: string, v: number | boolean | string) => onChange({ ...value, [key]: v, ...(key === "intensity" ? moodOf(parameters, String(v)) : {}) });
  const staged = parameters.some((p) => p.key === "exposureStage");
  const isMain = (key: string) => MAIN.has(key) && !(staged && key === "distanceFromEdge");
  // A pause means nothing in a plan.
  const shown = parameters.filter((p) => (live || p.key !== "pauseExposure") && (!p.object || changed.includes(p.key)));
  const main = [...MAIN].flatMap((key) => shown.find((p) => p.key === key && isMain(key)) ?? []);
  const rest = shown.filter((p) => !isMain(p.key));
  const groups = [...GROUP_KEYS.map(([name, keys]) => ({ name, items: rest.filter((p) => keys.includes(p.key)) })),
    { name: THINGS_GROUP, items: rest.filter((p) => p.object) },
    { name: OTHER_GROUP, items: rest.filter((p) => !p.object && !GROUP_KEYS.some(([, keys]) => keys.includes(p.key))) }].filter((g) => g.items.length);

  const row = (p: ParameterDefinition) => {
    const current = value[p.key] ?? p.default;
    const labelId = `label-${p.key}${uid}`, descId = `desc-${p.key}${uid}`;
    const stage = p.key === "exposureStage" && p.type === "number";
    const choice = (options: { value: string | boolean; label: string }[]) => (
      <div className="th-segmented" role="radiogroup" aria-labelledby={labelId} aria-describedby={descId}>
        {options.map((o) => <button key={String(o.value)} type="button" role="radio" aria-checked={current === o.value} className={current === o.value ? "is-active" : ""} disabled={disabled} onClick={() => set(p.key, o.value)}>{tr(o.label)}</button>)}
      </div>
    );
    return (
      <div key={p.key} className="th-config-row">
        <div className="th-config-label">
          <span><span id={labelId}>{p.key === "intensity" && staged ? tr("Mood of the scene") : tr(p.label)}</span>
            <button type="button" className="th-info" aria-label={tr("What is this?")} aria-describedby={labelId} aria-expanded={explained === p.key} onClick={() => setExplained(explained === p.key ? null : p.key)}>?</button></span>
          {p.type === "number" && !stage && <strong aria-hidden="true">{formatValue(p, current)}</strong>}
        </div>
        {stage ? (
          <select className="th-select" value={Number(current)} disabled={disabled} aria-labelledby={labelId} onChange={(e) => set(p.key, Number(e.target.value))}>
            {Array.from({ length: p.max - p.min + 1 }, (_, i) => p.min + i).map((n) => { const name = slug && stageName(slug, n); return <option key={n} value={n}>{name ? `${n} · ${tr(name)}` : n}</option>; })}
          </select>
        ) : p.type === "number" ? (
          <input type="range" min={p.min} max={p.max} step={p.step} value={Number(current)} disabled={disabled}
            aria-labelledby={labelId} aria-describedby={descId} aria-valuetext={formatValue(p, current)}
            onChange={(e) => set(p.key, Number(e.target.value))} />
        ) : choice(p.type === "boolean" ? [{ value: true, label: "On" }, { value: false, label: "Off" }] : p.options)}
        <p id={descId} className="th-fineprint" hidden={explained !== p.key}>{p.key === "intensity" && staged ? tr("Sets the water, light, weather and sounds in one go. You can still change each of them below.") : tr(p.description)}{p.type === "number" ? ` (${p.min}–${p.max}${p.unit ? ` ${tr(p.unit)}` : ""})` : ""}</p>
      </div>
    );
  };
  return (
    <div className="th-config">
      {main.map(row)}
      {groups.map((g) => {
        const count = g.items.filter((p) => changed.includes(p.key)).length;
        const isOpen = open.includes(g.name);
        return (
          <div key={g.name} className="th-config-group">
            <button type="button" className="th-config-toggle" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? open.filter((n) => n !== g.name) : [...open, g.name])}>
              <span>{tr(g.name)}</span>{count > 0 && <span className="th-tag">{tr("{0} changed", [count])}</span>}<span aria-hidden="true">{isOpen ? "−" : "+"}</span>
            </button>
            {isOpen && g.items.map(row)}
          </div>
        );
      })}
    </div>
  );
}

export const defaultsOf = (parameters: ParameterDefinition[]): SceneConfig => Object.fromEntries(parameters.map((p) => [p.key, p.default]));

/** Stage names per scene, as the VR app numbers them (see the scene catalog). */
export const STAGE_NAMES_BY_SCENE: Record<string, Record<number, string>> = {
  "aquaphobia-poolside": {
    1: "Watch the pool from 5 m", 2: "Walk to 2 m from the edge", 3: "Stand at the edge", 4: "Sit with feet in the water", 5: "Reach in and touch the water",
    6: "Stand in ankle-deep water", 7: "Wade to knee depth", 8: "Wade toward waist depth", 9: "Look into deeper water", 10: "Deep water holding a float", 11: "Therapist-approved challenge",
  },
  "aquaphobia-sea": {
    1: "Watch the sea from the boardwalk", 2: "Walk onto the beach, to 2 m", 3: "Stand at the waterline", 4: "Sit as the waves reach the feet", 5: "Reach in and touch the water",
    6: "Stand in ankle-deep water", 7: "Wade to knee depth", 8: "Wade toward waist depth", 9: "Chest depth by the buoy line", 10: "Deep water holding a float", 11: "Therapist-approved challenge",
  },
  "thalassophobia-deep-sea": {
    1: "Watch the open sea from mid-platform", 2: "Walk toward the edge", 3: "Stand at the edge and look down", 4: "Sit with feet in the water", 5: "Reach in and touch the water",
    6: "First swim step (ankle deep)", 7: "Knee deep on the steps", 8: "Waist deep on the steps", 9: "Landing over deep water", 10: "Float over the deep water", 11: "Therapist-approved challenge",
  },
  "squalophobia-sharks": {
    1: "Pictures of sharks", 2: "Small sharks far away behind glass", 3: "Small sharks close to the glass", 4: "Larger sharks behind glass", 5: "Larger sharks close to the glass",
    6: "Walk through the shark tunnel", 7: "Big sharks over the tunnel", 8: "A fin far out at sea", 9: "Knee-deep, fin far out", 10: "Waist-deep, shark passing at a distance",
  },
};
export const stageName = (slug: string, stage: number): string | undefined => STAGE_NAMES_BY_SCENE[slug]?.[stage];
