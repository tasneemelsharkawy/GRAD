# Approval of the clinical rules

**Status: not approved.** No clinician has signed these values yet. They are starting values chosen by the developers.
Before a patient uses MindScene, a licensed clinician must check every row and fill in the empty columns.

## Why this page exists
The stage gate decides when a patient may go to the next level of a scene without a written reason. That is a clinical
decision, put into code. Somebody with the training for it has to own it, and later it must be possible to say which rules
were in force on a given day.

## Rules version `2027-01-02.1`
The version is `RULES_VERSION` in `Backend/src/services/gate.ts`. It is stored in every audit entry and in every report
draft. Therapists can change the values for one patient; that change is logged with its reason.

| Parameter | What it means | Value | Why this value | Approved by | Date |
|---|---|---|---|---|---|
| `maxEndSuds` | Highest distress (0–100) at the end of a level for it to count as passed | 30 | Distress should have come down before the next step. 30 is a common rule of thumb; it has not been tested for VR exposure to water. | | |
| `maxPeakSuds` | Highest distress at any moment in the level | 80 | Above this the patient was close to their limit, even if it ended well. Chosen by the developers. | | |
| `minStageSeconds` | Shortest active time in the level | 180 | Three minutes, so that a quick rush through doesn't count. Chosen by the developers. | | |
| `minSuccessfulVisits` | How many passed visits a level needs | 1 | The lowest value that still asks for one success. A clinician may prefer 2. | | |
| `maxStopRequests` | How many stop requests a passed visit may have | 0 | Somebody who asked to stop should not be moved up automatically. | | |
| `maxLevelJump` | Levels per step | 1 | Exposure goes up gradually. | | |

`levelCeiling` (none by default) is a limit that the therapist can set for one patient.

Eirene's suggestions during a session (`services/eirene.ts`) use the values above and three of their own. They need approval too:

| Value | What it means | Now | Approved by | Date |
|---|---|---|---|---|
| `HIGH_SUDS` | From this distress on she suggests something easier | 70 | | |
| `FRESH_RATING_SECONDS` | A rating older than this doesn't count; she asks for a new one | 120 | | |
| `CALM_AFTER_STOP_SECONDS` | For this long after a stop request she suggests nothing harder | 300 | | |

## How to approve
1. Read the values, and `services/gate.ts` if you like: it is short.
2. Fill in name, licence and date in every row, or write what should be different.
3. When a value changes: change it in `gate.ts`, raise `RULES_VERSION` (date, dot, number), move the old table to
   "Earlier versions" and start a new one with empty approvals. An approval counts only for the version it was given for.

`npm run check:docs` in `Backend` fails when the version or a value here differs from the code. It can't check whether the
approval is real. That is why nobody may fill in these columns for somebody else.

## Earlier versions
- `2026-12-25.1`: the same values, without Eirene. Never approved. Before it the rules had no version; the values were the same.
