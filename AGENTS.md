# For AI coding tools (Copilot, Claude, Cursor …)

- Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) before adding a file. It says where each kind of code belongs.
- All code that talks to an AI model is in `Backend/src/services/assistant/`. Import only from its `index.ts`. The website and Unity never call a model.
- The AI proposes and a therapist approves. Never let it send, start, stop or raise anything by itself, and never switch it on in production.
- Every text of the website goes through `tr()` and into `Frontend/Frontend/src/locales/ar.json`.
- A new route goes into `Backend/src/api/endpoints.ts`, then `npm run api:write`. A new test file goes into `test` in `Backend/package.json`.
- Check a change with `npm run test:all` in `Backend` (docs/TESTING.md). When `architecture.test.ts` fails, move the code; don't loosen the test.
- Never commit `.env`, keys or patient data.
- For Unity, also read `VR Scenes/AGENTS.md`.
