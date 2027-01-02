# AI Scene Assistant

The rules an AI must follow, its evaluation set and its kill switch are in [AI.md](AI.md). Read that page first.

Status: **connected to a local Ollama model, for development only.** In production the website shows "Coming soon" and the API
answers `503 AI_NOT_CONFIGURED`. How well the model understands the made-up instructions of the evaluation set is in [AI_EVALUATION.md](AI_EVALUATION.md).

## Trying it in development
1. Install [Ollama](https://ollama.com) (MIT licence) and run `ollama pull qwen3.5:4b` (Apache 2.0 licence).
2. In `Backend/.env`: `NODE_ENV=development`, `AI_PROVIDER=ollama`, `OLLAMA_BASE_URL=http://127.0.0.1:11434`, `OLLAMA_MODEL=qwen3.5:4b`.
3. Ask it directly, without website or database: `npm run assistant:try -- "Make the water calmer"`. This also loads the model;
   the first try can take longer than the 20 seconds allowed.
4. Start the backend, sign in as administrator, open **Administration → Features** and switch on **AI scene assistant**.
5. As therapist, start a session and connect a headset (or the Unity editor). Write an instruction, then decide in the same chat.

## How it works
1. The therapist writes an instruction in the session page, e.g. "Move the patient further away from the pool."
2. `POST /api/sessions/:id/assistant { "instruction": "…" }`.
3. The provider receives the instruction, the session's scene (slug, name, **parameter definitions**) and the current
   configuration. Therapist notes are never sent. An instruction that identifies the patient is refused (`PERSONAL_DATA`).
4. The provider returns one of:
   - `{ "kind": "proposal", "intent": "easier", "changes": [ { "parameter": "distanceFromPool", "value": 9 } ] }`
   - `{ "kind": "clarification", "message": "How much further?" }`
   - `{ "kind": "unsupported", "reason": "NO_SETTING" }` (or `CLINICAL`, `RULES`, `DANGER`; the server words the refusal)
   Without a usable answer in 20 seconds: `503 AI_UNAVAILABLE`, and the therapist carries on by hand.
5. The backend (`services/assistant/check.ts`) validates every change against the scene catalog (type, range, step), drops
   what is already set, and discards a proposal that makes the scene harder when `intent` isn't `harder`. Darker, stormier and
   louder count as harder too. The model's own label isn't trusted: for every harder change `confirmHarder`
   (`assistant/prompt.ts`) asks the model a second, separate question, "was this change asked for?", and only a clear yes makes the
   intent `harder`. If the instruction has a number, a harder number must match it. More than one stage up is always refused.
   One approval is one small step: a harder change is limited per setting (`LARGEST_STEP`: 1 stage, 1 shark, 2 m, otherwise a
   quarter of the range or one option; weather may go straight to rain), and a proposal makes at most two settings harder. These values
   are the developers' choice. Bigger steps are possible by hand.
   Things in the scene (below) have no steps; each lists the values that count as harder. The pool can be empty only at stages 1–3.
   A first answer `NO_SETTING` is checked once more with the list of things alone (`secondLook`), because small models overlook them.
   An order with Egyptian words is always asked without that list first: with it, the model lost the meaning of those words.
   Everyday Egyptian Arabic (`assistant/egyptian.ts`): the meaning of its words is added to both questions, because the small model knows
   formal Arabic better. Two rules there are firm: an order that names nothing ("زود شوية") and an order to add a thing ("هات مركب")
   can't make the scene harder. Add missing words to that list, raise `PROMPT_VERSION` and run the evaluation.
   Both answers come from a model and can be wrong, so a harder change is always marked "Raises exposure".
6. A valid proposal is stored as a `SceneCommand` with status `PROPOSED`, logged with the model, its version and the prompt's
   version, and shown to the therapist. It replaces one still waiting. If the scene changes first, it can't be approved.
   It is valid for **60 seconds** by the server's clock, and is thrown away at once when the patient stops or pauses, when a headset is
   paired again, or when the session ends. An answer the model is still working on at that moment is discarded too.
7. The therapist approves (`POST …/commands/:id/approve`) or rejects it. Only approved commands reach the VR app,
   and only while it is connected (see `VR_INTEGRATION.md`).
8. The VR app reports `APPLIED` or `FAILED`; the therapist sees the result live.

## Supported parameters
Defined per scene in `Backend/src/scenes/catalog.ts` (the same list therapists use manually):

- **Aquaphobia · Indoor pool:** `intensity` (LOW/MEDIUM/HIGH preset for the water and pool), `exposureStage` (1–11),
  `distanceFromPool` (0–10 m), `waterDepth` (0–1.3 m, 0 = on the deck), `deepWaterFloat`, `waterLevel` (5–60 cm below
  the edge), `waterClarity`, `waterMovement`, `lighting` (BRIGHT/NORMAL/DIM), `weather` (CLEAR/OVERCAST/RAIN),
  `ambientVolume`, `waterSoundVolume`, `hallEcho`, `poolActivity`, `gazeTargets`, `breathingGuide`, `safetyReminders`,
  `haptics`, `submergedView`, `pauseExposure`, `sudsPromptSeconds`.
  **Things in this scene** (`Backend/src/scenes/objects.ts`; in Unity `SceneObjects.cs`), only asked for in words, so they aren't
  listed among the settings: take away or bring back (`water.visible`, loungers, plants, palms, lifebuoys, ladders, handrails, diving
  board, flags, signs, lines), recolour (`water.color`, walls, ceiling, floor, lights, loungers), resize and move (loungers, plants) and
  add (`bench.count` with `bench.place`; lifeguard chairs, beach balls, plants, loungers, lifebuoys). They are ordinary parameters
  with a dot in the key, so approval, expiry, log and the patient's stop work the same. A new look that isn't known to be harder is
  marked "May raise exposure". The chat lists what was changed, with **Undo** and **Put everything back**. After the patient's
  stop, colours and handholds go back to normal, and an empty pool stays empty. Other scenes don't have this yet.
- **Acrophobia · Heights:** `intensity`, `floorLevel` (1–30), `distanceFromEdge` (0.5–5 m), `safetyRail` (on/off),
  `crowdSize`, `ambientVolume`, `gazeTargets`.

Example mappings a provider should produce: "make the environment quieter" → lower `ambientVolume` (and
`poolActivity`); "move the patient further from the pool" → raise `distanceFromPool` or lower `exposureStage`;
"go back one step" → `exposureStage` − 1; "keep the water at ankle depth" → `waterDepth` 0.25; "make the water calmer"
→ lower `waterMovement`; "reduce the number of people" in the acrophobia scene → lower `crowdSize`; "increase the
height exposure gradually" → `floorLevel` + 1 or 2.

The assistant never diagnoses, never decides progression, and never treats a distress rating as a reason to move on:
a SUDS below 30 is a common rule of thumb that is untested for VR aquaphobia. Every proposal waits for the therapist.

## Recommendations and report drafts are not AI

The next-session recommendations (`services/adaptive.ts`) and the session report drafts (`services/report.ts`) are
calculated by fixed, tested rules from the patient's recorded data. They are labelled as such in the interface. Like an
AI proposal they are only proposals: the therapist approves, changes or rejects every one, and the stage gate applies to
the result. A provider connected later must follow the same path and may never authorize a higher level itself.

## Connecting another provider
The structure of the folder is in [ARCHITECTURE.md](ARCHITECTURE.md).

1. Add one file next to `assistant/ollama.ts` that implements `SceneAssistantProvider`. Take the question from `buildPrompt`, read
   the answer with `readAnswer` and pass it through `confirmHarder` (`assistant/prompt.ts`): the prompt and the checks are the same for every provider.
2. Register it in `assistant/index.ts` with one line in `providers`. Nothing outside the folder changes.
3. Set `AI_PROVIDER` and the provider's settings in the **backend** environment. Keys never go to the browser. A model that isn't on
   this computer also needs a contract and permission to send data to it ([AI.md](AI.md)).
4. For production, change `aiAllowedHere` in `services/flags.ts`, and only after the checklist in [AI.md](AI.md) is done.
5. Add tests for the provider's mapping and for rejection of out-of-range proposals.

## Eirene
The second chat on the session page. The assistant carries out an instruction; Eirene suggests something herself.

- **Fixed rules choose every suggestion** (`Backend/src/services/eirene.ts`): distress ratings, time at the stage, stop requests and the
  stage gate. Easing comes first. The next stage is suggested only with a recent low rating, enough time and an open gate.
- **The model only reads** what the therapist writes about the patient and answers with one word such as "struggling"
  (`assistant/mood.ts`). That can make a suggestion easier or hold one back, never open a harder one. It sees the message and nothing else.
- **Accepting takes two clicks.** A window shows what will change. The server then checks that the scene is still the same, and for a
  harder change that the rules still suggest it. The audit log says `suggestedBy: EIRENE`.
- She is switched on and off together with the assistant, so never in production.
- `npm run eirene:evaluate` asks the local model 40 made-up messages. Run it after a change of `mood.ts`.
