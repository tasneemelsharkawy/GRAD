import { Router } from "express";
import type { Response } from "express";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { HttpError, conflict, defined, forbidden, notFound, param, parse } from "../lib/http.js";
import { authenticate, type AuthRequest } from "../middleware/auth.middleware.js";
import { authorize } from "../middleware/authorize.middleware.js";
import { uploadLimiter } from "../middleware/rateLimits.js";
import { ensurePatientCode } from "../controllers/auth.controller.js";
import { notify } from "../services/notify.js";
import { actorOf, audit } from "../services/audit.js";
import { REASSURANCE_KEYS } from "../services/adaptive.js";
import { json } from "../services/clinical.js";

const router = Router();
router.use(authenticate);

const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || "uploads");
const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME: Record<string, string> = { "application/pdf": ".pdf", "image/png": ".png", "image/jpeg": ".jpg" };

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use the format YYYY-MM-DD").refine((v) => {
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d <= new Date() && d.getUTCFullYear() >= 1900;
}, "Enter a valid date");
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const toDate = (v: string | null | undefined) => (v === undefined ? undefined : v === null ? null : new Date(`${v}T00:00:00Z`));
const isoDay = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

const commonFields = {
  firstName: z.string().trim().min(2).max(50).optional(),
  lastName: z.string().trim().min(2).max(50).optional(),
  phone: z.string().trim().regex(/^\+?[\d\s()-]{7,20}$/, "Enter a valid phone number").nullable().optional(),
};
export const patientUpdate = z.object({
  ...commonFields,
  gender: z.enum(["Male", "Female"]).nullable().optional(),
  dateOfBirth: dateOnly.nullable().optional(),
  supportPreferences: z.array(z.enum(["Phobias", "Anxiety", "Other"])).max(3).optional(),
  shareDataWithTherapist: z.boolean().optional(),
  // How the patient prefers to practise; the recommendations for the therapist take it into account.
  exposurePreferences: z.object({ pace: z.enum(["GENTLE", "STANDARD"]), calmWater: z.boolean(), reassurance: z.array(z.enum(REASSURANCE_KEYS)).max(REASSURANCE_KEYS.length) }).strict().optional(),
}).strict();
export const therapistUpdate = z.object({
  ...commonFields,
  gender: z.enum(["Male", "Female"]).nullable().optional(),
  dateOfBirth: dateOnly.nullable().optional(),
  professionalTitle: optionalText(100),
  specialization: optionalText(150),
  bio: optionalText(1500),
  clinicAddress: optionalText(300),
  hasVrHeadset: z.boolean().nullable().optional(),
  licenseNumber: z.string().trim().min(3).max(60).nullable().optional(),
}).strict();

const userSelect = { id: true, email: true, firstName: true, lastName: true, phone: true, role: true, createdAt: true } as const;

async function loadProfile(userId: string, role: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: userSelect });
  if (role === "PATIENT") {
    await ensurePatientCode(userId);
    const p = await prisma.patientProfile.findUniqueOrThrow({ where: { userId } });
    return { user, patient: { patientCode: p.patientCode, gender: p.gender, dateOfBirth: isoDay(p.dateOfBirth), supportPreferences: p.supportPreferences, shareDataWithTherapist: p.shareDataWithTherapist, exposurePreferences: p.exposurePreferences } };
  }
  if (role === "THERAPIST") {
    const t = await prisma.therapistProfile.upsert({
      where: { userId }, create: { userId }, update: {},
      include: {
        documents: { where: { isCurrent: true }, orderBy: { uploadedAt: "desc" }, select: { id: true, documentType: true, fileName: true, mimeType: true, sizeBytes: true, reviewStatus: true, rejectionReason: true, uploadedAt: true } },
        reviews: { orderBy: { reviewedAt: "desc" }, take: 1, select: { decision: true, rejectionReason: true, reviewedAt: true } },
      },
    });
    return {
      user,
      therapist: {
        professionalTitle: t.professionalTitle, specialization: t.specialization, licenseNumber: t.licenseNumber, bio: t.bio,
        gender: t.gender, dateOfBirth: isoDay(t.dateOfBirth), hasVrHeadset: t.hasVrHeadset, clinicAddress: t.clinicAddress,
        verificationStatus: t.verificationStatus, submittedAt: t.submittedAt, approvedAt: t.approvedAt,
        documents: t.documents, latestReview: t.reviews[0] ?? null,
      },
    };
  }
  return { user };
}

router.get("/profile", async (req: AuthRequest, res) => {
  res.json(await loadProfile(req.user!.sub, req.user!.role));
});

export const patchProfileBody = z.object(commonFields).strict();
router.patch("/profile", async (req: AuthRequest, res) => {
  const { sub: userId, role } = req.user!;
  if (role === "PATIENT") {
    const { firstName, lastName, phone, dateOfBirth, exposurePreferences, ...rest } = parse(patientUpdate, req.body);
    await ensurePatientCode(userId);
    await prisma.$transaction([
      prisma.user.update({ where: { id: userId }, data: { ...(firstName ? { firstName } : {}), ...(lastName ? { lastName } : {}), ...(phone !== undefined ? { phone } : {}) } }),
      prisma.patientProfile.update({ where: { userId }, data: { ...defined({ ...rest, dateOfBirth: toDate(dateOfBirth) }), ...(exposurePreferences ? { exposurePreferences: json(exposurePreferences) } : {}) } }),
    ]);
  } else if (role === "THERAPIST") {
    const { firstName, lastName, phone, dateOfBirth, licenseNumber, ...rest } = parse(therapistUpdate, req.body);
    const current = await prisma.therapistProfile.upsert({ where: { userId }, create: { userId }, update: {} });
    if (licenseNumber !== undefined && licenseNumber !== current.licenseNumber && !["INCOMPLETE", "REJECTED"].includes(current.verificationStatus)) {
      throw forbidden("Your license number can't be changed while your profile is under review or approved. Contact support.", "LICENSE_LOCKED");
    }
    if (licenseNumber) {
      const taken = await prisma.therapistProfile.findFirst({ where: { licenseNumber, NOT: { userId } }, select: { id: true } });
      if (taken) throw conflict("This license number is already registered", "LICENSE_EXISTS");
    }
    await prisma.$transaction([
      prisma.user.update({ where: { id: userId }, data: { ...(firstName ? { firstName } : {}), ...(lastName ? { lastName } : {}), ...(phone !== undefined ? { phone } : {}) } }),
      prisma.therapistProfile.update({ where: { userId }, data: defined({ ...rest, licenseNumber, dateOfBirth: toDate(dateOfBirth) }) }),
    ]);
  } else {
    const { firstName, lastName, phone } = parse(patchProfileBody, req.body);
    await prisma.user.update({ where: { id: userId }, data: { ...(firstName ? { firstName } : {}), ...(lastName ? { lastName } : {}), ...(phone !== undefined ? { phone } : {}) } });
  }
  await audit(prisma, actorOf(req), { action: "profile.updated", entityType: "User", entityId: userId, metadata: { fields: Object.keys(req.body) } });
  res.json(await loadProfile(userId, role));
});

/* ---------------- therapist verification documents ---------------- */

export const uploadSchema = z.object({
  documentType: z.enum(["LICENSE", "DEGREE_CERTIFICATE", "PROFESSIONAL_CERTIFICATE", "OTHER"]),
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string(),
  data: z.string().min(1), // base64 file contents
}).strict();

const editableStatuses = ["INCOMPLETE", "REJECTED"];

router.post("/therapist/documents", authorize("THERAPIST"), uploadLimiter, async (req: AuthRequest, res) => {
  const input = parse(uploadSchema, req.body);
  const extension = ALLOWED_MIME[input.mimeType];
  if (!extension) throw new HttpError(400, "Upload a PDF, PNG or JPG file", "UNSUPPORTED_FILE");
  const bytes = Buffer.from(input.data, "base64");
  if (bytes.length === 0) throw new HttpError(400, "The file is empty", "EMPTY_FILE");
  if (bytes.length > MAX_DOCUMENT_BYTES) throw new HttpError(413, "Files must be 5 MB or smaller", "TOO_LARGE");
  if (!matchesMagic(bytes, input.mimeType)) throw new HttpError(400, "The file content doesn't match its type", "UNSUPPORTED_FILE");

  const profile = await prisma.therapistProfile.upsert({ where: { userId: req.user!.sub }, create: { userId: req.user!.sub }, update: {} });
  if (!editableStatuses.includes(profile.verificationStatus)) {
    throw forbidden("Documents can't be changed while your profile is under review or approved.", "DOCUMENTS_LOCKED");
  }
  const storageKey = `therapist-docs/${randomUUID()}${extension}`;
  await mkdir(path.join(UPLOAD_DIR, "therapist-docs"), { recursive: true });
  await writeFile(path.join(UPLOAD_DIR, storageKey), bytes);

  const document = await prisma.$transaction(async (tx) => {
    const latest = await tx.therapistDocument.findFirst({ where: { therapistProfileId: profile.id, documentType: input.documentType }, orderBy: { versionNumber: "desc" } });
    await tx.therapistDocument.updateMany({ where: { therapistProfileId: profile.id, documentType: input.documentType, isCurrent: true }, data: { isCurrent: false } });
    return tx.therapistDocument.create({
      data: {
        therapistProfileId: profile.id, documentType: input.documentType, fileName: input.fileName.replace(/[\\/]/g, "_"),
        storageKey, mimeType: input.mimeType, sizeBytes: bytes.length, versionNumber: (latest?.versionNumber ?? 0) + 1,
      },
      select: { id: true, documentType: true, fileName: true, mimeType: true, sizeBytes: true, reviewStatus: true, uploadedAt: true },
    });
  });
  res.status(201).json({ document });
});

router.get("/therapist/documents/:id/file", authorize("THERAPIST", "ADMIN"), async (req: AuthRequest, res) => {
  const document = await prisma.therapistDocument.findUnique({ where: { id: param(req, "id") }, include: { therapistProfile: { select: { userId: true } } } });
  if (!document) throw notFound("Document");
  if (req.user!.role === "THERAPIST" && document.therapistProfile.userId !== req.user!.sub) throw notFound("Document");
  if (req.user!.role === "ADMIN") await audit(prisma, actorOf(req), { action: "document.viewed", entityType: "TherapistDocument", entityId: document.id });
  await sendDocument(res, document);
});

router.delete("/therapist/documents/:id", authorize("THERAPIST"), async (req: AuthRequest, res) => {
  const document = await prisma.therapistDocument.findUnique({ where: { id: param(req, "id") }, include: { therapistProfile: true } });
  if (!document || document.therapistProfile.userId !== req.user!.sub) throw notFound("Document");
  if (!editableStatuses.includes(document.therapistProfile.verificationStatus)) throw forbidden("Documents can't be changed while your profile is under review or approved.", "DOCUMENTS_LOCKED");
  await prisma.therapistDocument.update({ where: { id: document.id }, data: { isCurrent: false } });
  res.json({ message: "Document removed" });
});

router.post("/therapist/verification/submit", authorize("THERAPIST"), async (req: AuthRequest, res) => {
  const profile = await prisma.therapistProfile.findUnique({ where: { userId: req.user!.sub }, include: { documents: { where: { isCurrent: true } } } });
  if (!profile) throw notFound("Therapist profile");
  if (!editableStatuses.includes(profile.verificationStatus)) throw conflict("Your profile is already submitted.", "ALREADY_SUBMITTED");
  const missing: string[] = [];
  if (!profile.professionalTitle) missing.push("professional title");
  if (!profile.specialization) missing.push("specialization");
  if (!profile.licenseNumber) missing.push("license number");
  if (!profile.documents.some((d) => d.documentType === "LICENSE" || d.documentType === "DEGREE_CERTIFICATE")) missing.push("a license or degree certificate document");
  if (missing.length) throw new HttpError(400, `Add your ${missing.join(", ")} before submitting.`, "PROFILE_INCOMPLETE", missing);
  await prisma.therapistProfile.update({ where: { id: profile.id }, data: { verificationStatus: "PENDING_REVIEW", submittedAt: new Date() } });
  await audit(prisma, actorOf(req), { action: "verification.submitted", entityType: "TherapistProfile", entityId: profile.id });
  const admins = await prisma.user.findMany({ where: { role: "ADMIN", accountStatus: "ACTIVE" }, select: { id: true } });
  await Promise.all(admins.map((admin) => notify(admin.id, "verification.submitted", "Therapist profile submitted", "A therapist submitted their profile for verification.", `/admin/therapists/${req.user!.sub}`)));
  res.json(await loadProfile(req.user!.sub, "THERAPIST"));
});

/* ---------------- helpers ---------------- */

function matchesMagic(bytes: Buffer, mime: string) {
  if (mime === "application/pdf") return bytes.subarray(0, 4).toString("latin1") === "%PDF";
  if (mime === "image/png") return bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mime === "image/jpeg") return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  return false;
}

export async function sendDocument(res: Response, document: { storageKey: string; fileName: string; mimeType: string | null }) {
  const filePath = path.join(UPLOAD_DIR, document.storageKey);
  if (!filePath.startsWith(UPLOAD_DIR + path.sep)) throw notFound("Document");
  let bytes: Buffer;
  try { bytes = await readFile(filePath); } catch { throw notFound("Document file"); }
  res.setHeader("Content-Type", document.mimeType || "application/octet-stream");
  res.setHeader("Content-Disposition", `inline; filename="${document.fileName.replace(/[^\w.\- ]/g, "_")}"`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "private, no-store");
  res.send(bytes);
}


export default router;
