import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { conflict, notFound, param, parse } from "../lib/http.js";
import { authenticate, type AuthRequest } from "../middleware/auth.middleware.js";
import { authorize } from "../middleware/authorize.middleware.js";
import { notify } from "../services/notify.js";

// Administrator: therapist verification review and contact messages.
const router = Router();
router.use(authenticate, authorize("ADMIN"));

router.get("/therapists", async (req, res) => {
  const status = String(req.query.status || "PENDING_REVIEW");
  const where = ["INCOMPLETE", "PENDING_REVIEW", "APPROVED", "REJECTED"].includes(status) ? { verificationStatus: status as "PENDING_REVIEW" } : {};
  const profiles = await prisma.therapistProfile.findMany({
    where, orderBy: [{ submittedAt: "asc" }, { createdAt: "asc" }],
    include: { user: { select: { id: true, firstName: true, lastName: true, email: true, accountStatus: true } } },
  });
  res.json({
    therapists: profiles.map((p) => ({
      userId: p.user.id, name: `${p.user.firstName} ${p.user.lastName}`, email: p.user.email, accountStatus: p.user.accountStatus,
      professionalTitle: p.professionalTitle, specialization: p.specialization, verificationStatus: p.verificationStatus, submittedAt: p.submittedAt,
    })),
  });
});

router.get("/therapists/:userId", async (req, res) => {
  const profile = await prisma.therapistProfile.findUnique({
    where: { userId: param(req, "userId") },
    include: {
      user: { select: { id: true, firstName: true, lastName: true, email: true, phone: true, accountStatus: true, createdAt: true } },
      documents: { where: { isCurrent: true }, orderBy: { uploadedAt: "desc" }, select: { id: true, documentType: true, fileName: true, mimeType: true, sizeBytes: true, reviewStatus: true, uploadedAt: true } },
      reviews: { orderBy: { reviewedAt: "desc" }, select: { decision: true, rejectionReason: true, reviewedAt: true, submissionNumber: true } },
    },
  });
  if (!profile) throw notFound("Therapist");
  const { user, documents, reviews, ...rest } = profile;
  res.json({ therapist: { ...rest, dateOfBirth: rest.dateOfBirth?.toISOString().slice(0, 10) ?? null, user, documents, reviews } });
});

router.post("/therapists/:userId/review", async (req: AuthRequest, res) => {
  const { decision, reason } = parse(z.object({ decision: z.enum(["APPROVED", "REJECTED"]), reason: z.string().trim().max(1000).optional() }).strict()
    .refine((v) => v.decision === "APPROVED" || (v.reason && v.reason.length >= 5), { message: "Explain what the therapist needs to fix", path: ["reason"] }), req.body);
  const profile = await prisma.therapistProfile.findUnique({ where: { userId: param(req, "userId") } });
  if (!profile) throw notFound("Therapist");
  if (profile.verificationStatus !== "PENDING_REVIEW") throw conflict("This profile is not waiting for review.", "INVALID_STATUS");
  const submissionNumber = (await prisma.therapistProfileReview.count({ where: { therapistProfileId: profile.id } })) + 1;
  await prisma.$transaction([
    prisma.therapistProfileReview.create({ data: { therapistProfileId: profile.id, reviewedByAdminId: req.user!.sub, decision, submissionNumber, ...(reason ? { rejectionReason: reason } : {}) } }),
    prisma.therapistProfile.update({ where: { id: profile.id }, data: { verificationStatus: decision, ...(decision === "APPROVED" ? { approvedAt: new Date() } : {}) } }),
    prisma.therapistDocument.updateMany({ where: { therapistProfileId: profile.id, isCurrent: true }, data: { reviewStatus: decision, ...(decision === "REJECTED" ? { rejectionReason: reason ?? null } : {}) } }),
  ]);
  await notify(profile.userId, decision === "APPROVED" ? "verification.approved" : "verification.rejected",
    decision === "APPROVED" ? "Profile verified" : "Verification needs attention",
    decision === "APPROVED" ? "Your therapist profile has been approved. You can now add patients and schedule sessions." : `Your profile needs changes: ${reason}`,
    "/therapist/verification");
  res.json({ message: decision === "APPROVED" ? "Therapist approved" : "Changes requested" });
});

router.get("/contact-messages", async (_req, res) => {
  res.json({ messages: await prisma.contactMessage.findMany({ orderBy: { createdAt: "desc" }, take: 200 }) });
});

export default router;
