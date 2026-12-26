/* Uploaded documents: unreadable on the disk, readable only for their owner and an administrator. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { base, call, ok, prisma, setUp, tearDown, u } from "./helpers.js";

const { checkDocumentSettings, encryptStoredDocuments, readDocument, storeDocument, uploadDir } = await import("../src/services/documentStore.js");
const PDF = Buffer.from("%PDF-1.4 national ID of a made-up person");
const folder = () => path.join(uploadDir(), "therapist-docs");
const onDisk = (storageKey: string) => path.join(uploadDir(), storageKey);
const key = process.env.DOCUMENT_KEY!;

before(async () => { await rm(uploadDir(), { recursive: true, force: true }); await setUp(); await prisma.therapistProfile.update({ where: { userId: u.doc.id }, data: { verificationStatus: "INCOMPLETE" } }); });
after(async () => { process.env.DOCUMENT_KEY = key; await rm(uploadDir(), { recursive: true, force: true }); await tearDown(); });

test("an upload is encrypted on the disk, and only its owner and an administrator can open it", async () => {
  const { document } = ok(await call("POST", "/api/therapist/documents", { as: u.doc, body: { documentType: "NATIONAL_ID", fileName: "id.pdf", mimeType: "application/pdf", data: PDF.toString("base64") } }), 201);
  const { storageKey } = await prisma.therapistDocument.findUniqueOrThrow({ where: { id: document.id } });
  const stored = await readFile(onDisk(storageKey));
  assert.ok(!stored.includes("%PDF") && !stored.includes("made-up"), "nothing readable is stored");
  assert.ok((await readdir(folder())).every((name) => !name.endsWith(".unfinished")));
  if (process.platform !== "win32") assert.equal((await stat(onDisk(storageKey))).mode & 0o077, 0, "other users of the computer can't open it");

  const file = `/api/therapist/documents/${document.id}/file`;
  for (const who of [u.doc, u.admin]) {
    const answer = await fetch(base + file, { headers: { Cookie: who.cookie } });
    assert.equal(answer.status, 200); assert.deepEqual(Buffer.from(await answer.arrayBuffer()), PDF);
    assert.equal(answer.headers.get("cache-control"), "private, no-store");
  }
  assert.equal((await call("GET", file, { as: u.otherDoc })).status, 404);
  assert.equal((await call("GET", file, { as: u.pat })).status, 403);
  assert.equal((await call("GET", file)).status, 401);
  for (const address of [`/uploads/${storageKey}`, `/${storageKey}`, `/api/${storageKey}`]) assert.equal((await call("GET", address, { as: u.admin })).status, 404, "the folder is not on the web");
  assert.equal(await prisma.auditLog.count({ where: { action: "document.viewed", entityId: document.id } }), 1, "an administrator's look is logged");
});

test("a changed, swapped or foreign file is refused, and never shown", async () => {
  const [one, two] = [await storeDocument(PDF, ".pdf"), await storeDocument(Buffer.from("%PDF other"), ".pdf")];
  const bytes = await readFile(onDisk(one));
  await writeFile(onDisk(two), bytes);
  await assert.rejects(readDocument(two), /changed/, "one person's file in the place of another's");
  for (const at of [8, 25, bytes.length - 1]) { const bad = Buffer.from(bytes); bad[at]! ^= 1; await writeFile(onDisk(one), bad); await assert.rejects(readDocument(one), /changed/); }
  await writeFile(onDisk(one), bytes.subarray(0, 12)); await assert.rejects(readDocument(one), /changed/);
  await writeFile(onDisk(one), bytes); assert.deepEqual(await readDocument(one), PDF);
  process.env.DOCUMENT_KEY = "another-key-".repeat(4); await assert.rejects(readDocument(one), /DOCUMENT_KEY is wrong/);
  delete process.env.DOCUMENT_KEY; await assert.rejects(readDocument(one), /not set/);
  process.env.DOCUMENT_KEY = key;
  for (const name of ["../../.env", "therapist-docs/../../package.json", "therapist-docs/none.pdf", "/etc/passwd", ""]) assert.equal(await readDocument(name), null);
});

test("documents from before stay readable and can be encrypted later, as often as you like", async () => {
  await rm(folder(), { recursive: true, force: true });
  assert.deepEqual(await encryptStoredDocuments(), { encrypted: 0, already: 0 }, "no folder yet");
  await mkdir(folder(), { recursive: true });
  await writeFile(path.join(folder(), "old.pdf"), PDF); await writeFile(path.join(folder(), "notes.txt"), "not ours");
  assert.deepEqual(await readDocument("therapist-docs/old.pdf"), PDF);
  assert.deepEqual(await encryptStoredDocuments(), { encrypted: 1, already: 0 });
  assert.ok(!(await readFile(path.join(folder(), "old.pdf"))).includes("%PDF"));
  assert.deepEqual(await readDocument("therapist-docs/old.pdf"), PDF);
  assert.deepEqual(await encryptStoredDocuments(), { encrypted: 0, already: 1 });
  assert.equal(await readFile(path.join(folder(), "notes.txt"), "utf8"), "not ours");
  process.env.DOCUMENT_KEY = "another-key-".repeat(4); await assert.rejects(encryptStoredDocuments(), /DOCUMENT_KEY is wrong/); process.env.DOCUMENT_KEY = key;
});

test("production doesn't start without a good key", async () => {
  const mode = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = "production"; checkDocumentSettings();
    process.env.DOCUMENT_KEY = "short"; assert.throws(checkDocumentSettings, /32/);
    delete process.env.DOCUMENT_KEY; assert.throws(checkDocumentSettings, /set DOCUMENT_KEY/); await assert.rejects(encryptStoredDocuments(), /Set DOCUMENT_KEY/);
    process.env.NODE_ENV = "development"; checkDocumentSettings();
    const plain = await storeDocument(PDF, ".pdf"); assert.deepEqual(await readFile(onDisk(plain)), PDF, "development works without one");
  } finally { process.env.NODE_ENV = mode; process.env.DOCUMENT_KEY = key; }
});
