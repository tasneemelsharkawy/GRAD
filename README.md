# MindWell

A therapist-guided mental-health platform. The website manages patients, therapists, sessions and VR scene
settings. The Unity VR application in `VR Scenes/` runs the immersive scenes on Meta Quest (aquaphobia so far), and
an AI assistant (not connected yet) will turn therapist instructions into validated scene changes.

- `Backend/`: Express 5 + Prisma 7 + PostgreSQL API (port 3000).
- `Frontend/Frontend/`: React 19 + Vite site (port 5173).
- `VR Scenes/`: Unity 6 project for Meta Quest with the VR scenes ([how to open it](VR%20Scenes/README.md)).
- `docs/`: [API reference](docs/API.md), [Unity VR integration](docs/VR_INTEGRATION.md), [AI scene assistant](docs/AI_ASSISTANT.md).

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

1. **Patient:** sign up at `/sign-up`, choose Patient and finish the steps. Email sending isn't configured yet, so the
   backend terminal prints the verification link; open it, then sign in. Your dashboard shows your 9-digit patient code.
2. **Therapist:** sign up as Therapist (second browser or private window), verify, sign in, open **Verification**,
   add your professional details, upload a license or degree certificate (PDF/PNG/JPG) and submit.
3. **Administrator:** sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD`, open the therapist and approve.
4. **Therapist:** add the patient with their code. **Patient:** accept the request under Therapists.
5. **Therapist:** create a session, choose Aquaphobia or Acrophobia and its starting settings, confirm the safety
   checklist, start, and record the results. Share the summary to show it on the patient's dashboard.

The VR panel can create a pairing code for the future Unity app. Until a VR app connects, it stays "Waiting" or
"Not connected". See `docs/VR_INTEGRATION.md` to test the VR API with any HTTP client.

## Tests

```bash
cd Backend
# TEST_DATABASE_URL must point to an EMPTY database: the tests wipe it.
TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/mindwell_test npm test
npm run typecheck

cd ../Frontend/Frontend
npm run build             # type-check + production build
```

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
| `FRONTEND_URL` | Used in email links |
| `UPLOAD_DIR` | Where verification documents are stored |
| `AI_PROVIDER` | Empty until an AI provider is implemented |
| `TEST_DATABASE_URL` | Empty database for `npm test` |

| Frontend | Purpose |
|---|---|
| `VITE_API_BASE_URL` | Empty in development (Vite proxy); the API origin in production |

## Not available yet

Email delivery (links are printed in development), VR scenes for phobias other than aquaphobia, live video from the headset, the AI
scene assistant, patient booking and payments, mood check-ins, language settings and email changes. The interface
labels each of these instead of simulating them.
