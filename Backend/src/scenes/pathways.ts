/*
 * Which scene treats which fear, and in what order. Clinical content: these are starting values that a clinician must
 * review before real use. Change them here; the suggestion rules (services/sceneSuggestions.ts) only read them.
 */
export const FEARS = ["pools", "openSea", "deepWater", "sharks", "heights"] as const;
export type Fear = (typeof FEARS)[number];
export const TRIGGERS = ["WAVES", "CANT_SEE_BOTTOM", "FAR_FROM_SHORE", "CROWDS"] as const;
export type Trigger = (typeof TRIGGERS)[number];
export const MOTION_SICKNESS = ["NONE", "MILD", "STRONG"] as const;
export type MotionSickness = (typeof MOTION_SICKNESS)[number];

/** `motion`: how much the scene moves around the patient. High-motion scenes aren't suggested with strong motion sickness. */
export const SCENE_FIT: Record<string, { fear: Fear; triggers: Trigger[]; motion: "LOW" | "MEDIUM" | "HIGH" }> = {
  "aquaphobia-poolside": { fear: "pools", triggers: ["CROWDS"], motion: "LOW" },
  "aquaphobia-sea": { fear: "openSea", triggers: ["WAVES", "CROWDS"], motion: "MEDIUM" },
  "thalassophobia-deep-sea": { fear: "deepWater", triggers: ["WAVES", "CANT_SEE_BOTTOM", "FAR_FROM_SHORE"], motion: "HIGH" },
  "squalophobia-sharks": { fear: "sharks", triggers: [], motion: "LOW" },
  "acrophobia-heights": { fear: "heights", triggers: ["CROWDS"], motion: "LOW" },
};

/** From easier to harder. `readyLevel`: the level to complete before the next scene of the path is suggested. */
export const PATHWAYS: { slug: string; readyLevel: number }[][] = [
  [{ slug: "aquaphobia-poolside", readyLevel: 8 }, { slug: "aquaphobia-sea", readyLevel: 8 }, { slug: "thalassophobia-deep-sea", readyLevel: 11 }],
  [{ slug: "squalophobia-sharks", readyLevel: 10 }],
  [{ slug: "acrophobia-heights", readyLevel: 8 }],
];

/** A fear counts from this strength (0-100); from STRONG_FEAR an easier scene of the same path is offered first. */
export const RELEVANT_FEAR = 30;
export const STRONG_FEAR = 80;
