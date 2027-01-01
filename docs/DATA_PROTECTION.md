# Data protection, audit trail and retention

This page describes how MindScene protects patient records and headset data. It covers the code in this repository;
running the service in a clinic still needs the clinic's own data-protection review.

## Who can see what

Permissions are defined in one place, `Backend/src/lib/permissions.ts`:

| Permission | Role | Covers |
|---|---|---|
| `patients:read`, `progress:read`, `telemetry:read` | Therapist | A patient's profile, sessions, progress and headset events |
| `gate:manage`, `recommendations:decide`, `reports:manage`, `homework:assign` | Therapist | Clinical decisions |
| `homework:perform`, `feedback:give` | Patient | Their own homework and session feedback |
| `data:own` | Patient | Taking a copy of their own data and sending requests about it |
| `therapists:manage`, `data-requests:handle` | Administrator | Licences and suspension of therapists, and answering patients' requests (by patient code) |
| `audit:read`, `retention:manage`, `flags:manage`, `two-factor:reset` | Administrator | The audit trail, the retention job, the feature switches and letting somebody back in who lost their phone, never clinical content |
| `sessions:kill`, `headset:revoke` | Therapist, administrator | Emergency stop and blocking a headset |
| `consent:withdraw` | Patient, therapist | Ends a session at once |
| `two-factor:use` | Therapist, administrator | Second step when signing in |

A permission is only the first check. Every route that touches patient data also checks that:

- the record belongs to the caller (a patient sees only their own records), and
- a therapist still has **active access** to that patient (`services/access.ts`). When a patient removes a therapist,
  or a therapist removes a patient, a running session ends first and its headset goes to the calm state. Then the therapist's open
  pages receive `access.revoked` and stop working at once.

What patients never receive: therapist notes, session goals, observations, VR details, recommendations and
unapproved report drafts. Administrators see who did what and when, but not notes, reasons or patient names (patients
appear by their patient code).

The **fear profile** and the scene suggestions are visible only to the therapist who wrote them, while they have active
access. The audit log records that a profile was saved, not what it says.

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
  session's token, until the server has them and for at most five hours. The files hold no name, but they are not encrypted by the app.
- **No other session files on the headset.** The session log and the ratings are no longer written there. The app asks for no
  participant code and no free text. How much in control the patient felt and what was hardest go to the server with the last rating.
  Files that earlier versions left are deleted when the app starts, seven days after their last change. **Copy what a study
  still needs before you install the new version.** In the Unity Editor the files are still written, for developers, and also kept seven days.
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
| Session files of earlier app versions on a headset | 7 days after the last change | in the app (`LocalRecords.cs`) | Deleted when the app starts. |

Clinical records (sessions, results, notes, reports, homework, decisions) are **never deleted automatically**: how long
they must be kept depends on local law and the clinic's policy.

### Why these periods

**Status: needs a lawyer. Not reviewed.** The reasons below are the developers' own. We found no Egyptian rule that names a
period for this kind of data. A lawyer and the clinic must confirm the periods before real patients use the service. The
questions to send them are below, with a table for the answers.

**Raw headset events: 365 days.**
- *Clinical reason:* a course of exposure therapy and its follow-up usually fit into a year. In that time the therapist may
  want to look at a single session again. After it, the results, the report and the homework say what matters.
- *Legal reason:* health data, including data about mental health, is sensitive under Egypt's Personal Data Protection Law
  (Law 151 of 2020). As lawyers summarise its executive regulations of late 2025, data must be erased once its purpose is
  fulfilled, unless a law asks for more ([CMS](https://cms.law/en/are/legal-updates/egypt-s-pdpl-executive-regulations-issued-one-year-compliance-countdown-begins),
  [DLA Piper](https://www.dlapiperdataprotection.com/guide.pdf?c=EG)). The events are the most detailed data MindScene
  has, so they go first. The law gives organisations one year from the regulations to comply, a year that has now
  about run out: check this first.

**Audit entries: 6 years (2190 days).**
- *Clinical reason:* a complaint can come years after a treatment. Then it must be clear who raised a level, who used the
  emergency stop and which rules were in force.
- *Legal reason:* we found no period in Egyptian law. Six years is borrowed from the United States, where HIPAA asks for
  security documentation to be kept that long ([45 CFR 164.316(b)(2)(i)](https://www.law.cornell.edu/cfr/text/45/164.316)).
  HIPAA doesn't apply in Egypt, and it doesn't clearly say that audit logs belong to that documentation. It is a benchmark,
  not an obligation.

### Questions for the clinic's lawyer

Until every row has a decision and a name, the periods are a guess. Changing a period needs no new code, only the setting in
the table above. The other answers may need work, so ask early.

| # | Question | What MindScene does now | Decision | Lawyer, date |
|---|---|---|---|---|
| 1 | How long may the raw headset events be kept? | 365 days after the session | | |
| 2 | How long must or may the audit log be kept? | 6 years | | |
| 3 | How long must clinical records be kept in Egypt? Is it longer for children? | Never deleted by themselves | | |
| 4 | What must be deleted when a patient withdraws consent or asks for it, and how fast? | Withdrawing consent in a session ends that session. On request an administrator deletes everything about the patient; the answer is due after 6 working days |  | |
| 5 | May an audit entry about a deleted patient stay? | It stays, with a number (id) instead of a name or code. The register keeps the patient code and the answer | | |
| 6 | Deleted data stays in the backups for up to 14 days, longer in copies kept elsewhere. Is that acceptable? | See [BACKUPS.md](BACKUPS.md) | | |
| 7 | May the data, the backups and the emails be stored or sent outside Egypt? Which licence or permit is needed? | Depends on the hosting and the mail provider the clinic chooses | | |
| 8 | Is a contract needed with the hosting company and the mail provider? | None exists | | |
| 9 | Are the texts at `/privacy` and `/terms` correct and complete in both languages? What belongs in the brackets? | Drafts by the developers | | |
| 10 | Does a ticked box on the website count as the written, explicit consent that health data needs? | A box of its own; version, language and time are stored | | |
| 11 | From which age may somebody agree themselves, and how does a guardian agree? | Nobody under 18 can create an account, and there is no way for a guardian yet. Accounts from before this check aren't checked again | | |
| 12 | Google (typefaces), OpenStreetMap and Komoot (map search) receive IP addresses. Is naming them in the policy enough? | Named in the policy | | |

The same rows can go to the data protection officer. Whoever signs row 1 and 2 also signs the settings of the live server.

### Who owns the retention job

| Role | Responsible for | Name |
|---|---|---|
| Data protection officer of the clinic | The periods, and proof that they are right | *to be named* |
| Administrator of the service | That the job runs: **Administration → Audit** shows the last run. Look once a month. | *to be named* |
| Developers | That the job deletes the right things (`services/retention.ts`, tested in `tests/clinical.test.ts`) | the team |

The job runs once a day by itself. A failed run writes an error to the log and is tried again the next day.

## Terms, privacy policy and consent

**Status: drafts. No lawyer has approved them.** The texts are in `Frontend/Frontend/src/legal` (`privacy.json`, `terms.json`), in
English and Arabic, and open at `/privacy` and `/terms` without signing in. Facts that only the clinic or its lawyer knows stand
in [square brackets] and are highlighted on the page.

- **What people agree to.** Terms, privacy policy and, for patients, the use of their health data. Each has its own box, and none
  is ticked beforehand. Without them the server creates no account.
- **What is stored.** The table `Consent`: who, what, which version, which language, when. Agreeing also goes into the audit trail.
- **Older accounts.** They ticked boxes when there was no text to read. The website asks them the next time they sign in and shows
  nothing else until they agree. This is a step on the website: the API itself doesn't refuse an older account.
- **This isn't the consent to the treatment.** The therapist still gets that in writing before the first VR session.

**To change a text:** change both languages. If the meaning changes, raise `LEGAL_VERSION` in `Frontend/Frontend/src/legal/version.ts` and
`Backend/src/services/consent.ts`: everybody is then asked again. `consent.test.ts` fails until its fingerprint is updated too.

**When the lawyer has approved:** fill every bracket and give a version without `-draft`. The draft notices then disappear, and
everybody who agreed to the draft is asked again. A test refuses a final version that still has brackets.

## Patients' requests about their data

Patients find this under **Settings → Your data** (`/patient/data`), administrators under **Administration → Data requests**.

- **A copy.** The patient enters their password and downloads one JSON file: profile, consents, therapists, sessions with results
  and headset events, exercises, notifications, messages and who opened their record. What the therapist wrote (notes, goals,
  observations, fear profile, recommendations, reports) is named in the file as missing. They can ask for it, and a person decides.
- **Requests.** Copy of the rest, correction, deletion, restriction or objection. The register keeps the kind, the patient code, what
  they wrote, the day by which an answer is due (6 working days, Friday and Saturday don't count, public holidays aren't known) and the
  answer. A request that comes by email or phone is entered by an administrator.
- **Restriction and correction are done by hand.** MindScene has no switch that freezes a record. Write in the answer what was done.
- **Deletion.** An administrator confirms it with their password and an answer. It removes the account, sessions, headset events,
  reports, notes, exercises, fear profiles, recommendations, flags, messages, and the notifications of therapists that name the
  patient. It can't be undone, and it is refused during a session and for 15 minutes afterwards. The patient is told by email.
  **What stays:** the audit entries (ids, no name, for `RETENTION_AUDIT_DAYS`), the request itself, and the backups until they are
  replaced. After restoring a backup, delete the patients again whose deletion requests were completed since it was made.
- **Before the first deletion**, get the lawyer's answers to questions 3 to 5 above. MindScene doesn't know which records the law makes a clinic keep.
- **Therapists** still write to the Support page; there is no export or deletion for them.

## Therapists: licence and suspension

- **A licence is required.** A degree certificate no longer counts. When approving, the administrator enters the last day that the
  document shows, or says that it shows none. A therapist who must work under supervision can name the supervisor; the
  administrator checks this, the server doesn't require it.
- **When it runs out.** Therapist and administrators are told 30 days before. From the day after, the therapist can't take on
  patients, plan or start sessions, or give homework. A running session can be eased, ended and written up. They upload the new
  licence under Verification (from 60 days before), and an administrator enters its date.
- **Approved before this rule.** They keep working. Their page says "Not checked yet", and they can upload a licence. Look through
  **Administration → Verification → Approved** once.
- **Suspension.** On the therapist's page, with a reason and the administrator's own password. The therapist is signed out everywhere, running
  sessions end with the headset in its calm state, planned ones are cancelled, and the patients are told without the reason.
  Lifting it gives the access back; cancelled sessions stay cancelled.

## Running more than one API instance

Live updates to therapists' pages travel through PostgreSQL `LISTEN/NOTIFY` (`services/sessionHub.ts`), so every API
instance receives every update and the API can run on several machines behind a load balancer. That connection must
not go through a transaction-mode pooler such as PgBouncer: set `MESSAGING_DATABASE_URL` to a direct connection.
Still per instance: the request limits, which are counted in memory (with three instances somebody gets up to three times as many
tries), and the uploads folder (use shared storage when scaling out).

## Logs of the server

Each request writes one line of JSON: request id, route, status, duration, and the user as a hash (`LOG_HASH_KEY`), never a
name, an email, an address with ids in it, or any content. The hash lets you follow one user's problem without knowing who
it is. Lines with `"alert":true` need a person: a session whose therapist has been gone for more than 30 seconds, or a
change the headset hasn't answered for as long. Point the alerts of your log service at that field.

## Uploaded documents
Therapists upload licences, certificates and national IDs. They are stored privately:

- **Encrypted on the disk** (AES-256-GCM, key `DOCUMENT_KEY`), so the folder or a copy of the disk shows nothing. A file that was
  changed, or put in the place of another one, isn't opened.
- **Not on the web.** The only way to a file is `GET /api/therapist/documents/:id/file`, for the therapist who uploaded it and
  for administrators. Each look by an administrator goes into the audit trail. The browser is told not to keep a copy.
- Production doesn't start without `DOCUMENT_KEY`. Development does, and then stores the files readable, with a warning.

**Files from before.** They still open. Set `DOCUMENT_KEY`, make a backup, then run `npm run documents:encrypt` in `Backend`
once. Backups made earlier hold the readable files (inside the encrypted backup).

**What remains:** somebody who controls the running server also has the key. Changing `DOCUMENT_KEY` isn't supported yet: the
old files would no longer open. A document that a therapist removes is hidden, but its file is kept.

## Signing in with a second step

Therapists and administrators use an authenticator app on top of the password. In production it is required
(`REQUIRE_TWO_FACTOR`), because their accounts open patient records. The secret is stored encrypted (`TWO_FACTOR_KEY`), the
ten recovery codes only as hashes.

**Recovery codes.** There are ten, and each works once. New ones can be made at any time under **Settings → Two-step sign-in**
with the password and a code; the old ones stop working at once. Make new ones when few are left or somebody may have seen them.

**Wrong codes.** After five wrong codes in 15 minutes the account must wait until the 15 minutes are over, then it can try again.
There is no permanent lock, on purpose: otherwise anybody who knows a password could lock a therapist out for good, perhaps
during a session. Pages that are already signed in keep working.

**Phone and codes both lost.** There is no way to do this alone, and no email can do it: whoever has the mailbox can already reset the
password, and would then have both steps.
1. The person calls another administrator.
2. The administrator **calls back on a number the clinic already has**, or sees them in person.
3. The administrator opens **Administration → Settings**, and enters the person's email, the reason and how they checked, and
   their own password.
4. Two-step sign-in is off, all their sessions end, and they are told in MindScene and by email. It is in the audit log.
5. They sign in with the password and set it up again. In production they can do nothing else before that.

Between steps 4 and 5 the password alone is enough to start step 5, so do it while still on the phone.
Nobody can reset their own. **Have at least two administrators.** With only one, somebody with access to the server runs
`npm run two-factor:reset -- <email> "<reason>"` in `Backend`.

## Emails

MindScene sends five: confirm the address, reset the password, "your two-step sign-in was reset", "your account is paused" (therapists) and "your account was deleted". They say nothing about
therapy and don't repeat a name. The links work once: 24 hours for the address, one hour for the password. If an email gets lost, the
person can ask for a new link; the older one then stops working. A failed email is a log line with `"alert":true`, without the address.
The mail provider sees the address and that the person has a MindScene account. For a patient that alone is sensitive.

## Transport

The API and the website send headers that tell the browser to refuse foreign scripts, frames and unencrypted connections.
The website's own headers come from the program that serves its files. `node scripts/security-headers.mjs nginx` in
`Frontend/Frontend` prints them ready to use.

Set `NODE_ENV=production` for Secure cookies, `REQUIRE_HTTPS=true` to refuse plain HTTP, and `TRUST_PROXY` (for
example `1`) when the API runs behind a reverse proxy, so client IPs in the audit trail are correct.
