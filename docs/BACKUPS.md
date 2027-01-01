# Backups

A clinic can't lose its records. This page says how a backup is made, how we know that it works, and what to do on the day
it is needed.

**Status:** the commands exist and are tested (`Backend/tests/backup.test.ts` makes a backup, restores it and compares it).
**Nobody has set up the daily run, the second place and the keys for a real clinic yet.** Until that is done, there is no backup.

## What is saved
- The **database**, with `pg_dump`, the tool of PostgreSQL itself: every table, and also the rule that protects the audit log.
- The **documents** that therapists uploaded (`UPLOAD_DIR`).

Not saved, on purpose: the settings and keys in `.env`. A backup next to its own key is a safe with the key in the door.

Everything is encrypted (AES-256-GCM) before it is written to the backup folder. Without `BACKUP_KEY` nobody can read it, and if a
single byte changes, the restore refuses it.

## Set up once
1. Choose `BACKUP_DIR` on **another disk or computer**. A backup next to the original burns with it.
2. Make a key and put it in `BACKUP_KEY`:
   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```
3. Keep `BACKUP_KEY`, `DOCUMENT_KEY`, `TWO_FACTOR_KEY` and `JWT_SECRET` in a password manager that two people can open. Lose `BACKUP_KEY` and all
   backups are worthless. Lose `DOCUMENT_KEY` and the uploaded documents can't be opened, not even from a backup: they are
   saved as they lie on the disk, encrypted. Lose `TWO_FACTOR_KEY` (or `JWT_SECRET`, if the first isn't set) and everybody has to set up two-step
   sign-in again.
4. The computer needs `pg_dump` and `pg_restore`, at least as new as the server. If they aren't found, set `PG_BIN` to their folder.
5. The database user needs the right to create databases (`ALTER ROLE … CREATEDB`), because the check restores into a new one.
   `DATABASE_URL` must be a direct connection, not a pooler like PgBouncer.

## Every day
```powershell
npm run backup
```
It makes a backup, **restores it into a temporary database, counts the rows of every table and compares every document**,
removes the temporary database, and only then deletes the oldest backups beyond `BACKUP_KEEP` (14). People can keep working.

Let the computer do it: Task Scheduler on Windows, `cron` on Linux, for example at 3 in the morning. The command ends with an
error code and a log line with `"alert":true` when anything fails. **Connect that to an email or a phone:** a backup that has silently
failed for months is the usual way to lose data. Watch also that a line `backup.done` arrives every day.

For the time of the backup and the check, a readable copy lies in the computer's temporary folder. Use a computer with an encrypted disk.

With one run a day, up to **24 hours of work can be lost**. If that is too much for the clinic, run it more often, or use
PostgreSQL's continuous archiving (many hosting companies offer it as "point-in-time recovery").

## Every month
1. `npm run backup:check` proves the newest backup again, from where it really lies.
2. Copy one to a place the server can't reach, such as an external disk in a safe. A thief or a virus that takes over the
   server can also delete the folder it writes to.

## The day you need it
1. Stop the API, so that nothing new is written.
2. **Don't delete the damaged database.** Rename it. You may need it.
3. Create an empty database and an empty folder. The command refuses anything that isn't empty, so it can't overwrite records.
4. Restore:
   ```powershell
   $env:RESTORE_DATABASE_URL = "postgresql://user:pass@localhost:5432/mindscene_restored"
   $env:RESTORE_UPLOAD_DIR = "D:\mindscene\uploads"
   npm run backup:restore mindwell-20260101T030000Z
   ```
   The command prints the backup's time and its last migration.
5. Point `DATABASE_URL` and `UPLOAD_DIR` to the restored ones, run `npx prisma migrate deploy` in `Backend`, start the API and sign in.
6. Everything after the backup's time is missing: sessions, notes, and also **consents that were withdrawn and accesses that were
   removed**. Ask the therapists, and correct those first. If the retention job had deleted something since, it deletes it again
   on its next run.

Practise this once before real patients use the service, and write down who did it and how long it took:

| Date | Who | Backup | Minutes | Worked? |
|---|---|---|---|---|
| | | | | |

## Backups and deleted data
What is deleted in MindScene stays in the backups until they are removed: 14 days with one backup a day. Copies in the safe stay
until somebody destroys them. The clinic's lawyer should know this ([DATA_PROTECTION.md](DATA_PROTECTION.md)).
