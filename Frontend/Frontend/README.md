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
- The design says "MindWell"; the site says "AERIA", to match the backend.


## Authentication screens

The authentication routes are implemented in `src/pages/Auth.tsx` and styled in
`src/styles/auth.css`. They reuse the AERIA starfield, purple palette, and Urbanist
typography without changing the existing home or Learn More pages.

| Path | Screen |
|---|---|
| `/sign-up` | Create patient or therapist account |
| `/sign-in` | Sign in |
| `/forgot-password` | Request password reset |
| `/reset-password?token=...` | Set a new password |
| `/verify-email?token=...` | Verify email address |

The forms call the backend endpoints under `/api/auth`:
`POST /register`, `POST /login`, `POST /forgot-password`,
`POST /reset-password`, and `GET /verify-email`.

The auth screens talk to the real backend. In development, leave `VITE_API_BASE_URL` empty: the Vite dev server proxies `/api` to `http://localhost:3000`. For a deployed build, set `VITE_API_BASE_URL` to the API origin at build time (for example, `https://api.example.com`) and add the site's origin to the backend's `CORS_ORIGIN`.

Sign-up order: `/sign-up` (email and password, held in memory only) → `/choose-role` → the profile steps → **Agree and finish** sends `POST /register` with email, password, first name, last name and role → `/email-verification` → the emailed link opens `/verify-email?token=…` → `/sign-in`. Until email sending is added, the backend prints the verification and reset links in its terminal.

To try the screens without a backend, set `VITE_AUTH_PREVIEW=true`. Accounts are then stored only in this browser and are not real server accounts.

A successful login stores the short-lived access token and safe user payload in
`localStorage` (`aeria_access_token` and `aeria_user`). This frontend currently
does not include authenticated patient or therapist dashboards because the
provided backend exposes authentication endpoints only; therapist profile
submission, document upload, patient management, and VR session APIs are not
available in the supplied backend yet.


## Registration flows added from Figma

- `/choose-role` — choose Patient or Therapist.
- `/patient-sign-up?step=1..5` — gender, name, date of birth, support preferences, consent.
- `/therapist-sign-up?step=1..7` — name, gender, date of birth, VR availability, clinic location, credentials, consent.
- `/therapist-verification-pending`, `/therapist-verification-approved`, and `/therapist-verification-needs-attention` — verification states.

The step data is retained in browser local storage as `mindwell_signup_draft`. The current backend repository exposes authentication and email verification, but not profile-onboarding or credential-upload endpoints. Therefore these new profile steps are frontend flows only: uploaded document names and profile answers are stored locally, not submitted to the server. Do not treat the therapist approval screens as real verification decisions.


## Running the frontend preview

```bash
npm install
npm run dev
```

Start the backend first (see the root README). With `VITE_API_BASE_URL` empty, requests go through the Vite proxy to `http://localhost:3000`. Set `VITE_AUTH_PREVIEW=true` in `.env` to use the browser-only preview instead.
