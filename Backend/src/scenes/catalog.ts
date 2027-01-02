/*
 * Therapeutic scene catalog: the single source of truth for the scenes MindScene offers.
 *
 * Rows in the Scene table are synced from this file when the server starts (see syncSceneCatalog),
 * so adding a scene later means adding an entry here (and the matching Unity scene).
 *
 * IMPORTANT: every parameter below must match what the Unity build actually supports.
 * The Unity application reads `slug` and the parameter `key`s; when the Unity scene changes,
 * update this file in the same release.
 */

import { POOL_OBJECTS } from "./objects.js";

/** `object`: an action on a thing in the scene (objects.ts). `harder`: the values of it that count as harder for the patient. */
export type ParameterDefinition = { object?: true; harder?: (boolean | string)[] } & (
  | { key: string; label: string; description: string; type: "number"; min: number; max: number; step: number; unit?: string; default: number }
  | { key: string; label: string; description: string; type: "boolean"; default: boolean }
  | { key: string; label: string; description: string; type: "enum"; options: { value: string; label: string }[]; default: string }
);

export type SceneDefinition = {
  slug: string;
  name: string;
  category: string;
  summary: string;
  description: string;
  therapeuticPurpose: string;
  sortOrder: number;
  /** false: the Unity application has no such scene yet, so no session can use it. */
  headsetAvailable?: boolean;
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
      ...POOL_OBJECTS,
    ],
  },
  {
    slug: "aquaphobia-sea",
    name: "Aquaphobia · Beach and open sea",
    category: "Water",
    summary: "A calm sandy beach where exposure to the sea is graded step by step, from watching on the boardwalk to wading and deep water with a float.",
    description:
      "The second aquaphobia scene, outdoors: a sandy bay between two rocky headlands, with small waves running up the sand. The therapist chooses a stage of the same exposure hierarchy as the pool (watching from the boardwalk, walking onto the beach, standing at the waterline, sitting while the waves run over the feet, touching the water, ankle, knee and waist depth, chest depth by the buoy line, deep water holding a float) and sets the wave height, weather and sounds. Choose this scene or the indoor pool for a session. Raising a stage never moves the patient: the VR app invites them and they choose whether to go.",
    therapeuticPurpose:
      "Graded, therapist-led exposure for fear of water (aquaphobia) in open water: waves, a seabed that slopes away and no edge to hold on to, for patients who fear the sea more than a pool, or as a next step after the pool. Evidence-informed, not evidence-based: VR exposure is well supported for specific phobias, but water-specific parameters are untested.",
    sortOrder: 2,
    parameters: [
      {
        ...intensity,
        description: "Preset for how lively the sea and the beach are (wave height, clarity and other swimmers). Individual settings below override it.",
      },
      {
        key: "exposureStage",
        label: "Exposure stage",
        description:
          "1 watch from the boardwalk (about 6 m) · 2 walk onto the beach, to 2 m · 3 stand at the waterline · 4 sit at the waterline, waves running over the feet · 5 touch the water · 6 ankle-deep (0.25 m) · 7 knee-deep (0.55 m) · 8 toward waist depth (0.9 m) · 9 chest depth (1.25 m) by the buoy line, looking out to sea · 10 deep water holding a float (past the buoys, head always above water) · 11 therapist-approved challenge (deep water plus diving: the patient goes under only while holding a button, rises on release, back up automatically after 20 s). Stages are a menu, not a fixed sequence; in the session plan the stage decides the closest approach, deepest water, float and underwater view.",
        type: "number", min: 1, max: 11, step: 1, default: 1,
      },
      {
        key: "distanceFromWater",
        label: "Closest approach to the water",
        description: "The patient cannot walk closer to where the waves end than this. 0 lets them reach the waterline.",
        type: "number", min: 0, max: 10, step: 0.5, unit: "m", default: 4.5,
      },
      {
        key: "waterDepth",
        label: "Deepest water the patient can stand in",
        description: "0 keeps the patient on the sand. The seabed slopes gently: 0.25 m about 4 m out, 0.55 m at 9 m, 0.9 m at 13 m and 1.25 m at the buoy line (18 m), where it drops away.",
        type: "number", min: 0, max: 1.3, step: 0.05, unit: "m", default: 0,
      },
      {
        key: "deepWaterFloat",
        label: "Deep water with a float",
        description: "Lets the patient float out past the buoys, where they cannot stand, while holding a float. The head always stays above the water and they cannot sink or dive.",
        type: "boolean", default: false,
      },
      {
        key: "waveHeight",
        label: "Wave height",
        description: "0 is an almost flat sea (a gentle swell remains); higher values bring a bigger swell and waves that run further up the sand. They never reach the dry sand.",
        type: "number", min: 0, max: 100, step: 5, unit: "%", default: 25,
      },
      {
        key: "waterClarity",
        label: "Water clarity",
        description: "100 is clear (the sand under the water is easy to see); lower values make the sea murkier.",
        type: "number", min: 0, max: 100, step: 5, unit: "%", default: 85,
      },
      {
        key: "lighting",
        label: "Daylight",
        description: "How bright the day is: bright midday, normal, or a dim, late-afternoon light.",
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
        label: "Weather",
        description: "Sunshine, an overcast sky, or rain (with its sound).",
        type: "enum",
        options: [
          { value: "CLEAR", label: "Clear" },
          { value: "OVERCAST", label: "Overcast" },
          { value: "RAIN", label: "Rain" },
        ],
        default: "CLEAR",
      },
      {
        ...ambientVolume,
        description: "Volume of the surf, the breeze and the beach (0 is silent).",
      },
      {
        key: "waterSoundVolume",
        label: "Water sounds",
        description: "Volume of wading, splashes and water close to the patient (0 is silent).",
        type: "number", min: 0, max: 100, step: 5, unit: "%", default: 40,
      },
      {
        key: "beachActivity",
        label: "Other swimmers (sounds)",
        description: "Sounds of other people swimming and splashing in the sea. They are heard, not shown, and always at least 5 m away. 0 is an empty beach.",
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
        description: "A short reminder at the start of each stage, for example \"You are safe here. You are only watching the sea.\"",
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
        description: "Lets the patient lower their view below the surface while they hold a button, from water at least 0.75 m deep. Together with deep water and the float (stage 11) the patient can also dive under: only while holding the button, rising again on release, with no breath limit.",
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
    slug: "thalassophobia-deep-sea",
    name: "Thalassophobia · Deep open sea",
    category: "Water",
    summary: "A floating platform far out at sea where exposure to deep, open water is graded step by step, from watching from the middle of the deck to floating over the depth.",
    description:
      "The patient stands on a wooden swim platform anchored in the open sea, with no land in sight. Railings close three sides; the fourth side opens onto swim steps that lead down to a landing over deep water. The therapist chooses a stage (watching from the middle of the deck, walking toward the edge, standing at the edge and looking down, sitting with the feet in the water, touching the water, the steps at ankle, knee and waist depth, the landing over the deep water, floating out holding a float, and looking down or diving into the depth) and sets how deep the sea is, how clear the water is, the swell and the weather. Raising a stage never moves the patient: the VR app invites them and they choose whether to go.",
    therapeuticPurpose:
      "Graded, therapist-led exposure for fear of deep or open water (thalassophobia): the vastness of the sea, the depth below and not seeing the bottom. Evidence-informed, not evidence-based: VR exposure is well supported for specific phobias, but deep-water parameters (depths, visibility, progression criteria) are untested.",
    sortOrder: 3,
    parameters: [
      {
        ...intensity,
        description: "Preset for how deep and lively the sea is (sea depth 8, 16 or 40 m, swell and clarity). Individual settings below override it.",
      },
      {
        key: "exposureStage",
        label: "Exposure stage",
        description:
          "1 watch the open sea from the middle of the platform (about 6 m from the edge) · 2 walk toward the edge, to 2 m · 3 stand at the edge and look down · 4 sit at the edge, feet in the water · 5 touch the water · 6 first swim step (0.25 m) · 7 knee-deep on the steps (0.55 m) · 8 waist-deep on the steps (0.9 m) · 9 stand on the landing over deep water (1.2 m) · 10 float out over the deep water holding a float (head always above water) · 11 therapist-approved challenge (looking down into the depth and diving: only while holding a button, rising on release, back up automatically after 20 s). Stages are a menu, not a fixed sequence; in the session plan the stage decides the closest approach, deepest water, float and underwater view.",
        type: "number", min: 1, max: 11, step: 1, default: 1,
      },
      {
        key: "distanceFromEdge",
        label: "Closest approach to the edge",
        description: "The patient cannot walk closer to the platform's open edge than this. 0 lets them reach the edge. The other sides always have railings.",
        type: "number", min: 0, max: 10, step: 0.5, unit: "m", default: 4.5,
      },
      {
        key: "waterDepth",
        label: "Deepest water the patient can stand in",
        description: "0 keeps the patient on the deck (the swim steps stay closed). The steps are about 0.25, 0.55 and 0.9 m deep and the landing at their foot 1.2 m; past it there is no floor.",
        type: "number", min: 0, max: 1.3, step: 0.05, unit: "m", default: 0,
      },
      {
        key: "deepWaterFloat",
        label: "Deep water with a float",
        description: "Lets the patient float out from the landing over the deep sea while holding a float. The head always stays above the water and they cannot sink or dive.",
        type: "boolean", default: false,
      },
      {
        key: "seaDepth",
        label: "Sea depth",
        description: "How far below the surface the seabed is. Shallow seas show the sand and rocks below; deeper seas fade into darkness. Changes ease in slowly.",
        type: "number", min: 6, max: 60, step: 2, unit: "m", default: 12,
      },
      {
        key: "waveHeight",
        label: "Swell",
        description: "0 is an almost flat sea (a gentle swell remains); higher values make the sea and the boats rise and fall more. The platform itself stays still.",
        type: "number", min: 0, max: 100, step: 5, unit: "%", default: 25,
      },
      {
        key: "waterClarity",
        label: "Water clarity",
        description: "100 is clear (the seabed can be seen when the sea is not too deep); lower values make the water murkier and the depth darker.",
        type: "number", min: 0, max: 100, step: 5, unit: "%", default: 75,
      },
      {
        key: "lighting",
        label: "Daylight",
        description: "How bright the day is: bright midday, normal, or a dim, late-afternoon light.",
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
        label: "Weather",
        description: "Sunshine, an overcast sky, or rain (with its sound).",
        type: "enum",
        options: [
          { value: "CLEAR", label: "Clear" },
          { value: "OVERCAST", label: "Overcast" },
          { value: "RAIN", label: "Rain" },
        ],
        default: "CLEAR",
      },
      {
        ...ambientVolume,
        description: "Volume of the sea and the wind (0 is silent).",
      },
      {
        key: "waterSoundVolume",
        label: "Water sounds",
        description: "Volume of water lapping at the platform, splashes and wading sounds (0 is silent).",
        type: "number", min: 0, max: 100, step: 5, unit: "%", default: 40,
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
        description: "A short reminder at the start of each stage, for example \"You are standing on a solid platform, well away from the edge.\"",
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
        description: "Lets the patient lower their view below the surface while they hold a button, from water at least 0.75 m deep. Together with deep water and the float (stage 11) the patient can also dive under: only while holding the button, rising again on release, with no breath limit.",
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
    slug: "squalophobia-sharks",
    name: "Squalophobia · Sharks",
    category: "Animals",
    summary: "From pictures of sharks to sharks behind aquarium glass, a glass tunnel through the tank, and a shark's fin far out at sea while wading. There is never any contact.",
    description:
      "A scene of its own, separate from the beach scene. It starts in an aquarium: a corridor of shark pictures, then a hall in front of a large tank where small, then larger, sharks swim behind thick glass, then a glass tunnel through the tank with sharks passing beside and over it. The last stages move to a calm beach, where a shark's fin passes far out at sea while the patient stands at the waterline or wades. The therapist chooses the stage and can fine-tune how many sharks there are, how big they are and the closest any shark comes. Sharks never touch, chase or approach the patient beyond that distance; a shark that would come closer turns away, and is hidden if it ever could not. Raising a stage never moves the patient: the VR app invites them and they choose whether to go.",
    therapeuticPurpose:
      "Graded, therapist-led exposure for fear of sharks (squalophobia), from symbolic exposure (pictures) to safe, distant, then close sightings, and finally the open sea. Evidence-informed, not evidence-based: VR exposure is well supported for animal phobias, but the shark-specific parameters (sizes, distances, progression) are untested.",
    sortOrder: 4,
    parameters: [
      {
        ...intensity,
        description: "Preset for how lively the scene is (waves, clarity). The stage and the shark settings below decide the sharks.",
      },
      {
        key: "exposureStage",
        label: "Exposure stage",
        description:
          "1 look at pictures of sharks (no live sharks) · 2 two small sharks (about 1.3 m) far away in the tank, never closer than 8 m · 3 small sharks closer to the glass, 3 m · 4 larger sharks (about 2.2 m) behind the glass, 5 m · 5 larger sharks close to the glass, 2 m · 6 walk through the glass tunnel, 1.8 m · 7 big sharks (about 3.4 m) over the tunnel, 1.2 m · 8 on a calm beach, a fin far out at sea (80 m) · 9 knee-deep in the sea, the fin at least 50 m away · 10 toward waist depth while a shark passes at least 25 m away. Stages are a menu, not a fixed sequence; in the session plan the stage decides the number, size and distance of the sharks, and during the session you can fine-tune them after choosing the stage.",
        type: "number", min: 1, max: 10, step: 1, default: 1,
      },
      {
        key: "sharkCount",
        label: "Number of sharks",
        description: "How many sharks swim in the tank (or, at sea, how many fins are visible; at most 2). 0 empties the tank.",
        type: "number", min: 0, max: 8, step: 1, default: 2,
      },
      {
        key: "sharkSize",
        label: "Shark size",
        description: "Small (about 1.3 m), medium (about 2.2 m) or large (about 3.4 m). A change grows or shrinks the sharks slowly.",
        type: "enum",
        options: [
          { value: "SMALL", label: "Small" },
          { value: "MEDIUM", label: "Medium" },
          { value: "LARGE", label: "Large" },
        ],
        default: "SMALL",
      },
      {
        key: "sharkDistance",
        label: "Closest a shark comes",
        description: "No shark ever comes closer to the patient than this (in the aquarium they are always behind the glass as well). Sharks that would come closer turn away.",
        type: "number", min: 1, max: 100, step: 0.5, unit: "m", default: 8,
      },
      {
        key: "waveHeight",
        label: "Wave height (sea stages)",
        description: "0 is an almost flat sea; higher values bring a bigger swell and waves that run further up the sand.",
        type: "number", min: 0, max: 100, step: 5, unit: "%", default: 25,
      },
      {
        key: "waterClarity",
        label: "Water clarity (sea stages)",
        description: "100 is clear; lower values make the sea murkier.",
        type: "number", min: 0, max: 100, step: 5, unit: "%", default: 80,
      },
      {
        key: "lighting",
        label: "Lighting",
        description: "Brightness of the aquarium and of the day at the beach.",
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
        label: "Weather (sea stages)",
        description: "Sunshine, an overcast sky, or rain (with its sound).",
        type: "enum",
        options: [
          { value: "CLEAR", label: "Clear" },
          { value: "OVERCAST", label: "Overcast" },
          { value: "RAIN", label: "Rain" },
        ],
        default: "CLEAR",
      },
      {
        ...ambientVolume,
        description: "Volume of the background sound of the sea and the breeze (0 is silent).",
      },
      {
        key: "waterSoundVolume",
        label: "Water sounds",
        description: "Volume of wading, splashes and water close to the patient (0 is silent).",
        type: "number", min: 0, max: 100, step: 5, unit: "%", default: 40,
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
        description: "A short reminder at the start of each stage, for example \"The sharks are behind thick glass. They cannot reach you.\"",
        type: "boolean", default: true,
      },
      {
        key: "haptics",
        label: "Controller vibration",
        description: "A gentle vibration when the patient's hand touches the water or they step into it.",
        type: "boolean", default: true,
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
    headsetAvailable: false,
    name: "Acrophobia · Heights",
    category: "Heights",
    summary: "A building view where height and distance from the edge are adjusted gradually.",
    description:
      "The patient stands on a building floor with a view down. The therapist sets the floor level, how close the patient is to the edge, whether a safety rail is shown, and how busy and loud the environment is.",
    therapeuticPurpose:
      "Gradual, therapist-guided exposure to heights for people with a fear of heights (acrophobia), increasing height only when the patient is ready.",
    sortOrder: 5,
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
