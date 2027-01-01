import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomUUID } from "node:crypto";
import { mkdir, open, readFile, readdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { log } from "../lib/logger.js";

/*
 * Private storage for the documents people upload: licences, certificates and national IDs.
 *
 * Each file is encrypted before it touches the disk, so the folder, a copy of the disk or a lost backup drive shows
 * nothing without DOCUMENT_KEY. The files are never served from the folder: only GET /therapist/documents/:id/file reads
 * them, after it has checked who is asking.
 *
 * Without DOCUMENT_KEY, development stores them readable, and production doesn't start (checkDocumentSettings).
 */
const FOLDER = "therapist-docs";
const KEY_NAME = /^therapist-docs\/[\w-]+\.(pdf|png|jpg)$/;
/** In front of every encrypted file. A PDF, PNG or JPG never starts like this, so old readable files are recognised. */
const MARK = Buffer.from("MWDOC1\n");
const NONCE = 12, TAG = 16;

export const uploadDir = () => path.resolve(process.env.UPLOAD_DIR || "uploads");
const secret = () => process.env.DOCUMENT_KEY?.trim() || null;
// "mindwell" (the old project name) must stay: with another word, nothing encrypted so far can be read.
const keyFrom = (value: string) => Buffer.from(hkdfSync("sha256", value, "mindwell", "documents", 32));

/** Called at the start: a missing or weak key should stop the start, not be noticed after a leak. */
export function checkDocumentSettings() {
  const value = secret();
  if (value && value.length < 32) throw new Error("DOCUMENT_KEY must have at least 32 characters (see .env.example)");
  if (value) return;
  if (process.env.NODE_ENV === "production") throw new Error("Documents can't be stored privately: set DOCUMENT_KEY (see .env.example)");
  log("warn", "documents.not_encrypted", { reason: "DOCUMENT_KEY is not set" });
}

// The name is part of the check, so nobody can swap one person's file for another's.
function encrypt(bytes: Buffer, storageKey: string, value: string) {
  const nonce = randomBytes(NONCE);
  const cipher = createCipheriv("aes-256-gcm", keyFrom(value), nonce).setAAD(Buffer.from(storageKey));
  const data = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([MARK, nonce, cipher.getAuthTag(), data]);
}
const isEncrypted = (stored: Buffer) => stored.subarray(0, MARK.length).equals(MARK);
function decrypt(stored: Buffer, storageKey: string) {
  const value = secret();
  if (!value) throw new Error("A document is encrypted, but DOCUMENT_KEY is not set");
  const start = MARK.length;
  try {
    const decipher = createDecipheriv("aes-256-gcm", keyFrom(value), stored.subarray(start, start + NONCE), { authTagLength: TAG })
      .setAAD(Buffer.from(storageKey)).setAuthTag(stored.subarray(start + NONCE, start + NONCE + TAG));
    return Buffer.concat([decipher.update(stored.subarray(start + NONCE + TAG)), decipher.final()]);
  } catch { throw new Error("A document can't be read: DOCUMENT_KEY is wrong or the file was changed"); }
}

/** Written under another name first, so a crash never leaves half a document. Only the server's own user may read it. */
async function write(storageKey: string, bytes: Buffer) {
  const target = path.join(uploadDir(), storageKey), unfinished = `${target}.${randomUUID()}.unfinished`;
  await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  try {
    const file = await open(unfinished, "wx", 0o600);
    try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
    await rename(unfinished, target);
  } catch (error) { await rm(unfinished, { force: true }); throw error; }
}

/** Stores a document and returns the name to find it again. */
export async function storeDocument(bytes: Buffer, extension: string) {
  const storageKey = `${FOLDER}/${randomUUID()}${extension}`;
  const value = secret();
  await write(storageKey, value ? encrypt(bytes, storageKey, value) : bytes);
  return storageKey;
}

/** The document, or null when there is no such file. Throws when it is there but can't be trusted. */
export async function readDocument(storageKey: string) {
  if (!KEY_NAME.test(storageKey)) return null;
  let stored: Buffer;
  try { stored = await readFile(path.join(uploadDir(), storageKey)); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
  return isEncrypted(stored) ? decrypt(stored, storageKey) : stored;
}

/** npm run documents:encrypt: encrypts the files from before DOCUMENT_KEY existed. Can be repeated at any time. */
export async function encryptStoredDocuments() {
  const value = secret();
  if (!value) throw new Error("Set DOCUMENT_KEY first (see .env.example)");
  checkDocumentSettings();
  const names = await readdir(path.join(uploadDir(), FOLDER)).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return []; throw error; });
  const result = { encrypted: 0, already: 0 };
  for (const name of names) {
    const storageKey = `${FOLDER}/${name}`;
    if (!KEY_NAME.test(storageKey)) continue;
    const stored = await readFile(path.join(uploadDir(), storageKey));
    if (isEncrypted(stored)) { decrypt(stored, storageKey); result.already++; continue; } // also proves that the key fits
    const sealed = encrypt(stored, storageKey, value);
    if (!decrypt(sealed, storageKey).equals(stored)) throw new Error(`${name} could not be encrypted`);
    await write(storageKey, sealed);
    result.encrypted++;
  }
  return result;
}
