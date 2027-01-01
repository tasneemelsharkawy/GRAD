# Architecture: where things belong

Read this before you add something. `Backend/tests/architecture.test.ts` checks the rules marked **checked**; it is part of
`npm test`, which GitHub runs on every pull request.

## The parts
```
Website (React)  ──HTTPS──▶  Backend (Express)  ──▶  PostgreSQL
                                │        ▲
                                │        └──HTTPS, every 2 s──  Headset (Unity)
                                └──▶  AI model (development only, on the same computer)
```
The backend is the only part that decides. The website shows and asks, the headset carries out, the AI proposes. The website, the
headset and the AI never talk to each other directly.

## Where to put it
| You are adding | Put it in |
|---|---|
| An API route | `Backend/src/routes/<topic>.routes.ts`, and describe it in `Backend/src/api/endpoints.ts`. Then run `npm run api:write`. |
| A rule or a calculation | `Backend/src/services/`, as a function without a database if possible. The route only checks the input and calls it. |
| A scene or a setting | `Backend/src/scenes/catalog.ts`. Website, checks, AI and the headset's list all follow from it. Then run `npm run contract:write`. |
| A table | `Backend/prisma/schema.prisma`, with a migration (`npm run db:migrate`). Never change a migration that is already in `main`. |
| Anything that talks to an AI model | `Backend/src/services/assistant/` (below) |
| A page or a part of one | `Frontend/Frontend/src/pages/` or `components/`. Every text goes through `tr()` and into `locales/ar.json`. |
| A call to the API | The website uses `api()` or `useApi()` from `src/lib/api.ts`, never `fetch` directly |
| Something in the headset | `VR Scenes/Assets/Scripts/`; see [VR_INTEGRATION.md](VR_INTEGRATION.md) |
| A test | `Backend/tests/<topic>.test.ts`, and add it to `test` in `Backend/package.json` (**checked**) |
| A script to try something | `Backend/scripts/`, never in `src` (**checked**) |

## The AI
```
routes/sessions.routes.ts ──▶ assistant/index.ts ──▶ ollama.ts ──▶ model
   approval, stage gate,         on or off,             │
   audit, headset                which provider         └─ prompt.ts  the question, and which answers count
                                      │
                                      └─ check.ts   what the server lets through
```
| File in `Backend/src/services/assistant` | Its one task |
|---|---|
| `index.ts` | The only door. Everything outside this folder imports from here (**checked**). |
| `types.ts` | What a provider gets and gives back |
| `prompt.ts` | The prompt and the shape of an answer, the same for every provider. After a change: raise `PROMPT_VERSION` and run `npm run assistant:evaluate`. |
| `check.ts` | The server's checks: ranges, harder without being asked, personal data |
| `ollama.ts` | Carries the question to Ollama and the answer back. Another provider is another file like it. |

Rules:
1. The AI proposes. A therapist approves every change, and the stage gate applies to it.
2. The folder imports no database, route or headset code (**checked**). It gets what it may see as an `AssistantContext`.
3. Only this folder talks to a model: not the website, not Unity, not another service (**checked**).
4. Everything works with the AI switched off. It is off unless an administrator switches it on, and always off in production.
5. Levels, the stage gate, stops, safety reviews, scene suggestions, recommendations and report drafts are fixed rules, not AI.
   They live in `services/` and stay there.

What the AI may do is in [AI.md](AI.md), how to run it in [AI_ASSISTANT.md](AI_ASSISTANT.md).

## Working together
1. Start a new branch from the newest `main`: `git switch main`, `git pull`, `git switch -c feature/<name>`.
2. Keep a branch to one topic. Get `main` again (`git pull origin main`) before you open the pull request.
3. Run `npm run test:all` ([TESTING.md](TESTING.md)), then open a pull request. Merge only when its check on GitHub is green.
4. Never commit `.env`, keys or patient data. New settings go into `.env.example`, without their value.

## The old name
The project was called MindWell until January 2027. The old name stays where data or devices depend on it. Don't rename these:

| Where | What would break |
|---|---|
| Applied migrations, `mindwell.audit_retention` | Prisma refuses changed migrations; the retention job could no longer delete old audit entries |
| The word `"mindwell"` in `hkdfSync` (backups, documents, two-step sign-in) | Nothing encrypted so far could be read |
| Names of backups (`mindwell-…`) | Older backups would not be found, restored or cleaned up |
| Token audiences (`mindwell-web`, `mindwell-vr`, …) | Everybody is signed out and running headset sessions are cut off |
| `mindwell-lang`, `mindwell-theme` in the browser | People lose their language and theme |
| `mindwell_link.json`, `mindwell_outbox`, `MindWellSessions` on the headset | The server address and waiting events are lost, and old session files are never deleted |
