# Scene suggestions

When a therapist plans a session, MindScene suggests one to three scenes and says why. It uses fixed rules, not an AI
model, and it never plans anything: the therapist uses a suggestion, picks another scene, or marks it "Not suitable".

## A clinician must review this first

The order of the scenes and the numbers below are **starting values chosen by the developers, not validated clinical
thresholds**. All of them are in `Backend/src/scenes/pathways.ts`.

| To review | Now |
|---|---|
| Order for fear of water | Indoor pool → beach and open sea → deep open sea |
| Separate paths | Sharks; heights |
| Level to complete before the next scene | 8 (toward waist depth) |
| A fear counts from | 30/100 |
| An easier scene is offered first from | 80/100 |
| Scenes not suggested with strong motion sickness | Deep open sea |

## Inputs
- The fear profile: strength of each fear, triggers, motion sickness and the goal. Filled in by the therapist.
- Results of this therapist's completed sessions with the patient: levels, distress, stop requests, cybersickness.
- The therapist's observation, the patient's feedback on the pace, and the latest real-life homework.

Private notes and the goal in the patient's words are not used.

## Rules
1. A scene is considered when it treats a recorded fear or the goal, or is an easier step toward one. Without a profile,
   only scenes already used and their next step are considered.
2. Held back, with the reason shown: scenes not in the headset application or switched off, scenes that move a lot (strong motion
   sickness), scenes marked "Not suitable", completed scenes, and scenes whose easier step isn't completed.
3. After a difficult session (too many stop requests, distress of 70 or more at the end, strong cybersickness, "overwhelmed", or
   the patient asked to go slower) no new scene is suggested, except an easier one of the same path, and the same scene
   starts one level lower.
4. A new scene starts at level 1. A known scene starts where the patient left off, never above the level that is open.
5. The rest is ordered by goal, strength of the fear, readiness for the next step, triggers and motion sickness.

The level criteria still apply when the session starts. Every choice is stored in `SceneSuggestionDecision` with what was
suggested, so the rules can be compared with what therapists decided.
