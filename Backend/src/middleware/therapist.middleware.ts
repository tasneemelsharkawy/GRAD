import type { NextFunction, Response } from "express";
import type { AuthRequest } from "./auth.middleware.js";
import { prisma } from "../lib/prisma.js";
import { licenseExpired } from "../services/license.js";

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

/**
 * For what starts something new with a patient. Not for anything a running session or its record needs: an expired licence must
 * not keep a therapist from easing, ending or writing up a session.
 */
export const requireValidLicense = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const profile = await prisma.therapistProfile.findUnique({ where: { userId: req.user!.sub }, select: { licenseExpiresAt: true } });
  if (profile && licenseExpired(profile)) {
    return res.status(403).json({ message: "Your license has expired. Upload the new one under Settings, Verification.", code: "LICENSE_EXPIRED" });
  }
  return next();
};
