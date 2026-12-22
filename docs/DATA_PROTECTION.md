# Data protection, audit trail and retention

This page describes how MindWell protects patient records and headset data. It covers the code in this repository;
running the service in a clinic still needs the clinic's own data-protection review.

## Who can see what

Permissions are defined in one place, `Backend/src/lib/permissions.ts`:

| Permission | Role | Covers |
|---|---|---|
| `patients:read`, `progress:read`, `telemetry:read` | Therapist | A patient's profile, sessions, progress and headset events |
| `gate:manage`, `recommendations:decide`, `reports:manage`, `homework:assign` | Therapist | Clinical decisions |
| `homework:perform`, `feedback:give` | Patient | Their own homework and session feedback |
| `audit:read`, `retention:manage` | Administrator | The audit trail and the retention job, never clinical content |

A permission is only the first check. Every route that touches patient data also checks that:

- the record belongs to the caller (a patient sees only their own records), and
- a therapist still has **active access** to that patient (`services/access.ts`). When a patient removes a therapist,
  that therapist's open pages receive `access.revoked` and stop working at once.

What patients never receive: therapist notes, session goals, observations, VR details, recommendations and
unapproved report drafts. Administrators see who did what and when, but not notes, reasons or patient names (patients
appear by their patient code).

## Audit trail

Every change to clinical data, every access to a patient's record, telemetry or report, every sign-in and every
administrative action writes a row to `AuditLog`, in the same database transaction as the change itself. The row holds
the actor, their role, the action, the record, the patient, the IP address and, for overrides and decisions, the
reason.

The table is **append-only**: a database trigger rejects `UPDATE` and any `DELETE` that is not the retention job
removing rows past their retention period. Two further database checks back up the code: an AI-proposed scene
command can't be marked approved without a therapist, and a recommendation can't be decided without one.

Administrators read the trail at **Administration → Audit** (`/admin/audit`), filtered by area or person.

## Headset (telemetry) data

- **Access:** only the patient's therapist, while they have active access. Patients see their own results (distress
  ratings, stages) once the therapist shares the summary, never the raw event stream.
- **Secure sync:** the headset authenticates with a session-scoped token after a single-use pairing code. Events
  carry an optional `eventId`, so a batch sent twice after a lost connection is stored once. After the session ends,
  the headset has 15 minutes to upload events it could not send; then its token stops working. A stop request clears
  any earlier permission for higher levels.
- **On the headset:** events that could not be sent yet are kept in the app's private storage together with that
  session's token, until the server has them and for at most five hours. The files hold no name.
- **Reports** are drafted only from telemetry and the session's recorded results, never from the therapist's private
  notes, and are saved only after the therapist approves them.

## Automatic retention and deletion

A retention job runs once a day and can be started by an administrator ("Run now"). Each run is recorded.

| Data | Default | Setting | What happens |
|---|---|---|---|
| Raw headset events | 365 days after the session | `RETENTION_TELEMETRY_DAYS` | Deleted. The session keeps its results and a "telemetry deleted" date. |
| Notifications | 180 days | `RETENTION_NOTIFICATION_DAYS` | Deleted. |
| Audit entries | 2190 days (6 years), minimum 180 | `RETENTION_AUDIT_DAYS` | Deleted. |
| Expired sign-up and reset links | 7 days after expiry | `RETENTION_TOKEN_DAYS` | Deleted. |

Clinical records (sessions, results, notes, reports, homework, decisions) are **never deleted automatically**: how long
they must be kept depends on local law and the clinic's policy.

## Running more than one API instance

Live updates to therapists' pages travel through PostgreSQL `LISTEN/NOTIFY` (`services/sessionHub.ts`), so every API
instance receives every update and the API can run on several machines behind a load balancer. That connection must
not go through a transaction-mode pooler such as PgBouncer: set `MESSAGING_DATABASE_URL` to a direct connection.
Still per instance: the sign-in rate limiter and the uploads folder (use shared storage when scaling out).

## Transport

Set `NODE_ENV=production` for Secure cookies, `REQUIRE_HTTPS=true` to refuse plain HTTP, and `TRUST_PROXY` (for
example `1`) when the API runs behind a reverse proxy, so client IPs in the audit trail are correct.
