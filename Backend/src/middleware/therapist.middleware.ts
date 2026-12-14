import type { NextFunction, Response } from "express";
import type { AuthRequest } from "./auth.middleware.js";
import { prisma } from "../lib/prisma.js";

/** Only therapists whose profile an administrator approved may manage patients and sessions. */
export const requireVerifiedTherapist = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const profile = await prisma.therapistProfile.findUnique({ where: { userId: req.user!.sub }, select: { verificationStatus: true } });
  if (profile?.verificationStatus !== "APPROVED") {
    return res.status(403).json({
      message: "Your therapist profile must be verified before you can manage patients and sessions.",
      code: "THERAPIST_NOT_VERIFIED",
    });
  }
  return next();
};
