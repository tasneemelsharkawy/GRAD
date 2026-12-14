# AI Scene Assistant

Status: **interface and backend contracts ready; no AI provider connected.** The website shows "Coming soon",
the API answers `503 AI_NOT_CONFIGURED`, and no AI responses are generated or shown.

## Intended flow
1. The therapist writes an instruction in the session page, e.g. "Move the patient further away from the pool."
2. `POST /api/sessions/:id/assistant { "instruction": "…" }`.
3. The provider receives the instruction, the session's scene (slug, name, **parameter definitions**) and the current
   configuration. Therapist notes are never sent.
4. The provider returns one of:
   - `{ "kind": "proposal", "summary": "Distance 7 m → 9 m", "changes": [ { "parameter": "distanceFromPool", "value": 9 } ] }`
   - `{ "kind": "clarification", "message": "How much further?" }`
   - `{ "kind": "unsupported", "message": "This scene has no lighting setting." }`
5. The backend validates every change against the scene catalog (type, range, step). Invalid proposals become `unsupported`.
6. A valid proposal is stored as a `SceneCommand` with status `PROPOSED` and shown to the therapist.
7. The therapist approves (`POST …/commands/:id/approve`) or rejects it. Only approved commands reach the VR app,
   and only while it is connected (see `VR_INTEGRATION.md`).
8. The VR app reports `APPLIED` or `FAILED`; the therapist sees the result live.

## Supported parameters
Defined per scene in `Backend/src/scenes/catalog.ts` (the same list therapists use manually):

- **Aquaphobia · Poolside:** `intensity` (LOW/MEDIUM/HIGH), `distanceFromPool` (0.5–10 m), `waterDepth` (0.3–3 m),
  `crowdSize` (0–20), `ambientVolume` (0–100 %), `gazeTargets` (on/off).
- **Acrophobia · Heights:** `intensity`, `floorLevel` (1–30), `distanceFromEdge` (0.5–5 m), `safetyRail` (on/off),
  `crowdSize`, `ambientVolume`, `gazeTargets`.

Example mappings a provider should produce: "make the environment quieter" → lower `ambientVolume`; "reduce the number
of people" → lower `crowdSize`; "increase the height exposure gradually" → `floorLevel` + 1 or 2.

## Connecting a provider
1. Implement `SceneAssistantProvider` (`Backend/src/services/assistant/types.ts`) in a new file, for example
   `assistant/anthropic.ts` or `assistant/openai.ts`. Ask the model for JSON matching `AssistantResult`, listing only
   the scene's parameter keys, ranges and the current values.
2. Register it in `assistant/index.ts` (`providers["anthropic"] = () => new AnthropicProvider(process.env.ANTHROPIC_API_KEY!)`).
3. Set `AI_PROVIDER=anthropic` and the provider's key in the **backend** environment. Keys never go to the browser.
4. Add tests for the provider's mapping and for rejection of out-of-range proposals.
