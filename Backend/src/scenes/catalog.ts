/*
 * Therapeutic scene catalog: the single source of truth for the scenes MindWell offers.
 *
 * Rows in the Scene table are synced from this file when the server starts (see syncSceneCatalog),
 * so adding a scene later means adding an entry here (and the matching Unity scene).
 *
 * IMPORTANT: every parameter below must match what the Unity build actually supports.
 * The Unity application reads `slug` and the parameter `key`s; when the Unity scene changes,
 * update this file in the same release.
 */

export type ParameterDefinition =
  | { key: string; label: string; description: string; type: "number"; min: number; max: number; step: number; unit?: string; default: number }
  | { key: string; label: string; description: string; type: "boolean"; default: boolean }
  | { key: string; label: string; description: string; type: "enum"; options: { value: string; label: string }[]; default: string };

export type SceneDefinition = {
  slug: string;
  name: string;
  category: string;
  summary: string;
  description: string;
  therapeuticPurpose: string;
  sortOrder: number;
  parameters: ParameterDefinition[];
};

const intensity: ParameterDefinition = {
  key: "intensity",
  label: "Intensity",
  description: "Overall exposure level the scene starts from.",
  type: "enum",
  options: [
    { value: "LOW", label: "Low" },
    { value: "MEDIUM", label: "Medium" },
    { value: "HIGH", label: "High" },
  ],
  default: "LOW",
};
const ambientVolume: ParameterDefinition = {
  key: "ambientVolume",
  label: "Ambient sound",
  description: "Volume of background sound in the environment (0 is silent).",
  type: "number", min: 0, max: 100, step: 5, unit: "%", default: 40,
};
const crowdSize: ParameterDefinition = {
  key: "crowdSize",
  label: "People in the scene",
  description: "Number of other people present in the environment.",
  type: "number", min: 0, max: 20, step: 1, default: 0,
};
const gazeTargets: ParameterDefinition = {
  key: "gazeTargets",
  label: "Gaze targets",
  description: "Show points the patient can focus on during the exposure.",
  type: "boolean", default: true,
};

export const SCENE_CATALOG: SceneDefinition[] = [
  {
    slug: "aquaphobia-poolside",
    name: "Aquaphobia · Poolside",
    category: "Water",
    summary: "A calm poolside where water exposure is adjusted step by step.",
    description:
      "The patient stands beside a swimming pool. The therapist sets how close the patient starts to the water, how deep the water is, how busy and how loud the environment is.",
    therapeuticPurpose:
      "Gradual, therapist-guided exposure to water for people with a fear of water (aquaphobia), starting from a comfortable distance.",
    sortOrder: 1,
    parameters: [
      intensity,
      {
        key: "distanceFromPool",
        label: "Distance from the pool",
        description: "How far the patient stands from the edge of the pool.",
        type: "number", min: 0.5, max: 10, step: 0.5, unit: "m", default: 5,
      },
      {
        key: "waterDepth",
        label: "Water depth",
        description: "Depth of the pool water.",
        type: "number", min: 0.3, max: 3, step: 0.1, unit: "m", default: 1.2,
      },
      crowdSize,
      ambientVolume,
      gazeTargets,
    ],
  },
  {
    slug: "acrophobia-heights",
    name: "Acrophobia · Heights",
    category: "Heights",
    summary: "A building view where height and distance from the edge are adjusted gradually.",
    description:
      "The patient stands on a building floor with a view down. The therapist sets the floor level, how close the patient is to the edge, whether a safety rail is shown, and how busy and loud the environment is.",
    therapeuticPurpose:
      "Gradual, therapist-guided exposure to heights for people with a fear of heights (acrophobia), increasing height only when the patient is ready.",
    sortOrder: 2,
    parameters: [
      intensity,
      {
        key: "floorLevel",
        label: "Floor level",
        description: "Height of the patient's position, as a building floor.",
        type: "number", min: 1, max: 30, step: 1, default: 3,
      },
      {
        key: "distanceFromEdge",
        label: "Distance from the edge",
        description: "How far the patient stands from the edge.",
        type: "number", min: 0.5, max: 5, step: 0.5, unit: "m", default: 3,
      },
      {
        key: "safetyRail",
        label: "Safety rail",
        description: "Show a safety rail at the edge.",
        type: "boolean", default: true,
      },
      crowdSize,
      ambientVolume,
      gazeTargets,
    ],
  },
];

export type SceneConfig = Record<string, number | boolean | string>;

export function defaultConfig(parameters: ParameterDefinition[]): SceneConfig {
  return Object.fromEntries(parameters.map((p) => [p.key, p.default]));
}

/** Validates one value against a parameter definition. Returns an error message or null. */
export function validateValue(def: ParameterDefinition, value: unknown): string | null {
  if (def.type === "number") {
    if (typeof value !== "number" || !Number.isFinite(value)) return `${def.label} must be a number.`;
    if (value < def.min || value > def.max) return `${def.label} must be between ${def.min} and ${def.max}${def.unit ? ` ${def.unit}` : ""}.`;
    const steps = (value - def.min) / def.step;
    if (Math.abs(steps - Math.round(steps)) > 1e-6) return `${def.label} must change in steps of ${def.step}.`;
    return null;
  }
  if (def.type === "boolean") return typeof value === "boolean" ? null : `${def.label} must be on or off.`;
  return def.options.some((o) => o.value === value) ? null : `${def.label} must be one of: ${def.options.map((o) => o.label).join(", ")}.`;
}

/**
 * Validates a full or partial configuration. Unknown keys are rejected.
 * Returns the merged configuration (defaults + current + changes) or a list of errors.
 */
export function validateConfig(
  parameters: ParameterDefinition[],
  changes: Record<string, unknown>,
  base?: SceneConfig | null,
): { ok: true; config: SceneConfig } | { ok: false; errors: string[] } {
  const byKey = new Map(parameters.map((p) => [p.key, p]));
  const errors: string[] = [];
  const config: SceneConfig = { ...defaultConfig(parameters), ...(base ?? {}) };
  for (const [key, value] of Object.entries(changes)) {
    const def = byKey.get(key);
    if (!def) { errors.push(`"${key}" is not a setting of this scene.`); continue; }
    const error = validateValue(def, value);
    if (error) errors.push(error);
    else config[key] = value as number | boolean | string;
  }
  return errors.length ? { ok: false, errors } : { ok: true, config };
}
