import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { prisma } from "../lib/prisma.js";
import { HttpError, forbidden, parse } from "../lib/http.js";
import jwt from "jsonwebtoken";
import { z } from "zod";
import type { Request } from "express";
import { JWT_SECRET_VALUE } from "../utils/jwt.js";
import { audit } from "./audit.js";
import { notify } from "./notify.js";

/* Therapist verification documents: saved the same way from the Verification page and from the sign-up steps. */

export const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || "uploads");
export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
export const ALLOWED_MIME: Record<string, string> = { "application/pdf": ".pdf", "image/png": ".png", "image/jpeg": ".jpg" };

export type DocumentInput = { documentType: "LICENSE" | "DEGREE_CERTIFICATE" | "PROFESSIONAL_CERTIFICATE" | "NATIONAL_ID" | "OTHER"; fileName: string; mimeType: string; data: string };

function matchesMagic(bytes: Buffer, mime: string) {
  if (mime === "application/pdf") return bytes.subarray(0, 4).toString("latin1") === "%PDF";
  if (mime === "image/png") return bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mime === "image/jpeg") return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  return false;
}

/** Checks the file, stores it and makes it the current document of its type (older versions stay, marked not current). */
export async function saveTherapistDocument(profileId: string, input: DocumentInput) {
  const extension = ALLOWED_MIME[input.mimeType];
  if (!extension) throw new HttpError(400, "Upload a PDF, PNG or JPG file", "UNSUPPORTED_FILE");
  const bytes = Buffer.from(input.data, "base64");
  if (bytes.length === 0) throw new HttpError(400, "The file is empty", "EMPTY_FILE");
  if (bytes.length > MAX_DOCUMENT_BYTES) throw new HttpError(413, "Files must be 5 MB or smaller", "TOO_LARGE");
  if (!matchesMagic(bytes, input.mimeType)) throw new HttpError(400, "The file content doesn't match its type", "UNSUPPORTED_FILE");

  const storageKey = `therapist-docs/${randomUUID()}${extension}`;
  await mkdir(path.join(UPLOAD_DIR, "therapist-docs"), { recursive: true });
  await writeFile(path.join(UPLOAD_DIR, storageKey), bytes);

  return prisma.$transaction(async (tx) => {
    const latest = await tx.therapistDocument.findFirst({ where: { therapistProfileId: profileId, documentType: input.documentType }, orderBy: { versionNumber: "desc" } });
    await tx.therapistDocument.updateMany({ where: { therapistProfileId: profileId, documentType: input.documentType, isCurrent: true }, data: { isCurrent: false } });
    return tx.therapistDocument.create({
      data: {
        therapistProfileId: profileId, documentType: input.documentType, fileName: input.fileName.replace(/[\\/]/g, "_"),
        storageKey, mimeType: input.mimeType, sizeBytes: bytes.length, versionNumber: (latest?.versionNumber ?? 0) + 1,
      },
      select: { id: true, documentType: true, fileName: true, mimeType: true, sizeBytes: true, reviewStatus: true, uploadedAt: true },
    });
  });
}

/* ---------------- documents sent during sign-up ---------------- */

const SIGNUP_AUDIENCE = "mindwell-signup-documents";

/**
 * The account is created on the last sign-up step and can't be used before the email is confirmed, so the page gets
 * this short pass to send the certificate and the national ID right after creating it. It opens nothing else.
 */
export const issueSignupDocumentsTicket = (userId: string) =>
  jwt.sign({}, JWT_SECRET_VALUE, { subject: userId, audience: SIGNUP_AUDIENCE, expiresIn: "30m", algorithm: "HS256" });

function readSignupDocumentsTicket(ticket: string) {
  try {
    const decoded = jwt.verify(ticket, JWT_SECRET_VALUE, { algorithms: ["HS256"], audience: SIGNUP_AUDIENCE });
    return typeof decoded === "object" && typeof decoded.sub === "string" ? decoded.sub : null;
  } catch { return null; }
}

export const signupDocumentSchema = z.object({
  ticket: z.string().min(1),
  documentType: z.enum(["LICENSE", "DEGREE_CERTIFICATE", "NATIONAL_ID"]),
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string(),
  data: z.string().min(1),
}).strict();

const closed = () => forbidden("Sign in and upload your documents under Verification.", "SIGNUP_DOCUMENTS_CLOSED");

/** Saves one sign-up document. Once the certificate and the national ID are both there, the profile goes to review. */
export async function saveSignupDocument(req: Request) {
  const { ticket, ...input } = parse(signupDocumentSchema, req.body);
  const userId = readSignupDocumentsTicket(ticket);
  if (!userId) throw closed();
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true, accountStatus: true, therapistProfile: { select: { id: true, verificationStatus: true, licenseNumber: true } } } });
  const profile = user?.therapistProfile;
  // Only while signing up: after that, the Verification page (signed in) is the way to change documents.
  if (!user || user.role !== "THERAPIST" || user.accountStatus !== "PENDING_EMAIL_VERIFICATION" || !profile || profile.verificationStatus !== "INCOMPLETE") throw closed();

  const document = await saveTherapistDocument(profile.id, input);
  const current = await prisma.therapistDocument.findMany({ where: { therapistProfileId: profile.id, isCurrent: true }, select: { documentType: true } });
  const hasCertificate = current.some((d) => d.documentType === "LICENSE" || d.documentType === "DEGREE_CERTIFICATE");
  const hasId = current.some((d) => d.documentType === "NATIONAL_ID");
  const submitted = hasCertificate && hasId && Boolean(profile.licenseNumber);
  if (submitted) {
    await prisma.therapistProfile.update({ where: { id: profile.id }, data: { verificationStatus: "PENDING_REVIEW", submittedAt: new Date() } });
    await audit(prisma, { id: user.id, role: "THERAPIST", ip: req.ip }, { action: "verification.submitted", entityType: "TherapistProfile", entityId: profile.id });
    const admins = await prisma.user.findMany({ where: { role: "ADMIN", accountStatus: "ACTIVE" }, select: { id: true } });
    await Promise.all(admins.map((admin) => notify(admin.id, "verification.submitted", "Therapist profile submitted", "A therapist submitted their profile for verification.", `/admin/therapists/${user.id}`)));
  }
  return { document, submitted };
}
