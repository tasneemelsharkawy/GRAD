# Test on a real headset

**Status: no scene has passed this test yet.** The results table at the end is empty on purpose. Only the person who did
the test fills it in.

The automatic tests check the server, the website and, inside the Unity editor, the scene rules. They can't tell whether
the button works in a patient's hand, whether the calm state feels calm, or whether the picture stays smooth. That needs
a real headset and a real person. So a scene may be switched on for patients only after its rows below are filled in and
signed off.

Use a **test patient account** and a colleague in the headset. Never a real patient, never real patient data.

## 1. Build and install
1. Open `VR Scenes` in Unity 6000.6.7f1. The console must show no compile errors.
2. **Window → General → Test Runner → EditMode → Run All.** Every test must pass.
3. Set the server address in `mindwell_link.json` (see `VR Scenes/README.md`).
4. **File → Build Profiles → Android → Build.** Turn on developer mode on the Quest and install the file:
   `adb install -r MindScene.apk`.
5. Write down the **build hash**, so that everybody knows which build was tested. It has two parts:
   - the code: `git rev-parse --short HEAD` (there must be no uncommitted changes),
   - the file: the first 12 characters of `Get-FileHash MindScene.apk` (Windows) or `sha256sum MindScene.apk`.

A new build needs a new test. An old result says nothing about new code.

## 2. The steps
Do them for each scene. "Page" is the therapist's session page. Keep a stopwatch at hand.

| Step | What to do | It passes when |
|---|---|---|
| **S1 OpenXR input** | In the scene, look around, press trigger and grip on both controllers, hold the menu button on the left controller. | Head and both hands follow without delay, and each button does what the scene says. |
| **S2 Calm state, online** | Start a session. Raise the level to 3 and choose high intensity, rain and dim light. Hold the menu button for **one second**. | The scene eases within one second after that: water calm and clear, no rain, bright, quieter than before, and nothing flashes. The page shows the stop, and that level is closed again. |
| **S3 Calm state, everything off** | In a running session turn off Wi-Fi on the headset **and** stop the server. Hold the menu button for one second. Do it three times. | It works all three times, exactly as fast as in S2. **If this fails, stop here: the build must not be used.** |
| **S4 Heartbeat every 10 s** | Read the server log for one minute: `POST /api/vr/heartbeat` for this session. | 5 to 7 lines, about 10 seconds apart. |
| **S5 Commands every 2 s** | Read the log for 20 seconds: `GET /api/vr/commands`. Then send an easing change from the page. | 9 to 11 lines. The change is visible in the headset within 3 seconds, and the page shows "Applied". **Send 20 easing changes and write down how many showed "not confirmed" first:** more than one means the 12 seconds or the Wi-Fi need a look. |
| **S6 Ratings after reconnecting** | Turn Wi-Fi off, give two ratings, close the app by force, start it again, turn Wi-Fi on and pair with the same session. | Both ratings appear on the page **once**, with the time at which they were given. |
| **S7 No late increase** | Turn Wi-Fi off and raise the level on the page at the same moment. Turn Wi-Fi on after one minute. | The level has not gone up by itself. |
| **S8 Emergency stop** | Press **Emergency stop** on the page while the headset is online. | The page shows the end at once, and the headset is in its calm state within 3 seconds. |
| **S9 Emergency stop, silent headset** | Turn Wi-Fi off, wait 40 seconds, press **Emergency stop**, turn Wi-Fi on. | The page ends the session at once and says that the headset isn't answering. The headset goes to its calm state as soon as it is online. |
| **S10 Blocked headset** | Press **Headset lost or stolen** and give a reason. | The headset goes to its calm state and leaves the session. Nothing it sends afterwards shows up. |
| **S11 Therapist gone** | Close the therapist's page and wait 40 seconds. | The headset tells the wearer that the therapist isn't connected. An increase that was still waiting is not carried out. |
| **S12 Comfort** | 10 minutes in the scene, at its highest level for at least two. | The picture stays smooth, and the wearer reports no more than mild discomfort. |

Afterwards read the session report. Times, levels, ratings and stops must match what really happened.

## 3. Results
One row per scene **and** build. Write "pass" or "fail" in every step; a step that wasn't done is a fail. Never change an old
row: add a new one. The sign-off is by a second person, who is responsible for clinical safety.

| Scene | Date | Build hash (code / file) | Headset model | Tester | S1 | S2 | S3 | S4 | S5 | S6 | S7 | S8 | S9 | S10 | S11 | S12 | Signed off by, date |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `aquaphobia-poolside` | | | | | | | | | | | | | | | | | |
| `aquaphobia-sea` | | | | | | | | | | | | | | | | | |
| `thalassophobia-deep-sea` | | | | | | | | | | | | | | | | | |
| `squalophobia-sharks` | | | | | | | | | | | | | | | | | |

## 4. After the sign-off
An administrator opens **Administration → Features**, switches the scene on and gives the row as the reason, for example
"HEADSET_TEST.md, 2027-01-12, build 1a2b3c4". The switch and its reason are in the audit log.

In production every scene starts switched **off**, so a forgotten test can't reach a patient. On a developer's computer
the scenes are on, because this test couldn't be done otherwise. `headsetAvailable` in `Backend/src/scenes/catalog.ts`
says something else: that the Unity project contains the scene at all. Both must be true.
