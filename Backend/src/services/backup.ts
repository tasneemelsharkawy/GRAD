import { spawn } from "node:child_process";
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdir, mkdtemp, open, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import pg from "pg";

/*
 * Backups of the clinical records: the database and the uploaded documents, encrypted, in one folder per backup.
 *
 * A backup that was never restored is only a hope. checkBackup() therefore restores it into an empty database of its
 * own, counts every row and compares every file, and removes that database again. docs/BACKUPS.md explains the routine.
 *
 * Uses pg_dump and pg_restore, the tools of PostgreSQL itself (PG_BIN when they are not on the PATH).
 */
export type BackupSettings = { databaseUrl: string; directory: string; key: string; uploads: string; keep: number };
type Manifest = { version: 1; createdAt: string; migration: string | null; rows: Record<string, number>; files: { name: string; bytes: number; sha256: string }[] };

const NAME = /^mindwell-\d{8}T\d{6}Z$/;
const DUMP = "database.dump";

export function settingsFrom(env: NodeJS.ProcessEnv): BackupSettings {
  const missing = ["DATABASE_URL", "BACKUP_DIR", "BACKUP_KEY"].filter((n) => !env[n]?.trim());
  if (missing.length) throw new Error(`Set ${missing.join(", ")} (see docs/BACKUPS.md)`);
  if (env.BACKUP_KEY!.length < 32) throw new Error("BACKUP_KEY must have at least 32 characters");
  const keep = Number(env.BACKUP_KEEP || 14);
  if (!Number.isInteger(keep) || keep < 1) throw new Error("BACKUP_KEEP must be a whole number from 1");
  const directory = path.resolve(env.BACKUP_DIR!), uploads = path.resolve(env.UPLOAD_DIR || "uploads");
  if (directory === uploads || directory.startsWith(uploads + path.sep)) throw new Error("BACKUP_DIR must not be inside UPLOAD_DIR");
  return { databaseUrl: env.DATABASE_URL!, directory, key: env.BACKUP_KEY!, uploads, keep };
}

/* ---- encryption: AES-256-GCM, a new nonce per file. The file's name is part of the check, so files can't be swapped. ---- */
// "mindwell" (the old project name) must stay: with another word, nothing encrypted so far can be read.
const keyOf = (key: string) => Buffer.from(hkdfSync("sha256", key, "mindwell", "backup", 32));
async function encryptFile(from: string, to: string, key: string, name: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyOf(key), iv).setAAD(Buffer.from(name));
  await mkdir(path.dirname(to), { recursive: true });
  const out = createWriteStream(to, { mode: 0o600 });
  out.write(iv);
  await pipeline(createReadStream(from), cipher, out);
  const file = await open(to, "a");
  try { await file.write(cipher.getAuthTag()); await file.sync(); } finally { await file.close(); }
}
/** Writes the readable file. Throws when the key is wrong or a single byte was changed; then the output must not be used. */
async function decryptFile(from: string, to: string, key: string, name: string) {
  const { size } = await stat(from);
  if (size < 28) throw new Error(`${name} is damaged: too short`);
  const file = await open(from, "r");
  const iv = Buffer.alloc(12), tag = Buffer.alloc(16);
  try { await file.read(iv, 0, 12, 0); await file.read(tag, 0, 16, size - 16); } finally { await file.close(); }
  const decipher = createDecipheriv("aes-256-gcm", keyOf(key), iv).setAAD(Buffer.from(name)).setAuthTag(tag);
  await mkdir(path.dirname(to), { recursive: true });
  try {
    if (size === 28) { decipher.final(); await writeFile(to, "", { mode: 0o600 }); }
    else await pipeline(createReadStream(from, { start: 12, end: size - 17 }), decipher, createWriteStream(to, { mode: 0o600 }));
  } catch { throw new Error(`${name} can't be read: BACKUP_KEY is wrong or the file is damaged`); }
}
async function sha256(file: string) { const hash = createHash("sha256"); await pipeline(createReadStream(file), hash); return hash.digest("hex"); }

/* ---- PostgreSQL ---- */
/** The password goes through the environment: arguments are visible to everybody on the computer. */
function tool(name: "pg_dump" | "pg_restore", databaseUrl: string, args: string[]) {
  const url = new URL(databaseUrl);
  const env = {
    ...process.env, PGHOST: url.hostname, PGPORT: url.port || "5432", PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    ...(url.searchParams.get("sslmode") ? { PGSSLMODE: url.searchParams.get("sslmode")! } : {}),
  };
  const command = process.env.PG_BIN ? path.join(process.env.PG_BIN, name) : name;
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { env, stdio: ["ignore", "ignore", "pipe"] });
    let errors = "";
    child.stderr.on("data", (d) => { errors = (errors + d).slice(-2000); });
    child.on("error", () => reject(new Error(`${name} was not found. Install the PostgreSQL client tools, or set PG_BIN to their folder.`)));
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`${name} failed: ${errors.trim()}`))));
  });
}
async function withClient<T>(url: string, work: (client: pg.Client) => Promise<T>) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try { return await work(client); } finally { await client.end(); }
}
const quoted = (name: string) => `"${name.replace(/"/g, '""')}"`;
async function countRows(client: pg.Client) {
  const { rows } = await client.query<{ name: string }>("SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY 1");
  const counts: Record<string, number> = {};
  for (const { name } of rows) counts[name] = Number((await client.query(`SELECT count(*) AS n FROM ${quoted(name)}`)).rows[0].n);
  return counts;
}
const withDatabase = (url: string, name: string) => { const u = new URL(url); u.pathname = `/${name}`; return u.toString(); };

async function filesIn(directory: string, prefix = ""): Promise<string[]> {
  if (!existsSync(directory)) return [];
  const entries = await readdir(directory, { withFileTypes: true });
  return (await Promise.all(entries.map((e) => (e.isDirectory() ? filesIn(path.join(directory, e.name), `${prefix}${e.name}/`) : e.isFile() ? [`${prefix}${e.name}`] : [])))).flat().sort();
}
export const listBackups = async (directory: string) => (existsSync(directory) ? (await readdir(directory)).filter((n) => NAME.test(n)).sort() : []);

async function withWorkFolder<T>(work: (folder: string) => Promise<T>) {
  const folder = await mkdtemp(path.join(tmpdir(), "mindscene-backup-"));
  try { return await work(folder); } finally { await rm(folder, { recursive: true, force: true }); } // it held readable records
}

/** Makes a backup and returns its name. A folder gets its final name only when it is complete. */
export async function makeBackup(s: BackupSettings, now = new Date()) {
  const name = `mindwell-${now.toISOString().replace(/[-:]|\.\d+/g, "")}`;
  const target = path.join(s.directory, name), unfinished = `${target}.unfinished`;
  if (existsSync(target)) throw new Error(`${name} exists already`);
  await mkdir(unfinished, { recursive: true });
  try {
    await withWorkFolder(async (work) => {
      const manifest: Manifest = { version: 1, createdAt: now.toISOString(), migration: null, rows: {}, files: [] };
      // The rows are counted in the same snapshot that is saved, so the numbers match although people keep working.
      await withClient(s.databaseUrl, async (client) => {
        await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
        const snapshot = (await client.query("SELECT pg_export_snapshot() AS id")).rows[0].id as string;
        manifest.rows = await countRows(client);
        if ("_prisma_migrations" in manifest.rows) manifest.migration = (await client.query("SELECT migration_name AS name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT 1")).rows[0]?.name ?? null;
        await tool("pg_dump", s.databaseUrl, ["--format=custom", "--no-owner", "--no-privileges", "--schema=public", `--snapshot=${snapshot}`, `--file=${path.join(work, DUMP)}`]);
      });
      // Documents are never changed after the upload, so copying them after the database misses none that it mentions.
      const add = async (file: string, stored: string) => {
        manifest.files.push({ name: stored, bytes: (await stat(file)).size, sha256: await sha256(file) });
        await encryptFile(file, path.join(unfinished, `${stored}.enc`), s.key, stored);
      };
      await add(path.join(work, DUMP), DUMP);
      for (const file of await filesIn(s.uploads)) await add(path.join(s.uploads, file), `uploads/${file}`);
      await writeFile(path.join(work, "manifest.json"), JSON.stringify(manifest));
      await encryptFile(path.join(work, "manifest.json"), path.join(unfinished, "manifest.json.enc"), s.key, "manifest.json");
    });
    await rename(unfinished, target);
  } catch (error) { await rm(unfinished, { recursive: true, force: true }); throw error; }
  return name;
}

/** Removes the oldest ones beyond the number to keep. Only folders with a backup's name are touched. */
export async function removeOldBackups(s: BackupSettings) {
  const old = (await listBackups(s.directory)).slice(0, -s.keep);
  for (const name of old) await rm(path.join(s.directory, name), { recursive: true });
  return old;
}

/**
 * Restores into a database that must be empty and a folder that must be empty, then compares every number and file.
 * It never overwrites anything: replacing the real database is a decision for a person (docs/BACKUPS.md).
 */
export async function restoreBackup(s: Pick<BackupSettings, "directory" | "key">, name: string, target: { databaseUrl: string; uploads: string }) {
  if (!NAME.test(name)) throw new Error("That is not the name of a backup");
  const source = path.join(s.directory, name);
  if (!existsSync(source)) throw new Error(`${name} was not found`);
  if ((await filesIn(target.uploads)).length) throw new Error("The folder for the documents is not empty");
  const tables = await withClient(target.databaseUrl, async (c) => Number((await c.query("SELECT count(*) AS n FROM pg_tables WHERE schemaname = 'public'")).rows[0].n));
  if (tables) throw new Error("The database is not empty");
  return withWorkFolder(async (work) => {
    await decryptFile(path.join(source, "manifest.json.enc"), path.join(work, "manifest.json"), s.key, "manifest.json");
    const manifest = JSON.parse(await readFile(path.join(work, "manifest.json"), "utf8")) as Manifest;
    for (const file of manifest.files) {
      const root = file.name === DUMP ? work : path.resolve(target.uploads);
      const to = path.resolve(root, file.name === DUMP ? DUMP : file.name.slice("uploads/".length));
      if (!to.startsWith(root + path.sep)) throw new Error("The backup names a file outside its folder");
      await decryptFile(path.join(source, `${file.name}.enc`), to, s.key, file.name);
      if ((await sha256(to)) !== file.sha256) throw new Error(`${file.name} differs from the original`);
    }
    // A new database already has the schema "public", which the dump would create again.
    await withClient(target.databaseUrl, (c) => c.query("DROP SCHEMA IF EXISTS public"));
    await tool("pg_restore", target.databaseUrl, ["--exit-on-error", "--single-transaction", "--no-owner", "--no-privileges", `--dbname=${new URL(target.databaseUrl).pathname.slice(1)}`, path.join(work, DUMP)]);
    const rows = await withClient(target.databaseUrl, countRows);
    const different = [...new Set([...Object.keys(rows), ...Object.keys(manifest.rows)])].filter((t) => rows[t] !== manifest.rows[t]);
    if (different.length) throw new Error(`These tables have another number of rows than when they were saved: ${different.join(", ")}`);
    return { createdAt: manifest.createdAt, migration: manifest.migration, tables: Object.keys(rows).length, rows: Object.values(rows).reduce((a, b) => a + b, 0), documents: manifest.files.length - 1 };
  });
}

/** Proves that a backup can be restored, without touching the real database: restores it next to it and removes it again. */
export async function checkBackup(s: BackupSettings, name: string) {
  const temporary = `mindscene_restore_check_${randomBytes(6).toString("hex")}`;
  await withClient(s.databaseUrl, (c) => c.query(`CREATE DATABASE ${quoted(temporary)} TEMPLATE template0`));
  try { return await withWorkFolder((folder) => restoreBackup(s, name, { databaseUrl: withDatabase(s.databaseUrl, temporary), uploads: path.join(folder, "uploads") })); }
  finally { await withClient(s.databaseUrl, (c) => c.query(`DROP DATABASE IF EXISTS ${quoted(temporary)} WITH (FORCE)`)); }
}
