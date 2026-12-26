# Testing

MindWell controls what a frightened person sees. A mistake here is not just annoying, so the tests ask above all: does it
stay safe when something goes wrong, and can somebody see or do what they shouldn't?

## Everything at once
```powershell
cd Backend
$env:TEST_DATABASE_URL = "postgresql://user:pass@localhost:5432/mindwell_test"
npm run test:all
```
For `backup.test.ts` the user must be allowed to create databases, and `pg_dump` must be found (`PG_BIN`). **Without `pg_dump` the backup
tests are skipped, not failed**; set `REQUIRE_BACKUP_TEST=1` in CI so that this can't go unnoticed.

The database must be empty and have "test" in its name, because the tests **delete everything in it**. You also need Node.js
22 or newer and Chrome or Edge (`CHROME_PATH` if it is in an unusual place). The command runs all steps even if one fails,
and lists the failures at the end. CI should call exactly this command.

| Step | Finds |
|---|---|
| Types (API and website) | Code that doesn't fit together |
| `check:api` | A route that is missing in `src/api/endpoints.ts`, or an outdated [API.md](API.md) |
| `check:docs` | Versions or clinical rules that differ from their documents |
| `check:i18n` | A text without Arabic |
| `npm test` | Unit, API and contract tests, with coverage |
| `test:e2e` | The website in a real browser |

## What every route needs
| Test | Expected |
|---|---|
| **It works** | The right answer, and the right rows in the database (also the audit entry, if it is clinical) |
| **Wrong input** | `400`, and nothing changed. Unknown fields count as wrong. |
| **Not signed in, wrong role** | `401`, `403` |
| **Somebody else's patient** | `404`, not `403`: the answer must not reveal that the patient exists. Also after the patient took access back. |

A new route needs its entry in `src/api/endpoints.ts`. From then on every test compares the real answers with that entry
(`tests/spec-check.ts`): a field that isn't listed, or an unknown error code, fails the test. So the API page can't lie, and
nobody can add a private field to an answer by accident.

## The test files (`Backend/tests`)
| File | What it covers |
|---|---|
| `architecture.test.ts` | Whether code is where [ARCHITECTURE.md](ARCHITECTURE.md) says, above all around the AI |
| `exposure.test.ts` | The rules for levels, recommendations and reports, without a database |
| `contract.test.ts` | What Unity and the server must agree on: scenes, settings, event names |
| `api.test.ts` | Accounts, access, sessions, the headset's connection |
| `clinical.test.ts` | Rules with real data, reports, homework, audit, retention |
| `suggestions.test.ts` | Scene suggestions |
| `safety.test.ts` | Emergency stop, blocked headset, withdrawn consent, absent therapist, old commands, wrong clocks |
| `regressions.test.ts` | One test for each bug found in review: lost stop requests, access after it was withdrawn, sign-in limits, cancelling during the start, double booking |
| `review.test.ts` | Safety review, help after a high rating, replay, feature switches |
| `assistant.test.ts` | The AI assistant with a stand-in for the model: what it may see, what the server lets through, failures. It does not measure how good a model is |
| `security.test.ts` | Headers, two-step sign-in, logs without personal data |
| `email.test.ts` | Emails through a small mail server of its own, sending the link again, resetting a lost two-step sign-in |
| `limits.test.ts` | Too many requests are refused, and never stand in the way of the emergency stop |
| `backup.test.ts` | Makes a backup, restores it and compares it; wrong key, damaged file |
| `e2e.test.ts` | The live session and the most important pages, in a browser |

## The live session from end to end
`e2e.test.ts` starts the real API and the built website, opens three browsers (therapist, patient, administrator) and plays the
headset itself. It signs in, agrees to access, ticks the checklist, starts, sends a rating and waits until it shows up without a
reload, presses **Emergency stop** and checks that the kill switch was called, that the session ended and that the headset
got the order to calm down. It clicks with a real mouse position, so a button hidden behind something else fails.

## VR contract tests (Unity)
`VR Scenes/Assets/Editor/MindWellTests`, started with **Window → General → Test Runner → EditMode**. For every scene that
implements `ITherapyEnvironment` they check that the calm state can always be reached and twice in a row does no harm, that
every setting of the catalogue is checked, applied and reported, and that the event names are those the server knows.
`npm run contract:write` writes the list they compare with, after a change of the catalogue.

They need the Unity editor, so `test:all` can't run them. **Until now nobody has run them:** they were written without a Unity
editor at hand. Neither do they replace the test on a real headset ([HEADSET_TEST.md](HEADSET_TEST.md)).

## Coverage
**Target: at least 90% of the lines in `Backend/src`.** `npm test` fails below that. The number shows what was never run, not
whether the tests are good. For `gate.ts`, `commands.ts` and `endSession.ts` a number is not enough:
every rule there should have a test that breaks when somebody removes the rule. The website has no coverage number; its most important paths
are in the browser test.
