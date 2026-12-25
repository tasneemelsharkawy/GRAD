# Safety scenarios: what is tested, and how

Seven things that must hold when a session goes wrong. For each one: the automated test that checks it, the step of the
[test on a real headset](HEADSET_TEST.md) that checks what no automated test can, and the dated results.

**Automated** means it runs with `npm run test:all` (see [TESTING.md](TESTING.md)). **Manual** means a person with a real
headset has to do it; those results are written down by the person who did the test and are never filled in in advance.

| # | Scenario | Automated test (file › test) | What the automated test proves | Manual step |
|---|---|---|---|---|
| 1 | **Wi-Fi off mid-session: the one-second menu hold still reaches the calm state** | `VR Scenes` EditMode › `RouterContractTests.PatientExit_WorksWithoutANetwork_AndTwice` | The headset's exit logic goes to the calm state with no network at all, and pressing it twice is safe. | **S3** (Wi-Fi off and server stopped, three times, same speed as online). Only a real headset shows that the button and the timing work in a hand. |
| 2 | **Emergency stop with the headset offline: the page says to help in the room** | `safety.test.ts` › *emergency stop: works although the headset is silent…*; `e2e.test.ts` › *with a silent headset the page tells the therapist to act in the room* | The session ends at once on the server, open changes expire, the headset is told to calm the scene as soon as it asks again; the page shows "The headset isn't answering" **and** "Speak to the patient now and help them take it off". | **S9** |
| 3 | **Lost or stolen headset: block the key; nothing it sends later is accepted** | `safety.test.ts` › *a lost headset: its key is dead at once…*; `e2e.test.ts` › *a lost headset is blocked…* | After blocking, every request of that headset (heartbeat, commands, session, ratings and events) is refused with "go to the calm state", **nothing is recorded**, waiting changes expire, and pairing a new headset doesn't bring the old key back. | **S10** |
| 4 | **Withdrawn consent: session ends, key dead, open changes expire** | `safety.test.ts` › *withdrawn consent ends the session, the headset's key and every open command*; `e2e.test.ts` › *the patient withdraws consent…* | The session ends with the reason "consent withdrawn", approved and proposed changes expire, the headset's ratings are refused afterwards, the therapist's page follows live. | **No step yet** in HEADSET_TEST.md. Proposed S13: the patient withdraws consent on the phone during a session; the headset must reach the calm state within 3 seconds. Needs agreement from whoever signs off the headset test. |
| 5 | **Double-press of a command button: the idempotency key holds** | `safety.test.ts` › *stale changes: … one key makes one command*; `e2e.test.ts` › *pressing Send twice quickly makes one change, not two* | Two simultaneous requests with one key make one command; reusing a key for different changes is refused. In the browser, two presses sent **two** requests and the server made **one** change. | none needed |
| 6 | **Wrong clock on the headset: the server's clock governs every timeout** | `safety.test.ts` › *wrong headset clock…* and *a headset clock that is hours behind changes no timeout…* | With the headset 7 hours ahead or 9 hours behind: "last seen" is the server's time, a live headset isn't marked silent, ratings get the right time, and a change goes stale after 45 seconds of **server** time. | **S6** (ratings after reconnecting keep the time they were given) |
| 7 | **Silent headset: warning after 30 seconds** | `safety.test.ts` › *a headset that is silent for more than 30 seconds counts as disconnected…*; `e2e.test.ts` › *a headset silent for more than 30 seconds shows a warning on the therapist's page* | Silent for 25 s: still connected, no warning. Silent for 31 s: disconnected, reported once, and the therapist's page shows "The VR application stopped responding" without a reload. | **S4** (heartbeat every 10 s on a real network) |

## Results: automated
Never change an old row: add a new one.

| Date | Code | Run | Result |
|---|---|---|---|
| 2026-12-26 | branch `feature/signup-verification-dashboards` (before commit) | `tests/safety.test.ts` alone | 13 / 13 passed |
| 2026-12-26 | same | `npm run test:e2e` (twice) | 13 / 13 passed both times; the double-press test saw two requests and one command |
| 2026-12-26 | same | `npm run test:all` | All steps passed except one: `review.test.ts` stopped once before its first test, without an error message. Run alone three times right after: 8 / 8 passed each time. This file was not changed, and it passed in the full run before. Watch for it in CI. |
| 2026-12-26 | — | Unity EditMode tests (scenario 1) | **Not run**: needs the Unity editor (`VR Scenes`, Window → General → Test Runner). |

## Results: manual (real headset)
Fill in after doing the steps of [HEADSET_TEST.md](HEADSET_TEST.md), and add the full row there too. Write "pass" or
"fail"; a step that wasn't done is a fail.

| Date | Build hash (code / file) | Headset model | Tester | 1 · S3 | 2 · S9 | 3 · S10 | 4 · (S13, proposed) | 6 · S6 | 7 · S4 | Signed off by, date |
|---|---|---|---|---|---|---|---|---|---|---|
| | | | | | | | | | | |

**Status on 2026-12-26: no manual test has been done yet.** No headset was available, so none of these rows are filled in.
