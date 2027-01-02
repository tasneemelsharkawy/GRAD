import type { ExposureSummary, LevelResult } from "./exposure.js";

/*
 * Stage gate: decides how high a patient may go without an override, from what happened in earlier sessions and the
 * criteria the therapist set for this patient. It never raises anything itself; it only says "open" or "needs a reason".
 */

/**
 * The version of the clinical rules: this file, exposure.ts, adaptive.ts and eirene.ts. Change it with every change to a rule or a
 * starting value, and add the new version to docs/CLINICAL_RULES_APPROVAL.md. It is written into every audit entry and
 * every report, so that a decision can always be traced to the rules that were in force.
 */
export const RULES_VERSION = "2027-01-02.1";

export type GateRule = { maxEndSuds: number; maxPeakSuds: number; minStageSeconds: number; minSuccessfulVisits: number; maxStopRequests: number; maxLevelJump: number; levelCeiling: number | null };
/** Starting values. They are rules of thumb, not validated for VR exposure, so therapists adjust them per patient. */
export const DEFAULT_RULE: GateRule = { maxEndSuds: 30, maxPeakSuds: 80, minStageSeconds: 180, minSuccessfulVisits: 1, maxStopRequests: 0, maxLevelJump: 1, levelCeiling: null };

/** Text the website translates: an English template and its values. */
export type Text = { text: string; params?: Record<string, string | number> };
export type GateCriterion = Text & { met: boolean };
export type Gate = { allowed: boolean; targetLevel: number; maxAllowedLevel: number; highestPassed: number; criteria: GateCriterion[]; rule: GateRule };

/** One visit = the result of one level in one session. Unrated visits never pass. */
export const visitPasses = (r: LevelResult, rule: GateRule) =>
  r.sudsLast != null && r.sudsLast <= rule.maxEndSuds && (r.sudsPeak ?? r.sudsLast) <= rule.maxPeakSuds && r.seconds >= rule.minStageSeconds && r.stopRequests <= rule.maxStopRequests;

/** @param history results of earlier sessions in the same scene, oldest first (and of the current session, last). */
export function evaluateGate(history: Pick<ExposureSummary, "levels">[], rule: GateRule, targetLevel: number): Gate {
  const visits = (level: number) => history.flatMap((h) => h.levels.filter((l) => l.level === level));
  const passed = (level: number) => {
    const all = visits(level);
    const latest = all[all.length - 1];
    // The latest visit must be a good one: earlier success does not outweigh a recent setback.
    return latest != null && visitPasses(latest, rule) && all.filter((v) => visitPasses(v, rule)).length >= rule.minSuccessfulVisits;
  };
  const levels = [...new Set(history.flatMap((h) => h.levels.map((l) => l.level)))].sort((a, b) => b - a);
  const highestPassed = levels.find(passed) ?? 0;
  const open = Math.max(1, highestPassed + rule.maxLevelJump);
  const maxAllowedLevel = Math.max(1, rule.levelCeiling != null ? Math.min(open, rule.levelCeiling) : open);

  const criteria: GateCriterion[] = [];
  if (rule.levelCeiling != null) criteria.push({ text: "At or below this patient's highest allowed level ({ceiling})", params: { ceiling: rule.levelCeiling }, met: targetLevel <= rule.levelCeiling });
  if (targetLevel > 1) {
    const required = Math.max(1, targetLevel - rule.maxLevelJump);
    const all = visits(required);
    const latest = all[all.length - 1];
    if (highestPassed > required) criteria.push({ text: "A higher level ({level}) was already completed", params: { level: highestPassed }, met: true });
    else if (!latest) criteria.push({ text: "Level {level} has been practised", params: { level: required }, met: false });
    else {
      criteria.push(
        latest.sudsLast == null
          ? { text: "Distress was rated at level {level}", params: { level: required }, met: false }
          : { text: "Distress ended at {max} or lower at level {level} (it was {value})", params: { max: rule.maxEndSuds, level: required, value: latest.sudsLast }, met: latest.sudsLast <= rule.maxEndSuds },
        { text: "At least {min} seconds at level {level} (it was {value})", params: { min: rule.minStageSeconds, level: required, value: latest.seconds }, met: latest.seconds >= rule.minStageSeconds },
        { text: "At most {max} stop requests at level {level} (there were {value})", params: { max: rule.maxStopRequests, level: required, value: latest.stopRequests }, met: latest.stopRequests <= rule.maxStopRequests },
      );
      const peak = latest.sudsPeak ?? latest.sudsLast; // as in visitPasses
      if (peak != null) criteria.push({ text: "Peak distress stayed at {max} or lower (it was {value})", params: { max: rule.maxPeakSuds, value: peak }, met: peak <= rule.maxPeakSuds });
      const good = all.filter((v) => visitPasses(v, rule)).length;
      if (rule.minSuccessfulVisits > 1) criteria.push({ text: "{min} successful sessions at level {level} (so far {value})", params: { min: rule.minSuccessfulVisits, level: required, value: good }, met: good >= rule.minSuccessfulVisits });
    }
  }
  return { allowed: targetLevel <= maxAllowedLevel, targetLevel, maxAllowedLevel, highestPassed, criteria, rule };
}

/**
 * During a session: a level the patient just asked to stop at is closed again, and so is everything above it, even when
 * the level below went well. Going back needs a reason.
 */
export function closeAfterStop(gate: Gate, current: Pick<ExposureSummary, "levels">): Gate {
  const { maxStopRequests } = gate.rule;
  const stopped = current.levels.filter((l) => l.stopRequests > maxStopRequests).sort((a, b) => a.level - b.level)[0];
  if (!stopped || stopped.level > gate.targetLevel || gate.targetLevel <= 1) return gate;
  const criterion: GateCriterion = { text: "At most {max} stop requests at level {level} (there were {value})", params: { max: maxStopRequests, level: stopped.level, value: stopped.stopRequests }, met: false };
  const listed = gate.criteria.some((c) => c.text === criterion.text && c.params?.level === stopped.level);
  return { ...gate, allowed: false, maxAllowedLevel: Math.max(1, Math.min(gate.maxAllowedLevel, stopped.level - 1)), criteria: listed ? gate.criteria : [...gate.criteria, criterion] };
}
