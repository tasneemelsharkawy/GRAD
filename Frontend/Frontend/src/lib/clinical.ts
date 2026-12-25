import type { ApiText } from "./i18n";
import type { FeedbackPace, Observation, ParameterDefinition, SceneConfig } from "./api";

/* Types and labels shared by the progress, approval, report and practice screens. Labels are translated where they are shown. */

export type GateRule = { maxEndSuds: number; maxPeakSuds: number; minStageSeconds: number; minSuccessfulVisits: number; maxStopRequests: number; maxLevelJump: number; levelCeiling: number | null };
export type Gate = { allowed: boolean; targetLevel: number; maxAllowedLevel: number; highestPassed: number; criteria: (ApiText & { met: boolean })[]; rule: GateRule };
export type Change = { parameter: string; value: number | boolean; previous: number | boolean; category: "LEVEL" | "DEPTH" | "DISTANCE" | "VISIBILITY" | "WAVES" | "REASSURANCE"; raisesExposure: boolean; reason: ApiText };
export type Factor = ApiText & { effect: "ease" | "hold" | "advance" };
export type Recommendation = {
  id: string; status: "PENDING" | "APPROVED" | "MODIFIED" | "REJECTED"; direction: "EASE" | "HOLD" | "ADVANCE"; currentLevel: number; proposedLevel: number; approvedLevel: number | null;
  changes: Change[]; factors: Factor[]; finalChanges: SceneConfig | null; decisionNote: string | null; overrideReason: string | null;
  decidedAt: string | null; createdAt: string; appliedSessionId: string | null; patient: { id: string; name: string };
  scene: { id: string; slug: string; name: string; parameters: ParameterDefinition[] }; sourceSession: { id: string; endedAt: string } | null; baseConfig: SceneConfig;
};
export type Homework = {
  id: string; patientId: string; category: "REAL_WORLD" | "BREATHING" | "GROUNDING"; title: string; instructions: string; dueAt: string | null; status: "ASSIGNED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
  overdue: boolean; expectation: string | null; preSuds: number | null; startedAt: string | null; actualOutcome: string | null; postSuds: number | null; completedAt: string | null; createdAt: string; therapistName?: string;
};
export const REPORT_SECTIONS = [
  { key: "overview", label: "Overview" }, { key: "stages", label: "Exposure stages" }, { key: "distress", label: "Distress (SUDS)" },
  { key: "responses", label: "Patient responses" }, { key: "stopRequests", label: "Stop requests" },
] as const;
export type ReportSections = Record<(typeof REPORT_SECTIONS)[number]["key"], string>;
export type Report = { id: string; status: "DRAFT" | "APPROVED"; language: "en" | "ar"; sections: ReportSections; createdAt: string; editedAt: string | null; approvedAt: string | null };
export type ExposurePreferences = { pace: "GENTLE" | "STANDARD"; calmWater: boolean; reassurance: string[] };

export const DIRECTION_LABEL: Record<Recommendation["direction"], string> = { EASE: "Ease the exposure", HOLD: "Stay at this level", ADVANCE: "Move up one level" };
export const RECOMMENDATION_STATUS: Record<Recommendation["status"], string> = { PENDING: "Waiting for your decision", APPROVED: "Approved", MODIFIED: "Changed and approved", REJECTED: "Rejected" };
export const CATEGORY_LABEL: Record<Change["category"], string> = { LEVEL: "Exposure level", DEPTH: "Depth perception", DISTANCE: "Distance", VISIBILITY: "Water visibility", WAVES: "Wave intensity", REASSURANCE: "Reassurance" };
export const HOMEWORK_CATEGORY: Record<Homework["category"], string> = { REAL_WORLD: "Real-life practice", BREATHING: "Breathing", GROUNDING: "Grounding" };
export const HOMEWORK_STATUS: Record<Homework["status"], string> = { ASSIGNED: "To do", IN_PROGRESS: "In progress", COMPLETED: "Completed", CANCELLED: "Cancelled" };
export const OBSERVATIONS: { value: Observation; label: string }[] = [{ value: "CALM", label: "Calm" }, { value: "COPING", label: "Coping" }, { value: "AVOIDANT", label: "Avoiding" }, { value: "OVERWHELMED", label: "Overwhelmed" }];
export const FEEDBACK_PACE: { value: FeedbackPace; label: string }[] = [{ value: "SLOWER", label: "I'd like to go slower" }, { value: "SAME", label: "The pace was right" }, { value: "FASTER", label: "I feel ready for more" }];
export const REASSURANCE: { key: string; label: string }[] = [{ key: "safetyRail", label: "A safety rail" }, { key: "breathingGuide", label: "A breathing guide" }, { key: "safetyReminders", label: "Safety reminders" }, { key: "gazeTargets", label: "Points to focus on" }];

/* ---------- fear profile and scene suggestions ---------- */
export type Fear = "pools" | "openSea" | "deepWater" | "sharks" | "heights";
export type FearProfile = { fears: Record<Fear, number>; triggers: string[]; motionSickness: "NONE" | "MILD" | "STRONG"; goal: Fear | null; goalNote: string | null; updatedAt: string };
type SceneRef = { id: string; slug: string; name: string };
export type SceneSuggestion = { scene: SceneRef; startLevel: number; isNew: boolean; reasons: (ApiText & { effect: "for" | "caution" })[] };
export type SceneSuggestions = { engine: string; profile: FearProfile | null; basis: "PROFILE" | "HISTORY" | "BOTH" | "NONE"; suggestions: SceneSuggestion[]; heldBack: { scene: SceneRef; reason: ApiText }[] };
export const FEARS: { key: Fear; label: string }[] = [{ key: "pools", label: "Swimming pools" }, { key: "openSea", label: "The beach and open sea" }, { key: "deepWater", label: "Deep water" }, { key: "sharks", label: "Sharks" }, { key: "heights", label: "High places" }];
export const FEAR_GOAL: Record<Fear, string> = { pools: "Be comfortable at a pool", openSea: "Be comfortable at the beach", deepWater: "Be comfortable in deep water", sharks: "Cope with the fear of sharks", heights: "Be comfortable in high places" };
export const TRIGGERS: { key: string; label: string }[] = [{ key: "WAVES", label: "Waves" }, { key: "CANT_SEE_BOTTOM", label: "Not seeing the bottom" }, { key: "FAR_FROM_SHORE", label: "Being far from the shore" }, { key: "CROWDS", label: "Crowds" }];
export const MOTION_SICKNESS: { key: FearProfile["motionSickness"]; label: string }[] = [{ key: "NONE", label: "No motion sickness" }, { key: "MILD", label: "Sometimes" }, { key: "STRONG", label: "Strong and easily triggered" }];
