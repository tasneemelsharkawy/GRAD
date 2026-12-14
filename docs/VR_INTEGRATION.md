# Unity VR integration

Status: **prepared, not connected.** No Unity application talks to MindWell yet. The website shows a VR status of
"Connected" only after a real VR client calls these endpoints, and it never shows simulated video or vitals.

## Architecture

```
Patient wearing headset → Unity VR app ──HTTPS──▶ MindWell backend ──SSE──▶ Therapist's session page
                                       ◀── approved scene commands ──┘
```

- The **website** manages patients, sessions and scene settings.
- The **Unity app** runs the scene, applies settings and reports status. Pausing and stopping the scene happen in the VR app.
- The **backend** pairs the two, validates every setting against the scene catalog and records everything as session events.

## Identifiers

| Identifier | Where | Notes |
|---|---|---|
| `sessionId` (UUID) | `TherapySession.id` | One therapy session. The VR token is bound to it. |
| `scene.slug` | `Scene.slug` | Stable id the Unity build uses to load a scene: `aquaphobia-poolside`, `acrophobia-heights`. |
| parameter `key` | `Scene.parameters[].key` | e.g. `distanceFromPool`, `waterDepth`, `floorLevel`. Defined in `Backend/src/scenes/catalog.ts`. |
| `commandId` (UUID) | `SceneCommand.id` | One requested change to scene settings. |

**The catalog must match the Unity build.** When the Unity scenes change, update `catalog.ts` in the same release.
To add a scene, add an entry there (the server syncs the `Scene` table at start) and the matching Unity scene.

## Pairing and authentication

1. The therapist opens the session and selects **Create pairing code** → `POST /api/sessions/:id/vr/pairing`.
   The backend stores only a SHA-256 hash of the 6-character code; it expires after 10 minutes and works once.
   VR status becomes `WAITING`.
2. The patient's headset runs the MindWell VR app, which asks for the code and calls `POST /api/vr/connect`.
3. The backend returns a **session-scoped JWT** (audience `mindwell-vr`, 4 h). It cannot access any other API.
   Status becomes `CONNECTED`.
4. Tokens are revoked when the therapist disconnects or creates a new code, when the session completes or is
   cancelled, or when the VR app calls `/disconnect` (`TherapySession.vrTokenVersion` is incremented).

`/api/vr/connect` is rate limited to 10 attempts per minute per IP.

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
    "scene": { "slug": "aquaphobia-poolside", "name": "Aquaphobia · Poolside", "parameters": [ { "key": "distanceFromPool", "type": "number", "min": 0.5, "max": 10, "step": 0.5, "unit": "m", "default": 5, "label": "…", "description": "…" } ] },
    "sceneConfig": { "intensity": "LOW", "distanceFromPool": 7, "waterDepth": 1.2, "crowdSize": 0, "ambientVolume": 40, "gazeTargets": true }
  }
}
```

### `GET /api/vr/session`
The same `session` object, to reload the scene and configuration.

### `POST /api/vr/heartbeat`
Send every `heartbeatIntervalSeconds`. Body: `{ "state": "LOADING" | "READY" | "RUNNING" | "PAUSED" | "STOPPED" }` (optional).
Response: `{ "ok": true, "sessionStatus": "IN_PROGRESS", "pendingCommands": 1 }`. When `pendingCommands > 0`, fetch commands.

### `POST /api/vr/telemetry`
Supported session events only (no physiological data is defined yet):
```json
{ "events": [ { "type": "scene.loaded", "occurredAt": "2026-12-15T10:00:00Z", "data": { "sceneSlug": "aquaphobia-poolside" } } ] }
```
Types: `scene.loaded`, `scene.started`, `scene.paused`, `scene.resumed`, `scene.stopped`, `patient.stop_requested`,
`parameter.applied`, `error`. `data` values are strings (≤ 500 chars), numbers, booleans or null. Max 50 events per call.
To support new telemetry (for example heart rate from a headset that provides it), add the type to `TELEMETRY_TYPES`
in `vr.routes.ts`, a label in the website, and document it here.

### `GET /api/vr/commands`
Approved scene changes, oldest first. Each is returned once (status becomes `DELIVERED`).
```json
{ "commands": [ { "id": "…", "changes": [ { "parameter": "distanceFromPool", "value": 8 } ] } ] }
```

### `POST /api/vr/commands/:id/result`
`{ "status": "APPLIED" }` or `{ "status": "FAILED", "message": "Reason" }`. On `APPLIED` the session's stored
configuration is updated to what the VR app applied.

### `POST /api/vr/disconnect`
The VR app is closing. Status becomes `DISCONNECTED`; the token stops working.

## Scene command lifecycle

```
Therapist change (manual) ─────────────────────────▶ APPROVED ─▶ DELIVERED ─▶ APPLIED | FAILED
AI assistant proposal ─▶ PROPOSED ─▶ therapist approve ─▶ APPROVED …   (reject ─▶ REJECTED)
Session ends with commands still open ──────────────────────────────▶ EXPIRED
```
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
```

The Unity app uses plain HTTPS polling (heartbeat + commands), which works through any network. To move it to
WebSockets later, add a gateway (e.g. the `ws` package) at `/api/vr/ws` that:
1. authenticates with the same VR token (`?token=` or the first message),
2. subscribes to `sessionHub` for its session and pushes `{ "type": "command", "id", "changes" }` messages,
3. accepts `{ "type": "heartbeat" | "telemetry" | "command.result", … }` messages and calls the same logic as the
   REST handlers.
The hub is in-memory; to run several API instances, back it with a shared broker (e.g. Redis pub/sub).

## Live streaming (future integration point)

`session.vr.streamAvailable` is `false` and the website shows "Live view isn't available yet". When the VR app can
stream (for example WebRTC from the headset), add a signalling endpoint under `/api/sessions/:id/stream-signal`,
set `streamAvailable` from the VR client's capabilities, and render the video in the "VR application" panel.
