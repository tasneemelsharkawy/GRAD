# AERIA frontend

React + Vite. The public pages are built from the Figma "01 · Public website" screens.

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # type-check + production build in dist/
npm run preview
```

The host must serve `index.html` for unknown paths, so `/learn-more` works on refresh.

## Pages

| Path | What it is |
|---|---|
| `/` | Landing page with the 3D lotus in the hero. The flat artwork shows until the 3D is drawn, and stays as the fallback. |
| `/learn-more` | About, Features, Resources and FAQ in one scroll, with the 3D lotus. |
| `/sign-in`, `/sign-up` | "Coming soon" placeholders. |

## The 3D code (`src/three/`)

| File | Role |
|---|---|
| `Experience.tsx` | Wraps the page, picks a tier, lazy-loads 3D, falls back to the artwork. `variant="page"` (Learn More) or `variant="hero"` (landing). |
| `quality.ts` | Device detection and per-tier settings. No Three.js import. |
| `LotusStage.tsx` | Renderer and frame loop: frame cap, pausing, slow-device step-down. |
| `rig.ts` | Poses per section, scroll blending, drag and click response. The hero uses one static pose. |
| `lotus.ts` | Procedural petals, sparkles and halo (no model or texture files). |

On Learn More the lotus is placed from the `.lotus-slot` element in each section. On the landing page it is placed from `.home__lotus-slot`, so move or resize that in CSS (it shares the box of the flat artwork).
The poses are the `POSES` array at the top of `rig.ts`.

Drag the flower to turn it. It coasts after release, and idle rotation pauses while you hold it and resumes gradually. Presses that start on links, buttons or cards are ignored, and so are presses away from the flower, so scrolling is never captured.

| Tier | When | Pixel ratio cap | Frame cap | Behaviour |
|---|---|---|---|---|
| high | desktop, 1200px and up | 1.75 | 60 | follows scroll and cursor |
| medium | tablets, small laptops | 1.35 | 60 | fewer petals and sparkles |
| low | phones | 1.25 | 30 | simplified, hero only |
| static | reduced motion, data saver, no fast WebGL2, 2 cores or 2 GB or less | – | – | artwork image, Three.js never downloaded |

Below 1024px wide the lotus is a hero block that scrolls away; rendering stops once it is off screen.

Force a tier while testing: `/learn-more?quality=high` (or `medium`, `low`, `static`).

## To check before launch

- The FAQ answers in `src/pages/LearnMore.tsx` are drafts; the design only has the questions.
- `src/assets/lotus*.webp` and `starfield.webp` were rendered from Figma at 1×. For sharper
  high-density screens, export the originals at 2× and replace them.
- The design says "MindScene"; the site says "AERIA", to match the backend.


## Application areas

All data comes from the backend API (`src/lib/api.ts`); the session is an httpOnly cookie, so nothing sensitive is
kept in browser storage. The signed-in user is loaded by `src/lib/auth.tsx` (`GET /api/auth/session`).

| Area | Paths | Code |
|---|---|---|
| Public | `/`, `/learn-more` (About, How it works, Experiences, FAQ), `/support` | `pages/Home.tsx`, `pages/LearnMore.tsx`, `pages/Support.tsx` |
| Sign up / sign in | `/sign-up`, `/choose-role`, `/patient-sign-up`, `/therapist-sign-up`, `/email-verification`, `/verify-email`, `/sign-in`, `/forgot-password`, `/reset-password`, `/account-suspended` | `pages/Auth.tsx` |
| Therapist | `/therapist` (workspace), `/verification`, `/patients`, `/patients/:id`, `/patients/requests/:id`, `/scenes`, `/schedule`, `/sessions/new`, `/sessions/:id` (live session), `/notifications`, `/profile`, `/settings` | `pages/Therapist.tsx` |
| Patient | `/patient` (dashboard), `/sessions`, `/sessions/:id`, `/therapists` (access requests), `/profile`, `/settings`, `/notifications` | `pages/Patient.tsx` |
| Administrator | `/admin` (therapist verification), `/admin/therapists/:id`, `/admin/messages`, `/admin/settings` | `pages/Admin.tsx` |

Shared pieces: `components/AppShell.tsx` (top bar, bottom navigation, role guard, dialogs, loading/empty/error
states), `components/Scenes.tsx` (scene illustrations and the settings editor generated from each scene's parameters),
`styles/therapist.css` (styles for all signed-in areas, from the Figma dashboard screens).

Not available yet, and labelled as such in the interface: the AI scene assistant, live video from the headset,
language settings, mood check-ins, booking by patients and payments.
