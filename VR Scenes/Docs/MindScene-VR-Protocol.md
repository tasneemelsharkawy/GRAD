# MindScene VR: how the headset talks to the website

The Unity app (Meta Quest or desktop) connects to the MindScene website backend (GRAD repository, `Backend/`).
The contract belongs to the backend: **GRAD `docs/VR_INTEGRATION.md`**. This page covers the Unity side only.

```
Therapist page ──HTTPS──▶ Backend ◀──HTTPS polling── Unity: GradLink ──▶ SessionCommandRouter ──▶ AquaphobiaEnvironment
 (AI proposals need the therapist's approval)            ▲ heartbeat, telemetry, command results with the applied config
```

## Connecting a headset

1. The therapist opens the session page and creates a pairing code (6 characters, single use).
2. In the headset, the main menu has **Connect to your therapist**. Enter the code with the controller ray
   (on a desktop you can also type it) and press **Connect**.
3. The app gets a session-scoped token, the planned minutes and the scene configuration. If the exposure has not
   started yet, the plan is applied (see "Session plan" below). In every case the app reports the configuration
   it actually runs with.

**Server address.** `Application.persistentDataPath/mindwell_link.json` holds `{"baseUrl": "https://api.example.org"}`.
On Quest this is `/sdcard/Android/data/<package>/files/`. Without the file, the `GradLink` inspector value is used
(default `http://localhost:3000`). Plain `http://` is accepted only for localhost and private network addresses
(10.x, 172.16-31.x, 192.168.x, *.local). For LAN testing on Quest, also allow HTTP downloads in Player Settings, or use
HTTPS.

The exercise works fully without connecting. The emergency exit and every patient control are local.

## What the app does (GradLink)

| Call | When |
|---|---|
| `POST /api/vr/connect` | the patient presses Connect |
| `POST /api/vr/heartbeat` | every `heartbeatIntervalSeconds`, and right away when the state changes: `LOADING`, `READY` (menu or briefing), `RUNNING`, `PAUSED`, `STOPPED` |
| `GET /api/vr/commands` | every 2 s while the session is `IN_PROGRESS`, and right away when the heartbeat reports `pendingCommands` |
| `POST /api/vr/commands/:id/result` | after each command: `APPLIED` or `FAILED`, the message, and `appliedConfig` (the whole configuration) |
| `POST /api/vr/telemetry` | every 2 s, up to 50 events per call. Events wait in `persistentDataPath/mindwell_outbox` until the server has them, also after a crash or a restart, for at most five hours |
| `POST /api/vr/disconnect` | Disconnect button, or quitting the app |

## Commands: setting changes only

A command is a list of `{parameter, value}` pairs keyed like the scene catalog (`Backend/src/scenes/catalog.ts`).
`SessionCommandRouter` and `AquaphobiaEnvironment` check them again, whatever the backend has already checked:

- **All or nothing.** Every value is validated (known key, type, range), then the settings are checked together
  (e.g. water entry needs the closest approach at 0 m; the float needs the deepest water at 1.2 m or more).
  One invalid change fails the whole command.
- **Raising the exposure** (higher stage, closer, deeper, murkier, livelier, louder, dimmer, more swimmers, fewer
  reminders, ...) is refused while the patient has paused or used the exit, while the session is paused or
  finished, and when the command may have waited offline: older than 45 s (`ageSeconds`), or in the first fetch
  after a lost connection. Queued increases are never replayed. A command that arrives twice is carried out once.
- **Lowering, pausing and stopping** are always applied.
- **`pauseExposure`** pauses (therapist pause) or resumes. A pause the patient started can only be ended by the
  patient.
- **Raising never moves the patient.** The new step opens and the patient is invited (E / trigger within 20 s) or
  stays where they are. Lowering moves the patient, after a notice and behind a fade, only if their position breaks
  the new limits.

### Session plan

The plan received when pairing is applied before the exposure starts. The stage decides the four settings it implies
(closest approach, deepest water, float, underwater view). A planned value counts only if the therapist changed it
from the catalog default and it is more cautious than the stage's value. The app reports the result back
(`parameter.applied`, reason `plan`), so the website shows what the scene really runs with.

## Telemetry the app sends

`scene.loaded`, `scene.started`, `scene.paused` / `scene.resumed` (with `by`), `scene.stopped`,
`patient.stop_requested` (menu hold or raised hand), `parameter.applied` (whole configuration + reason),
`suds.reported` (0-100: before the exposure, after each stage change, at the therapist's interval, on request, and
the post-session form), `stage.changed`, `stage.summary` (time in stage, first / peak / last SUDS, gaze time),
`cybersickness.reported`, `patient.interaction` (touched the water, float, floating in deep water, gaze target,
accepted a stage, stood up), `briefing.completed`, `consent.confirmed`, `error`.
Field lists: GRAD `docs/VR_INTEGRATION.md`. The post-session rating also carries
`senseOfControl` (0-10) and `hardest` (the answers the patient ticked). A headset keeps no session files. Only in the Unity
Editor every event is also written to `persistentDataPath/MindWellSessions/*.jsonl`, for seven days.

No physiological data exists in the app. The website shows heart rate as unavailable.

## Testing without the website

`MindScene > Command Console` (Play Mode) sends the same setting changes as the website (catalog keys as JSON), with
every safety rule. It can also simulate an offline-queued command and the patient's emergency exit, and pair with a
backend.
