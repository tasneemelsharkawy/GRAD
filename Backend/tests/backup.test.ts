/* A backup is made, restored and compared. Needs pg_dump and pg_restore (PG_BIN), and may create databases on the test server. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { live, prisma, setUp, tearDown, u } from "./helpers.js";

const { checkBackup, listBackups, makeBackup, removeOldBackups, restoreBackup, settingsFrom } = await import("../src/services/backup.js");
const databaseUrl = process.env.TEST_DATABASE_URL!;
const hasTools = spawnSync(process.env.PG_BIN ? path.join(process.env.PG_BIN, "pg_dump") : "pg_dump", ["--version"]).status === 0;
if (!hasTools && process.env.REQUIRE_BACKUP_TEST) throw new Error("pg_dump was not found: set PG_BIN");
const skip = hasTools ? false : "pg_dump was not found: set PG_BIN to test the backups";
let root = "";
const settings = () => ({ databaseUrl, directory: path.join(root, "backups"), uploads: path.join(root, "uploads"), key: "k".repeat(40), keep: 2 });
const admin = async (sql: string) => { const c = new pg.Client(databaseUrl); await c.connect(); try { return (await c.query(sql)).rows; } finally { await c.end(); } };

before(async () => {
  await setUp();
  root = await mkdtemp(path.join(tmpdir(), "mw-backup-test-"));
  await mkdir(path.join(root, "uploads", "therapist-docs"), { recursive: true });
  await writeFile(path.join(root, "uploads", "therapist-docs", "licence.pdf"), "%PDF made-up document");
  await writeFile(path.join(root, "uploads", "empty.txt"), "");
});
after(async () => { await rm(root, { recursive: true, force: true }); await tearDown(); });

test("a backup can be restored: every row, every document and the rules of the database", { skip }, async () => {
  const { id } = await live();
  await prisma.therapySession.update({ where: { id }, data: { notes: "made-up private note" } });
  const name = await makeBackup(settings());
  // What happens after the backup is not in it.
  await prisma.therapySession.update({ where: { id }, data: { notes: "changed later" } });

  const target = `mw_restore_test_${process.pid}`;
  await admin(`CREATE DATABASE "${target}" TEMPLATE template0`);
  const url = new URL(databaseUrl); url.pathname = `/${target}`;
  try {
    const result = await restoreBackup(settings(), name, { databaseUrl: url.toString(), uploads: path.join(root, "restored") });
    assert.equal(result.documents, 2); assert.ok(result.tables > 20 && result.migration);
    assert.equal(await readFile(path.join(root, "restored", "therapist-docs", "licence.pdf"), "utf8"), "%PDF made-up document");
    const restored = new pg.Client(url.toString()); await restored.connect();
    try {
      assert.equal((await restored.query(`SELECT "notes" AS n FROM "TherapySession" WHERE id = $1`, [id])).rows[0].n, "made-up private note");
      await assert.rejects(restored.query(`UPDATE "AuditLog" SET action = 'x'`), "the audit log is still protected");
    } finally { await restored.end(); }
    await assert.rejects(restoreBackup(settings(), name, { databaseUrl: url.toString(), uploads: path.join(root, "other") }), /not empty/, "nothing is ever overwritten");
  } finally { await admin(`DROP DATABASE "${target}" WITH (FORCE)`); }

  const check = await checkBackup(settings(), name);
  assert.ok(check.rows > 10);
  assert.deepEqual(await admin("SELECT datname FROM pg_database WHERE datname LIKE 'mindscene_restore_check_%'"), [], "the check cleans up");
});

test("backups are unreadable without the key, and damage is noticed", { skip }, async () => {
  const name = await makeBackup(settings(), new Date(Date.now() + 1000));
  const folder = path.join(root, "backups", name);
  const dump = path.join(folder, "database.dump.enc");
  const bytes = await readFile(dump);
  assert.ok(!bytes.includes("PGDMP") && !bytes.includes("example.com"));
  await assert.rejects(checkBackup({ ...settings(), key: "x".repeat(40) }, name), /BACKUP_KEY is wrong or the file is damaged/);
  bytes[Math.floor(bytes.length / 2)]! ^= 1; await writeFile(dump, bytes);
  await assert.rejects(checkBackup(settings(), name), /damaged/);
  assert.deepEqual(await admin("SELECT datname FROM pg_database WHERE datname LIKE 'mindscene_restore_check_%'"), []);
});

test("only the newest ones stay, other folders are never touched, and a failed backup leaves nothing", { skip }, async () => {
  await mkdir(path.join(root, "backups", "holiday-photos"));
  const newest = await makeBackup(settings(), new Date(Date.now() + 2000));
  assert.equal((await removeOldBackups(settings())).length, 1);
  assert.equal((await listBackups(settings().directory)).at(-1), newest);
  await assert.rejects(makeBackup({ ...settings(), databaseUrl: databaseUrl.replace(/\/[^/]+$/, "/does_not_exist") }, new Date(Date.now() + 3000)));
  assert.deepEqual((await readdir(settings().directory)).length, 3, "two backups and the other folder");
  assert.ok(u.doc.id);
});

test("settings that would make a useless backup are refused", () => {
  const env = { DATABASE_URL: "postgresql://x/y", BACKUP_DIR: "b", BACKUP_KEY: "k".repeat(32) };
  assert.equal(settingsFrom(env).keep, 14);
  assert.throws(() => settingsFrom({ ...env, BACKUP_KEY: "" }), /BACKUP_KEY/);
  assert.throws(() => settingsFrom({ ...env, BACKUP_KEY: "short" }), /32/);
  assert.throws(() => settingsFrom({ ...env, BACKUP_KEEP: "0" }), /BACKUP_KEEP/);
  assert.throws(() => settingsFrom({ ...env, UPLOAD_DIR: "u", BACKUP_DIR: "u/b" }), /inside/);
});
