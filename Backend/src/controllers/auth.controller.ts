
import type { Request, Response } from "express";
import { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import { hashPassword, comparePassword } from "../utils/password.js";
import { generateToken, hashToken } from "../utils/token.js";
import {
  sendVerificationEmail,
  devVerificationUrl,
  sendPasswordResetEmail,
} from "../utils/mailer.js";
import { issueSignupDocumentsTicket } from "../services/therapistDocuments.js";
import { generateAccessToken, JWT_SECRET_VALUE, tokenLifetimeMs } from "../utils/jwt.js";
import { clearSessionCookie, readCookie, SESSION_COOKIE, setSessionCookie } from "../lib/cookies.js";
import jwt from "jsonwebtoken";
import { randomInt } from "node:crypto";
import type { AuthRequest } from "../middleware/auth.middleware.js";
import { audit } from "../services/audit.js";
import { log } from "../lib/logger.js";
import { parse } from "../lib/http.js";
import { checkConsent, consentNeeded, consentSchema, recordConsent } from "../services/consent.js";
import { issueTicket, mayUseTwoFactor, twoFactorRequired } from "../services/twoFactor.js";
import {
  registerSchema,
  verifyEmailSchema,
  loginSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  changePasswordSchema,
} from "../validators/auth.validator.js";

// AUTH STATUS
export const getAuthStatus = (req: Request, res: Response) => {
  res.status(200).json({
    message: "AERIA Auth Module is working",
  });
};

// REGISTER
export const register = async (req: Request, res: Response) => {
  const result = registerSchema.safeParse(req.body);

  if (!result.success) {
    return res.status(400).json({
      message: "Validation failed",
      errors: result.error.issues,
    });
  }
  checkConsent(result.data.role, result.data.consent);

  try {
    const { password, profile, consent, ...userData } = result.data;

    if (profile?.dateOfBirth && userData.role === "THERAPIST") {
      const dob = new Date(`${profile.dateOfBirth}T00:00:00Z`);
      const adult = new Date(Date.UTC(dob.getUTCFullYear() + 18, dob.getUTCMonth(), dob.getUTCDate()));
      if (adult > new Date()) {
        return res.status(400).json({ message: "Therapists must be at least 18 years old", code: "VALIDATION_ERROR" });
      }
    }
    const dateOfBirth = profile?.dateOfBirth ? new Date(`${profile.dateOfBirth}T00:00:00Z`) : undefined;
    const patientCode = userData.role === "PATIENT" ? await generatePatientCode() : undefined;
    const passwordHash = await hashPassword(password);

    const verificationToken = generateToken();
    const tokenHash = hashToken(verificationToken);

    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    const user = await prisma.$transaction(async (tx) => {
      const newUser = await tx.user.create({
        data: {
          ...userData,
          passwordHash,
          accountStatus: "PENDING_EMAIL_VERIFICATION",

          ...(userData.role === "THERAPIST"
            ? {
                therapistProfile: {
                  create: {
                    ...(profile?.gender ? { gender: profile.gender } : {}),
                    ...(dateOfBirth ? { dateOfBirth } : {}),
                    ...(profile?.hasVrHeadset !== undefined ? { hasVrHeadset: profile.hasVrHeadset } : {}),
                    ...(profile?.clinicAddress ? { clinicAddress: profile.clinicAddress } : {}),
                    ...(profile?.licenseNumber ? { licenseNumber: profile.licenseNumber } : {}),
                  },
                },
              }
            : {
                patientProfile: {
                  create: {
                    patientCode: patientCode!,
                    ...(profile?.gender ? { gender: profile.gender } : {}),
                    ...(dateOfBirth ? { dateOfBirth } : {}),
                    supportPreferences: profile?.supportPreferences ?? [],
                    shareDataWithTherapist: profile?.shareDataWithTherapist ?? false,
                  },
                },
              }),
        },

        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          role: true,
          accountStatus: true,
          createdAt: true,
        },
      });

      await recordConsent(tx, { id: newUser.id, role: newUser.role, ip: req.ip }, consent);

      await tx.emailVerificationToken.create({
        data: {
          userId: newUser.id,
          tokenHash,
          expiresAt,
        },
      });

      return newUser;
    });

    void sendVerificationEmail(user.email, verificationToken); // in the background; the page can ask for another one

    const devLink = devVerificationUrl(verificationToken);
    return res.status(201).json({
      message: "Account created successfully",
      user,
      ...(devLink ? { devVerificationUrl: devLink } : {}),
      // Therapists send the certificate and the national ID next, with this pass (see services/therapistDocuments.ts).
      ...(user.role === "THERAPIST" ? { documentsTicket: issueSignupDocumentsTicket(user.id) } : {}),
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const target = JSON.stringify(error.meta ?? {}) + error.message;
      if (target.includes("licenseNumber")) {
        return res.status(409).json({ message: "This license number is already registered", code: "LICENSE_EXISTS" });
      }
      return res.status(409).json({
        message: "An account with this email already exists",
        code: "EMAIL_EXISTS",
      });
    }

    log("error", "auth.register_failed", { error });

    return res.status(500).json({
      message: "Something went wrong during registration",
    });
  }
};

// VERIFY EMAIL
export const verifyEmail = async (req: Request, res: Response) => {
  const result = verifyEmailSchema.safeParse(req.query);

  if (!result.success) {
    return res.status(400).json({
      message: "Invalid verification token",
    });
  }

  try {
    const tokenHash = hashToken(result.data.token);
    const now = new Date();

    const verificationResult = await prisma.$transaction(async (tx) => {
      const token = await tx.emailVerificationToken.findUnique({
        where: {
          tokenHash,
        },
        select: {
          id: true,
          userId: true,
          expiresAt: true,
          usedAt: true,
        },
      });

      if (!token || token.usedAt || token.expiresAt <= now) {
        return false;
      }

      const updatedToken = await tx.emailVerificationToken.updateMany({
        where: {
          id: token.id,
          usedAt: null,
          expiresAt: {
            gt: now,
          },
        },
        data: {
          usedAt: now,
        },
      });

      if (updatedToken.count !== 1) {
        return false;
      }

      const updatedUser = await tx.user.updateMany({
        where: {
          id: token.userId,
          accountStatus: "PENDING_EMAIL_VERIFICATION",
        },
        data: {
          emailVerifiedAt: now,
          accountStatus: "ACTIVE",
        },
      });

      if (updatedUser.count !== 1) {
        throw new Error("USER_VERIFICATION_FAILED");
      }

      return true;
    });

    if (!verificationResult) {
      return res.status(400).json({
        message: "Invalid or expired verification token",
      });
    }

    return res.status(200).json({
      message: "Email verified successfully",
    });
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === "USER_VERIFICATION_FAILED"
    ) {
      return res.status(400).json({
        message: "Invalid or expired verification token",
      });
    }

    log("error", "auth.verify_email_failed", { error });

    return res.status(500).json({
      message: "Something went wrong during email verification",
    });
  }
};

// LOGIN
export const login = async (req: Request, res: Response) => {
  const result = loginSchema.safeParse(req.body);

  if (!result.success) {
    return res.status(400).json({
      message: "Validation failed",
      errors: result.error.issues,
    });
  }

  try {
    const { email, password } = result.data;

    const user = await prisma.user.findUnique({
      where: {
        email,
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        passwordHash: true,
        role: true,
        accountStatus: true,
        emailVerifiedAt: true,
        tokenVersion: true,
        totpEnabledAt: true,
        therapistProfile: {
          select: {
            verificationStatus: true,
          },
        },
      },
    });

    if (!user) {
      return res.status(401).json({
        message: "Invalid email or password",
      });
    }

    const isPasswordValid = await comparePassword(
      password,
      user.passwordHash
    );

    if (!isPasswordValid) {
      await audit(prisma, { id: null, role: "ANONYMOUS", ip: req.ip }, { action: "auth.login_failed", entityType: "User", entityId: user.id });
      return res.status(401).json({
        message: "Invalid email or password",
      });
    }

    // Check account status
    if (user.accountStatus === "SUSPENDED") {
      return res.status(403).json({
        message: "Your account has been suspended",
        code: "ACCOUNT_SUSPENDED",
      });
    }

    if (user.accountStatus === "DEACTIVATED") {
      return res.status(403).json({
        message: "Your account has been deactivated",
      });
    }

    // An account still waiting for its email confirmation may sign in, but authenticate() lets it reach only the
    // session routes, so all it can do is see that it must confirm, ask for the link again, or sign out.
    if (user.accountStatus !== "ACTIVE" && user.accountStatus !== "PENDING_EMAIL_VERIFICATION") {
      return res.status(403).json({
        message: "Your account is not active",
      });
    }

    // Two-step sign-in: the password alone opens nothing. The page asks for the code and sends it with this ticket.
    if (user.totpEnabledAt) {
      return res.status(200).json({ twoFactorRequired: true, ticket: issueTicket(user.id, user.tokenVersion) });
    }

    // Generate an access token
    const accessToken = generateAccessToken(
      user.id,
      user.role,
      user.tokenVersion
    );

    // The token travels only in an httpOnly cookie, never in the response body or browser storage.
    setSessionCookie(res, accessToken, tokenLifetimeMs(accessToken));
    await audit(prisma, { id: user.id, role: user.role, ip: req.ip }, { action: "auth.login", entityType: "User", entityId: user.id });

    // Return safe user information
    return res.status(200).json({
      message: "Login successful",
      user: {
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        role: user.role,
        accountStatus: user.accountStatus,
        ...(user.role === "THERAPIST"
          ? {
              therapistVerificationStatus:
                user.therapistProfile?.verificationStatus ?? null,
            }
          : {}),
      },
    });
  } catch (error) {
    log("error", "auth.login_error", { error });

    return res.status(500).json({
      message: "Something went wrong during login",
    });
  }
};

// FORGOT PASSWORD
export const forgotPassword = async (req: Request, res: Response) => {
  const result = forgotPasswordSchema.safeParse(req.body);

  if (!result.success) {
    return res.status(400).json({
      message: "Validation failed",
      errors: result.error.issues,
    });
  }

  try {
    const { email } = result.data;

    const user = await prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        accountStatus: true,
      },
    });

    // Always return the same response to prevent email enumeration
    const successResponse = {
      message:
        "If an account exists with this email, a password reset link has been sent.",
    };

    if (!user || user.accountStatus !== "ACTIVE") {
      return res.status(200).json(successResponse);
    }

    const resetToken = generateToken();
    const tokenHash = hashToken(resetToken);

    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

    await prisma.$transaction(async (tx) => {
      // Invalidate previous unused reset tokens
      await tx.passwordResetToken.updateMany({
        where: {
          userId: user.id,
          usedAt: null,
        },
        data: {
          usedAt: new Date(),
        },
      });

      // Create a new password reset token
      await tx.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash,
          expiresAt,
        },
      });
    });

    void sendPasswordResetEmail(email, resetToken);

    return res.status(200).json(successResponse);
  } catch (error) {
    log("error", "auth.forgot_password_failed", { error });

    return res.status(500).json({
      message: "Something went wrong while processing your request",
    });
  }
};

// RESEND THE VERIFICATION LINK
// The answer is the same for every address, so it doesn't reveal who has an account. Older links stop working.
export const resendVerification = async (req: Request, res: Response) => {
  const { email } = parse(forgotPasswordSchema, req.body);
  let devLink: string | undefined;
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, accountStatus: true } });
  if (user?.accountStatus === "PENDING_EMAIL_VERIFICATION") {
    const token = generateToken();
    const now = new Date();
    await prisma.$transaction([
      prisma.emailVerificationToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: now } }),
      prisma.emailVerificationToken.create({ data: { userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000) } }),
    ]);
    void sendVerificationEmail(email, token);
    devLink = devVerificationUrl(token);
  }
  res.json({ message: "If this address is waiting for confirmation, a new link has been sent.", ...(devLink ? { devVerificationUrl: devLink } : {}) });
};

// RESET PASSWORD
export const resetPassword = async (req: Request, res: Response) => {
  const result = resetPasswordSchema.safeParse(req.body);

  if (!result.success) {
    return res.status(400).json({
      message: "Validation failed",
      errors: result.error.issues,
    });
  }

  try {
    const { token, newPassword } = result.data;

    const tokenHash = hashToken(token);
    const now = new Date();

    const passwordHash = await hashPassword(newPassword);

    const resetResult = await prisma.$transaction(async (tx) => {
      const resetToken = await tx.passwordResetToken.findUnique({
        where: {
          tokenHash,
        },
        select: {
          id: true,
          userId: true,
          expiresAt: true,
          usedAt: true,
        },
      });

      if (
        !resetToken ||
        resetToken.usedAt ||
        resetToken.expiresAt <= now
      ) {
        return false;
      }

      // Mark the token as used only if it is still valid
      const updatedToken = await tx.passwordResetToken.updateMany({
        where: {
          id: resetToken.id,
          usedAt: null,
          expiresAt: {
            gt: now,
          },
        },
        data: {
          usedAt: now,
        },
      });

      if (updatedToken.count !== 1) {
        return false;
      }

      await tx.user.update({
        where: {
          id: resetToken.userId,
        },
        data: {
          passwordHash,
          tokenVersion: {
            increment: 1,
          },
        },
      });

      // Invalidate all other unused reset tokens for this user
      await tx.passwordResetToken.updateMany({
        where: {
          userId: resetToken.userId,
          usedAt: null,
        },
        data: {
          usedAt: now,
        },
      });
      await audit(tx, { id: resetToken.userId, role: "ANONYMOUS", ip: req.ip }, { action: "auth.password_reset", entityType: "User", entityId: resetToken.userId });

      return true;
    });

    if (!resetResult) {
      return res.status(400).json({
        message: "Invalid or expired password reset token",
      });
    }

    return res.status(200).json({
      message: "Password has been reset successfully",
    });
  } catch (error) {
    log("error", "auth.reset_password_failed", { error });

    return res.status(500).json({
      message: "Something went wrong while resetting your password",
    });
  }
};

// LOGOUT
// Works even when the session already expired: it always clears the cookie, and when the
// token is still valid it also invalidates every token issued for this user (tokenVersion).
export const logout = async (req: Request, res: Response) => {
  const token = readCookie(req, SESSION_COOKIE);
  try {
    if (token) {
      const decoded = jwt.verify(token, JWT_SECRET_VALUE, { algorithms: ["HS256"], audience: "mindwell-web" });
      if (typeof decoded === "object" && typeof decoded.sub === "string") {
        const user = await prisma.user.update({ where: { id: decoded.sub }, data: { tokenVersion: { increment: 1 } } });
        await audit(prisma, { id: user.id, role: user.role, ip: req.ip }, { action: "auth.logout", entityType: "User", entityId: user.id });
      }
    }
  } catch {
    // Expired or invalid token: nothing to invalidate.
  }
  clearSessionCookie(res);
  return res.status(200).json({ message: "Logged out successfully" });
};

// CURRENT USER
export const me = async (req: AuthRequest, res: Response) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user!.sub },
    select: {
      id: true, email: true, firstName: true, lastName: true, phone: true, role: true, accountStatus: true, createdAt: true, totpEnabledAt: true,
      therapistProfile: { select: { verificationStatus: true, professionalTitle: true } },
      patientProfile: { select: { patientCode: true } },
    },
  });
  if (!user) {
    clearSessionCookie(res);
    return res.status(401).json({ message: "User account not found", code: "UNAUTHENTICATED" });
  }
  const { therapistProfile, patientProfile, totpEnabledAt, ...rest } = user;
  return res.status(200).json({
    user: {
      ...rest,
      consentNeeded: await consentNeeded(user),
      ...(mayUseTwoFactor(user.role) ? { twoFactor: { enabled: totpEnabledAt != null, required: twoFactorRequired() } } : {}),
      ...(user.role === "THERAPIST" ? { therapistVerificationStatus: therapistProfile?.verificationStatus ?? "INCOMPLETE", professionalTitle: therapistProfile?.professionalTitle ?? null } : {}),
      ...(user.role === "PATIENT" ? { patientCode: patientProfile?.patientCode ?? (await ensurePatientCode(user.id)) } : {}),
    },
  });
};

// CONSENT: asked again after the terms or the privacy policy changed
export const giveConsent = async (req: AuthRequest, res: Response) => {
  const input = parse(consentSchema, req.body);
  const { sub: id, role } = req.user!;
  checkConsent(role, input);
  await prisma.$transaction((tx) => recordConsent(tx, { id, role, ip: req.ip }, input));
  return res.json({ consentNeeded: await consentNeeded({ id, role }) });
};

// CHANGE PASSWORD
export const changePassword = async (req: AuthRequest, res: Response) => {
  const result = changePasswordSchema.safeParse(req.body);
  if (!result.success) {
    return res.status(400).json({ message: "Validation failed", errors: result.error.issues });
  }
  const user = await prisma.user.findUnique({ where: { id: req.user!.sub }, select: { id: true, passwordHash: true, role: true } });
  if (!user || !(await comparePassword(result.data.currentPassword, user.passwordHash))) {
    return res.status(400).json({ message: "Your current password is incorrect", code: "WRONG_PASSWORD" });
  }
  const updated = await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(result.data.newPassword), tokenVersion: { increment: 1 } },
    select: { id: true, role: true, tokenVersion: true },
  });
  await audit(prisma, { id: updated.id, role: updated.role, ip: req.ip }, { action: "auth.password_changed", entityType: "User", entityId: updated.id });
  // Other devices are signed out; this one gets a fresh session.
  const accessToken = generateAccessToken(updated.id, updated.role, updated.tokenVersion);
  setSessionCookie(res, accessToken, tokenLifetimeMs(accessToken));
  return res.status(200).json({ message: "Password changed" });
};

// Patient codes: 9 random digits, unique.
async function generatePatientCode(): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = String(randomInt(100_000_000, 1_000_000_000));
    const taken = await prisma.patientProfile.findUnique({ where: { patientCode: code }, select: { id: true } });
    if (!taken) return code;
  }
  throw new Error("Could not generate a unique patient code");
}

/** Patients registered before patient profiles existed get one on first use. */
export async function ensurePatientCode(userId: string): Promise<string> {
  const existing = await prisma.patientProfile.findUnique({ where: { userId }, select: { patientCode: true } });
  if (existing) return existing.patientCode;
  const created = await prisma.patientProfile.create({ data: { userId, patientCode: await generatePatientCode() }, select: { patientCode: true } });
  return created.patientCode;
}
