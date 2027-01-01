# MindScene

A therapist-guided mental-health platform. The website manages patients, therapists, sessions and VR scene
settings. The Unity VR application in `VR Scenes/` runs the immersive scenes on Meta Quest (aquaphobia so far), and
an AI assistant (in development only, switched off in production) turns therapist instructions into validated scene changes.

- `Backend/`: Express 5 + Prisma 7 + PostgreSQL API (port 3000).
- `Frontend/Frontend/`: React 19 + Vite site (port 5173).
- `VR Scenes/`: Unity 6 project for Meta Quest with the VR scenes ([how to open it](VR%20Scenes/README.md)).
- **Adding something? Read [where things belong](docs/ARCHITECTURE.md) first.**
- `docs/`: [API reference](docs/API.md), [Unity VR integration](docs/VR_INTEGRATION.md), [AI scene assistant](docs/AI_ASSISTANT.md),
  [data protection, audit trail and retention](docs/DATA_PROTECTION.md), [threat model](docs/THREAT_MODEL.md),
  [testing](docs/TESTING.md), [versions](docs/VERSIONS.md), [rules for the AI](docs/AI.md).
- **Before a patient uses it:** [test on a real headset](docs/HEADSET_TEST.md) and
  [approval of the clinical rules](docs/CLINICAL_RULES_APPROVAL.md). Both are still open.

## Clinical features

- **Therapist dashboard:** today's sessions, decisions waiting for approval, and each patient's progress at a glance.
- **Digital twin** (`/therapist/patients/:id/progress`): a timeline of the therapy journey; distress (SUDS) per session,
  peak distress, stop requests and weekly progress; the exposure ladder per scene; real-world homework results next
  to the VR results. Every chart has a table view.
- **Stage gating:** each patient has rules for when the next exposure level opens (distress at the end and at its peak,
  time at the level, successful sessions, stop requests, levels per step, an optional ceiling). Going further is possible
  only with a written reason, which is logged. The rules apply when planning, starting and during the session.
- **Scene suggestions:** when planning a session, one to three scenes that fit the patient, each with its reasons, from
  the fear profile the therapist fills in and earlier results. Fixed rules, see `docs/SCENE_SUGGESTIONS.md`.
- **Adaptive recommendations:** after each session, fixed rules (not an AI model) propose the next step and settings
  (distance, depth, water visibility, waves, reassuring objects) from the patient's ratings, results, time at each
  stage, feedback, the therapist's observation and the patient's preferences, with a reason for every change. Nothing
  changes until the therapist approves, changes or rejects the proposal (`/therapist/approvals`).
- **Session reports:** a structured draft written from headset data only (never private notes), edited and approved by
  the therapist before it is saved. Printable.
- **Emergency stop:** one press ends a session at once, also when the headset is silent. Therapists use it on the session
  page, administrators under `/admin/live`. A lost headset can be blocked, and withdrawn consent ends the session.
- **Safety review:** after each session a job flags very high distress, stops and lost connections; the therapist sees it
  before the next session and can replay the finished one.
- **Help in great distress:** a very high rating shows the patient where to get help and tells the therapist. It is not a
  diagnosis. The threshold is `CRISIS_SUDS_THRESHOLD`.
- **Two-step sign-in** for therapists and administrators, and **feature switches** (`/admin/features`): in production every
  scene is off until an administrator switches it on after its headset test.
- **Homework:** real-world tasks, breathing and grounding exercises with deadlines; patients record distress before and
  after, what they expected and what happened (`/patient/homework`, mobile-friendly).
- **Arabic and English:** a language switch on every page, right-to-left layout and the Cairo typeface for Arabic. Text
  written by people (notes, homework instructions) is shown as written.

## Running locally

You need Node.js 20+ and a PostgreSQL database.

**1. Backend**

```bash
cd Backend
cp .env.example .env      # fill in DATABASE_URL, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD
npm install
npm run db:generate       # generates the Prisma client
npm run db:migrate        # creates or updates the tables
npm run db:seed           # creates the administrator account
npm run dev               # http://localhost:3000
```

The two therapeutic scenes are created automatically when the server starts (from `src/scenes/catalog.ts`).

**2. Frontend** (second terminal)

```bash
cd Frontend/Frontend
cp .env.example .env
npm install
npm run dev               # http://localhost:5173
```

## Trying it

1. **Patient:** sign up at `/sign-up`, choose Patient and finish the steps. Without a mail server (`SMTP_URL`) the
   backend terminal prints the verification link; open it, then sign in. Your dashboard shows your 9-digit patient code.
2. **Therapist:** sign up as Therapist (second browser or private window), verify, sign in, open **Verification**,
   add your professional details, upload your license (PDF/PNG/JPG; a degree is not enough) and submit.
3. **Administrator:** sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD`, open the therapist and approve.
4. **Therapist:** add the patient with their code. **Patient:** accept the request under Therapists.
5. **Therapist:** create a session, choose a scene and its starting settings, confirm the safety
   checklist, start, and record the results. Share the summary to show it on the patient's dashboard.

The VR panel can create a pairing code for the future Unity app. Until a VR app connects, it stays "Waiting" or
"Not connected". See `docs/VR_INTEGRATION.md` to test the VR API with any HTTP client.

## Tests

```bash
cd Backend
# TEST_DATABASE_URL must point to an EMPTY database: the tests wipe it.
TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/mindscene_test npm run test:all
```

This runs everything, including the website in a real browser (needs Node.js 22+ and Chrome or Edge). The single steps are in
[docs/TESTING.md](docs/TESTING.md).

## Environment variables

| Backend | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection |
| `JWT_SECRET` | Signs web sessions and VR tokens |
| `JWT_EXPIRES_IN` | Web session length (default 12h) |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | First administrator (seed) |
| `PORT` | API port (default 3000) |
| `NODE_ENV` | `production` enables Secure cookies and stops printing email links |
| `CORS_ORIGIN` | Allowed frontend origins |
| `FRONTEND_URL` | Used in email links; required in production |
| `SMTP_URL`, `MAIL_FROM` | The mail server and the sender. Required in production: **the API doesn't start without them**. Empty in development: links are printed |
| `BACKUP_DIR`, `BACKUP_KEY`, `BACKUP_KEEP`, `PG_BIN` | Encrypted backups, `npm run backup`; see `docs/BACKUPS.md` |
| `RATE_LIMIT_ADDRESS`, `RATE_LIMIT_USER`, `RATE_LIMIT_USER_WRITES` | Requests per minute (1200, 600, 120); see `docs/THREAT_MODEL.md` |
| `UPLOAD_DIR` | Where verification documents are stored |
| `DOCUMENT_KEY` | Encrypts those documents. Required in production: **the API doesn't start without it**. Set it once and keep it; see `docs/DATA_PROTECTION.md` |
| `AI_PROVIDER`, `OLLAMA_BASE_URL`, `OLLAMA_MODEL` | The AI scene assistant with a local Ollama model, in development only; see `docs/AI_ASSISTANT.md` |
| `MESSAGING_DATABASE_URL` | Optional direct PostgreSQL connection for live updates (`LISTEN/NOTIFY`); defaults to `DATABASE_URL` |
| `RETENTION_TELEMETRY_DAYS`, `RETENTION_NOTIFICATION_DAYS`, `RETENTION_AUDIT_DAYS`, `RETENTION_TOKEN_DAYS` | Retention periods (365, 180, 2190, 7 days); see `docs/DATA_PROTECTION.md` |
| `REQUIRE_HTTPS` | `true` refuses plain HTTP requests |
| `TRUST_PROXY` | Set (e.g. `1`) behind a reverse proxy so client IPs are correct |
| `REQUIRE_TWO_FACTOR` | Two-step sign-in for therapists and administrators; required in production unless `false` |
| `TWO_FACTOR_KEY` | Encrypts the authenticator secrets. Set it once and keep it |
| `LOG_HASH_KEY` | Key for the user hashes in the log; defaults to `JWT_SECRET` |
| `CRISIS_SUDS_THRESHOLD` | Distress rating (0–100) that shows where to get help; default 90, a clinician should choose it |
| `TEST_DATABASE_URL` | Empty database for `npm test` |

| Frontend | Purpose |
|---|---|
| `VITE_API_BASE_URL` | Empty in development (Vite proxy); the API origin in production |

In production the server that serves the website must also send its security headers. `node scripts/security-headers.mjs nginx`
in `Frontend/Frontend` prints them. `GET /health` says that the API runs, `GET /ready` that it reaches its database.

## Not available yet

Live video from the headset, the AI scene assistant outside development (recommendations
and report drafts use fixed rules, not an AI model), patient booking and payments, mood check-ins and email changes. The interface
labels each of these instead of simulating them.
