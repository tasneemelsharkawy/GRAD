# Unity VR integration

Status: **built, not yet tested on a real headset.** The Unity app has the link (`GradLink.cs`); its test on a headset is still open
([HEADSET_TEST.md](HEADSET_TEST.md)). The website shows a VR status of
"Connected" only after a real VR client calls these endpoints, and it never shows simulated video or vitals.

## Architecture

```
Patient wearing headset → Unity VR app ──HTTPS──▶ MindScene backend ──SSE──▶ Therapist's session page
                                       ◀── approved scene commands ──┘
```

- The **website** manages patients, sessions and scene settings.
- The **Unity app** runs the scene, applies settings and reports status. Pausing and stopping the scene happen in the VR app.
- The **backend** pairs the two, validates every setting against the scene catalog and records everything as session events.

## Identifiers

| Identifier | Where | Notes |
|---|---|---|
| `sessionId` (UUID) | `TherapySession.id` | One therapy session. The VR token is bound to it. |
| `scene.slug` | `Scene.slug` | Stable id the Unity build uses to load a scene: `aquaphobia-poolside`, `aquaphobia-sea`, `thalassophobia-deep-sea`, `squalophobia-sharks`, `acrophobia-heights`. When a paired session names another scene than the one open, the headset loads it before the session starts. |
| parameter `key` | `Scene.parameters[].key` | e.g. `distanceFromPool`, `waterDepth`, `floorLevel`. Defined in `Backend/src/scenes/catalog.ts`. |
| `commandId` (UUID) | `SceneCommand.id` | One requested change to scene settings. |

**The catalog must match the Unity build.** When the Unity scenes change, update `catalog.ts` in the same release.
To add a scene, add an entry there (the server syncs the `Scene` table at start) and the matching Unity scene.

## Pairing and authentication

1. The therapist opens the session and selects **Create pairing code** → `POST /api/sessions/:id/vr/pairing`.
   The backend stores only a SHA-256 hash of the 6-character code; it expires after 10 minutes and works once.
   VR status becomes `WAITING`.
2. The patient's headset runs the MindScene VR app, which asks for the code and calls `POST /api/vr/connect`.
3. The backend returns a **session-scoped JWT** (audience `mindwell-vr`, 4 h). It cannot access any other API.
   Status becomes `CONNECTED`.
4. Tokens are revoked when the therapist disconnects or creates a new code, when the session completes or is
   cancelled, or when the VR app calls `/disconnect` (`TherapySession.vrTokenVersion` is incremented).

`/api/vr/connect` is rate limited to 10 attempts per minute per IP.

### When the key stops working: go to the calm state
A `401` with `"forceSafeState": true` means that the session was stopped, the consent was withdrawn or the headset was
blocked. The app must call `EnterSafeState` at once, show the message, and leave the session (`GradLink.LinkRefused`). It
sees this with its next request: within 2 seconds while the session runs, within 10 seconds before that. A headset that is
offline can't be told. The menu button works without any network, and the therapist's page says that the headset isn't answering.

## Connection states

| State | Meaning |
|---|---|
| `NOT_CONNECTED` | No pairing code, or it expired. |
| `WAITING` | A pairing code is active; waiting for the VR app. |
| `CONNECTED` | The VR app paired and sent a heartbeat in the last 30 seconds. |
| `DISCONNECTED` | The VR app was connected but stopped sending heartbeats or disconnected. It returns to `CONNECTED` on its next heartbeat. |

## Endpoints for the VR app

All except `/connect` require `Authorization: Bearer <token>`.

### `POST /api/vr/connect`
```json
{ "pairingCode": "K7P2QX", "deviceName": "Meta Quest 3", "clientVersion": "1.0.0" }
```
Response:
```json
{
  "token": "<jwt>", "tokenType": "Bearer", "expiresInSeconds": 14400, "heartbeatIntervalSeconds": 10,
  "session": {
    "sessionId": "…", "status": "SCHEDULED", "plannedMinutes": 20,
    "scene": { "slug": "aquaphobia-poolside", "name": "Aquaphobia · Indoor pool", "parameters": [ { "key": "exposureStage", "type": "number", "min": 1, "max": 11, "step": 1, "default": 1, "label": "…", "description": "…" } ] },
    "sceneConfig": { "intensity": "MEDIUM", "exposureStage": 4, "distanceFromPool": 4.5, "waterDepth": 0, "waterClarity": 85, "…": "…" }
  }
}
```

### `GET /api/vr/session`
The same `session` object, to reload the scene and configuration.

### `POST /api/vr/heartbeat`
Send every `heartbeatIntervalSeconds`. Body: `{ "state": "LOADING" | "READY" | "RUNNING" | "PAUSED" | "STOPPED" }` (optional).
Response: `{ "ok": true, "sessionStatus": "IN_PROGRESS", "pendingCommands": 1, "therapistConnected": true }`. When
`pendingCommands > 0`, fetch commands. `therapistConnected` turns false when nobody has watched the session for 30 seconds:
tell the wearer. Harder changes wait on the server meanwhile.

### `POST /api/vr/telemetry`
Supported session events only (no physiological data is defined yet):
```json
{ "events": [ { "type": "scene.loaded", "occurredAt": "2026-12-15T10:00:00Z", "data": { "sceneSlug": "aquaphobia-poolside" } } ] }
```
Types: `scene.loaded`, `scene.started`, `scene.paused`, `scene.resumed`, `scene.stopped`, `patient.stop_requested`,
`parameter.applied`, `error`, and for exposure monitoring `suds.reported`, `stage.changed`, `stage.summary`,
`cybersickness.reported`, `patient.interaction`, `briefing.completed`, `consent.confirmed`.
Also `safe_state.entered` (`reason`, `stage`), when the app went to its calm state.
`data` values are strings (≤ 500 chars), numbers, booleans or null. Max 50 events per call.

Give each event an `eventId` (8–64 characters, unique per event): a batch re-sent after a lost connection is then
stored once (without it, events are recognised by type, time and content). The answer is `{ "accepted", "duplicates" }`.
Send `sentAt`, the headset's own time, with each batch. The server compares it with its clock and corrects `occurredAt`, so
a headset with a wrong clock doesn't spoil the report. All time limits (12 s, 30 s, 45 s) use the server's clock only.
After the session ends the token still accepts `POST /telemetry` for 15 minutes, so events queued offline can be
uploaded. A `patient.stop_requested` event withdraws any permission for higher levels: for the rest of the session the
level it happened at, and everything above it, needs a recorded reason (unless the patient's criteria allow more stop
requests). Changes that would raise the exposure and are still waiting for the headset become `EXPIRED`; easing ones
are still delivered. Who can read this data and how long it is kept: see `DATA_PROTECTION.md`.

`parameter.applied` carries the **whole configuration the scene actually runs with** (catalog keys), plus `parameter`
(the keys that changed) and `reason` (`plan`, `therapist`, `patient_exit`, `reconnected`, …). The backend stores the
scene's keys as the session configuration (invalid values are ignored), so the therapist page shows the real scene, for
example after the patient's emergency exit lowered the stage while offline.

Event data the Unity app sends (all optional except where noted):

| Type | Data |
|---|---|
| `scene.started` | `stage`, `label`, `headset`, `plannedMinutes` |
| `scene.paused` / `scene.resumed` | `by` (`patient`, `therapist`, `emergency`), `stage`, `activeSeconds` |
| `scene.stopped` | `reason`, `stage`, `activeSeconds`, `lastSuds` |
| `patient.stop_requested` | `method` (`hold_menu`, `hand_raised`), `stage`, `emergencyExit` |
| `suds.reported` | `suds` (0–100, required), `stage`, `context` (`pre`, `stage`, `interval`, `patient`, `post`), `activeSeconds`; `rawRating` + `scale` when given on a 0–10 scale |
| `stage.changed` | `from`, `to`, `label`, `reason`, `activeSeconds` |
| `stage.summary` | `stage`, `label`, `seconds` (active time in the stage), `sudsFirst`, `sudsPeak`, `sudsLast`, `sudsCount`, `gazeSeconds`, `endedBy` |
| `cybersickness.reported` | `level` (`none`, `mild`, `strong`), `stage`, `activeSeconds`, `pausedForPatient` |
| `patient.interaction` | `kind` (`touched_water`, `held_float`, `released_float`, `floating_deep`, `gaze_target`, `accepted_stage`, `stood_up`), `stage`, … |
| `briefing.completed` | `breathingCycles`, `skipped`, `seconds` |
| `consent.confirmed` | `method`, `stage` |

No physiological data is sent: the website shows heart rate as unavailable.
To support new telemetry (for example heart rate from a headset that provides it), add the type to `TELEMETRY_TYPES`
in `Backend/src/scenes/telemetry.ts`, run `npm run contract:write`, a label in the website, and document it here.

### `GET /api/vr/commands`
Approved scene changes, oldest first (status becomes `DELIVERED`).

**The same command can be returned again.** This answer may get lost on the way, so a command without a result after
5 seconds is handed over again, at most three times. Only changes that can't raise the exposure are repeated: easing and
pausing, never an increase or a resume, and never a change that a newer one replaced. Remember the ids you handled; when
an id comes back, send its result again and change nothing.
```json
{ "commands": [ { "id": "…", "changes": [ { "parameter": "distanceFromPool", "value": 8 } ], "ageSeconds": 3 } ] }
```
`ageSeconds` is the time since the therapist approved the command. The Unity app refuses a change that raises the
exposure when it is older than 45 s or arrives in the first fetch after a lost connection: queued increases are never
replayed. The server does the same check with its own clock and marks such a change `EXPIRED`. Lowering is always applied.

### `POST /api/vr/commands/:id/result`
`{ "status": "APPLIED" }` or `{ "status": "FAILED", "message": "Reason" }`, optionally with `appliedConfig`: the whole
configuration the scene now runs with. On `APPLIED` the requested changes are merged into the stored configuration;
then `appliedConfig` (if valid) replaces the scene's keys, so settings implied by the change (a stage sets distance and
depth) show up on the therapist page. A command is applied completely or not at all.

### `POST /api/vr/disconnect`
The VR app is closing. Status becomes `DISCONNECTED`; the token stops working.

## Scenes without a headset version

A scene with `headsetAvailable: false` in `Backend/src/scenes/catalog.ts` (now: `acrophobia-heights`) is shown in the
scene library but can't be planned, paired or started (`409 SCENE_NOT_IN_HEADSET`). Remove the line in the release that
adds the scene to the Unity app. In production an administrator must also switch the scene on, after its test on a headset
([HEADSET_TEST.md](HEADSET_TEST.md)).

## Sessions that were never closed

A session that is still `IN_PROGRESS` one hour after its planned end, with no sign of its headset for 30 minutes, is
flagged and its therapist is notified. A heartbeat clears the flag. When the therapist completes it, it ends at the
headset's last event, not at the present time.

## Scene command lifecycle

```
Therapist change (manual) ─────────────────────────▶ APPROVED ─▶ DELIVERED ─▶ APPLIED | FAILED
AI assistant proposal ─▶ PROPOSED ─▶ therapist approve ─▶ APPROVED …   (reject ─▶ REJECTED)
No decision in 60 s, patient stops or pauses, headset paired again ─▶ EXPIRED (proposals only)
No result 12 seconds after the last delivery ─▶ UNCONFIRMED (a late result still counts: APPLIED | FAILED)
Session ends with commands still open ──────────────────────────────▶ EXPIRED
```
With `UNCONFIRMED` the therapist sees a warning on every part of the session page and can send the change again.

### Why 12 seconds, and why 45

The headset asks every 2 seconds, while the website is told at once (SSE). Both limits are built from the
headset's own timing (`GradLink.cs`): it asks every 2 s and gives up on a request after 8 s.

**`UNCONFIRMED` after 12 s** = one request that hangs until it is given up (8 s) + the next time the headset asks (2 s) + 2 s to
spare. It is counted from the *last* delivery, and an easing change is delivered up to three times, 5 s apart. It is short on
purpose, and being wrong costs little: it changes nothing in the headset, it only tells the therapist "I don't know if this arrived, look at the
patient". If the answer comes later, it still counts and the warning goes away. Waiting longer would leave a therapist
believing in a change that never happened.

**`EXPIRED` after 45 s**, only for changes that make the scene harder = the time after which a silent headset counts as disconnected (30 s) +
one request that hangs (8 s) + the next one (2 s) + 5 s to spare. So an increase survives a short hiccup of the Wi-Fi, but not a real
loss of connection: by then the patient may be in another state than when the therapist decided. Being wrong here is harmless too: the
therapist sees that it wasn't applied and can send it again. Easing changes never expire.

| If the limit were… | …then |
|---|---|
| `UNCONFIRMED` below 10 s | One slow request would already raise a false alarm, and people learn to ignore alarms |
| `UNCONFIRMED` much longer | The therapist finds out too late |
| `EXPIRED` below about 40 s | Increases would be lost in every short hiccup |
| `EXPIRED` much longer | A level could go up long after the decision, perhaps after the patient asked for a break |

**Not measured yet.** The numbers are calculated, not tested on a clinic's Wi-Fi. The headset test measures them (S5 and S7 in
[HEADSET_TEST.md](HEADSET_TEST.md)). If more than about 1 in 100 changes becomes `UNCONFIRMED` although it arrived, look at the Wi-Fi
first and raise the 12 s second. Making the 45 s **longer** is a clinical decision, not a technical one. The values are in
`Backend/src/services/commands.ts`; the 45 s must be the same in `GradLink.cs` (`maxRaiseCommandAge`). Whoever changes the timing in Unity must do the
sum above again.

The website sends an `idempotencyKey` with every change. The same key with the same change answers with the first command
and sends nothing again; with another change it is refused (`IDEMPOTENCY_KEY_REUSED`).

Commands can be created only while the session is `IN_PROGRESS` **and** a VR app is `CONNECTED`; otherwise the API
answers 409 `VR_NOT_CONNECTED`. Every value is validated against the scene's parameter definitions.

## Real-time updates and WebSockets

The therapist's page receives updates over **Server-Sent Events** (`GET /api/sessions/:id/stream`), fed by
`Backend/src/services/sessionHub.ts`. Messages:

```json
{ "type": "vr.status", "vrStatus": "CONNECTED", "vrLastSeenAt": "…", "vrDeviceName": "Meta Quest 3", "vrClientState": "RUNNING" }
{ "type": "session.event", "event": { "id": "…", "source": "VR_CLIENT", "type": "vr.scene.loaded", "payload": {}, "createdAt": "…" } }
{ "type": "command.updated", "command": { "id": "…", "status": "APPLIED" } }
{ "type": "session.updated", "status": "COMPLETED" }
{ "type": "therapist.status", "connected": false }
```

The Unity app uses plain HTTPS polling (heartbeat + commands), which works through any network. To move it to
WebSockets later, add a gateway (e.g. the `ws` package) at `/api/vr/ws` that:
1. authenticates with the same VR token (`?token=` or the first message),
2. subscribes to `sessionHub` for its session and pushes `{ "type": "command", "id", "changes" }` messages,
3. accepts `{ "type": "heartbeat" | "telemetry" | "command.result", … }` messages and calls the same logic as the
   REST handlers.
The hub uses PostgreSQL `LISTEN/NOTIFY`, so several API instances can serve the same sessions (see
`DATA_PROTECTION.md` for the connection it needs). A page that reconnects receives `hub.resync` and reloads its data.
The server also sends a `ping` event every 10 seconds. After 25 seconds of silence the page warns the therapist that it
may be out of date and opens a new stream. The page answers each `ping` with `POST /api/sessions/:id/presence`; that is how
the server knows that somebody is watching.

## Live streaming (future integration point)

`session.vr.streamAvailable` is `false` and the website shows "Live view isn't available yet". When the VR app can
stream (for example WebRTC from the headset), add a signalling endpoint under `/api/sessions/:id/stream-signal`,
set `streamAvailable` from the VR client's capabilities, and render the video in the "VR application" panel.
