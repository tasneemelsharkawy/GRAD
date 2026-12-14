# AERIA

- `Backend/`: Express + Prisma (PostgreSQL) auth API on port 3000.
- `Frontend/Frontend/`: React + Vite site on port 5173.

## Running both locally

You need Node.js 20+ and a PostgreSQL database.

**1. Backend**

```bash
cd Backend
cp .env.example .env      # then fill in DATABASE_URL, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD
npm install
npm run db:generate       # generates the Prisma client into src/generated/prisma
npm run db:migrate        # creates the tables
npm run db:seed           # optional: creates the admin account
npm run dev               # http://localhost:3000
```

**2. Frontend** (in a second terminal)

```bash
cd Frontend/Frontend
cp .env.example .env      # defaults are fine for local development
npm install
npm run dev               # http://localhost:5173
```

The Vite dev server forwards `/api` to the backend, so no extra setup is needed.

## Trying the sign-up flow

1. Open http://localhost:5173/sign-up, enter an email and password, choose a role and finish the profile steps.
2. Email sending isn't set up yet. The backend terminal prints a line like
   `[dev email] Email verification link for you@example.com: http://localhost:5173/verify-email?token=…`.
   Open that link to activate the account.
3. Sign in at http://localhost:5173/sign-in.

**Forgot password** works the same way: the reset link is printed in the backend terminal.

The backend only stores email, password, name and role. The other profile answers (gender, date of birth, interests, VR headset, clinic, uploaded documents) are kept in the browser until endpoints for them exist.
