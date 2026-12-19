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
    name: "Aquaphobia · Indoor pool",
    category: "Water",
    summary: "An indoor swimming pool where water exposure is graded step by step, from watching at a distance to deep water with a float.",
    description:
      "The patient is in an indoor swimming pool. The therapist chooses a stage of the exposure hierarchy (distance, edge, sitting with feet in the water, touching the water, ankle, knee and waist depth, deeper water, deep water holding a float) and fine-tunes how the water looks and sounds. Raising a stage never moves the patient: the VR app invites them and they choose whether to go.",
    therapeuticPurpose:
      "Graded, therapist-led exposure for fear of water (aquaphobia). Evidence-informed, not evidence-based: VR exposure is well supported for specific phobias, but water-specific parameters (depths, progression criteria, haptics) are untested.",
    sortOrder: 1,
    parameters: [
      {
        ...intensity,
        description: "Preset for how lively the water and the pool are (water movement, clarity and other swimmers). Individual settings below override it.",
      },
      {
        key: "exposureStage",
        label: "Exposure stage",
        description:
          "1 watch from 5 m · 2 approach to 2 m · 3 stand at the edge · 4 sit at the edge, feet in the water · 5 touch the water · 6 ankle-deep (0.2 m) · 7 knee-deep (0.5 m) · 8 toward waist depth (0.9 m) · 9 view deeper water (shallow floor 1.2 m) · 10 deep water holding a float (no floor beneath, head always above water) · 11 therapist-approved challenge (deep water plus diving: the patient goes under only while holding a button, rises on release, back up automatically after 20 s). Stages are a menu, not a fixed sequence. A stage sets the closest approach, deepest water, float and underwater view; in the session plan the stage decides them (a planned distance larger than the default is kept), and during the session you can fine-tune them after choosing the stage.",
        type: "number", min: 1, max: 11, step: 1, default: 1,
      },
      {
        key: "distanceFromPool",
        label: "Closest approach to the water",
        description: "The patient cannot walk closer to the water than this. 0 lets them reach the edge.",
        type: "number", min: 0, max: 10, step: 0.5, unit: "m", default: 4.5,
      },
      {
        key: "waterDepth",
        label: "Deepest water the patient can stand in",
        description: "0 keeps the patient on the deck (the steps stay closed). The pool's steps are 0.2, 0.5 and 0.9 m deep and the shallow floor 1.2 m.",
        type: "number", min: 0, max: 1.3, step: 0.05, unit: "m", default: 0,
      },
      {
        key: "deepWaterFloat",
        label: "Deep water with a float",
        description: "Lets the patient float in the deep end while holding a float. The head always stays above the water and they cannot sink or dive.",
        type: "boolean", default: false,
      },
      {
        key: "waterLevel",
        label: "Water level below the edge",
        description: "How far the water surface is below the pool edge. A higher level makes every step and the floor deeper. Changes ease in slowly.",
        type: "number", min: 5, max: 60, step: 5, unit: "cm", default: 15,
      },
      {
        key: "waterClarity",
        label: "Water clarity",
        description: "100 is crystal clear (the floor is easy to see); lower values make the water murkier.",
        type: "number", min: 0, max: 100, step: 5, unit: "%", default: 85,
      },
      {
        key: "waterMovement",
        label: "Water movement",
        description: "0 is a still surface; higher values add ripples and waves.",
        type: "number", min: 0, max: 100, step: 5, unit: "%", default: 25,
      },
      {
        key: "lighting",
        label: "Lighting",
        description: "Brightness of the pool hall.",
        type: "enum",
        options: [
          { value: "BRIGHT", label: "Bright" },
          { value: "NORMAL", label: "Normal" },
          { value: "DIM", label: "Dim" },
        ],
        default: "NORMAL",
      },
      {
        key: "weather",
        label: "Weather outside",
        description: "Light through the windows and the sound of rain on the roof.",
        type: "enum",
        options: [
          { value: "CLEAR", label: "Clear" },
          { value: "OVERCAST", label: "Overcast" },
          { value: "RAIN", label: "Rain" },
        ],
        default: "CLEAR",
      },
      ambientVolume,
      {
        key: "waterSoundVolume",
        label: "Water sounds",
        description: "Volume of lapping water, splashes and wading sounds (0 is silent).",
        type: "number", min: 0, max: 100, step: 5, unit: "%", default: 40,
      },
      {
        key: "hallEcho",
        label: "Pool hall echo",
        description: "The echo typical of an indoor pool. Turn off for patients who find it distressing.",
        type: "boolean", default: true,
      },
      {
        key: "poolActivity",
        label: "Other swimmers (sounds)",
        description: "Sounds of other people swimming and splashing around the pool. They are heard, not shown. 0 is an empty pool.",
        type: "number", min: 0, max: 100, step: 10, unit: "%", default: 0,
      },
      gazeTargets,
      {
        key: "breathingGuide",
        label: "Breathing guide",
        description: "A calm visual and audio guide for slow breathing.",
        type: "boolean", default: false,
      },
      {
        key: "safetyReminders",
        label: "Safety reminders",
        description: "A short reminder at the start of each stage, for example \"You are safe here. You are only looking at the water.\"",
        type: "boolean", default: true,
      },
      {
        key: "haptics",
        label: "Controller vibration",
        description: "A gentle vibration when the patient's hand touches the water or they step into it.",
        type: "boolean", default: true,
      },
      {
        key: "submergedView",
        label: "Optional underwater view",
        description: "Lets the patient lower their view below the surface while they hold a button, from water at least 0.75 m deep. Together with deep water and the float (stage 11) the patient can also dive under in the deep end: only while holding the button, rising again on release, with no breath limit.",
        type: "boolean", default: false,
      },
      {
        key: "pauseExposure",
        label: "Pause the exposure",
        description: "Pauses the scene in the headset with a calm message; turn off to resume. A pause the patient started (menu button, raised hand or emergency exit) can only be ended by the patient. Ignored in the session plan.",
        type: "boolean", default: false,
      },
      {
        key: "sudsPromptSeconds",
        label: "Distress rating prompts",
        description: "How often the headset asks for a distress rating (SUDS 0-100). 0 asks only at each stage change; the patient can always rate on their own.",
        type: "number", min: 0, max: 300, step: 30, unit: "s", default: 0,
      },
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
