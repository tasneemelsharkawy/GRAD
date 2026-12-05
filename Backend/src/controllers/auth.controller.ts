
import { Request, Response } from "express";
import { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import { hashPassword, comparePassword } from "../utils/password.js";
import { generateToken, hashToken } from "../utils/token.js";
import { generateAccessToken } from "../utils/jwt.js";
import type { AuthRequest } from "../middleware/auth.middleware.js";
import {
  registerSchema,
  verifyEmailSchema,
  loginSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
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

  try {
    const { password, ...userData } = result.data;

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
                  create: {},
                },
              }
            : {}),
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

      await tx.emailVerificationToken.create({
        data: {
          userId: newUser.id,
          tokenHash,
          expiresAt,
        },
      });

      return newUser;
    });

    // Development-only token logging
    if (process.env.NODE_ENV === "development") {
      console.log("Email Verification Token:", verificationToken);
    }

    return res.status(201).json({
      message: "Account created successfully",
      user,
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return res.status(409).json({
        message: "An account with this email already exists",
      });
    }

    console.error("Registration error:", error);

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

    console.error("Email verification error:", error);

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
      return res.status(401).json({
        message: "Invalid email or password",
      });
    }

    // Check email verification
    if (
      !user.emailVerifiedAt ||
      user.accountStatus === "PENDING_EMAIL_VERIFICATION"
    ) {
      return res.status(403).json({
        message: "Please verify your email before logging in",
      });
    }

    // Check account status
    if (user.accountStatus === "SUSPENDED") {
      return res.status(403).json({
        message: "Your account has been suspended",
      });
    }

    if (user.accountStatus === "DEACTIVATED") {
      return res.status(403).json({
        message: "Your account has been deactivated",
      });
    }

    if (user.accountStatus !== "ACTIVE") {
      return res.status(403).json({
        message: "Your account is not active",
      });
    }

    // Generate an access token
    const accessToken = generateAccessToken(
      user.id,
      user.role,
      user.tokenVersion
    );

    // Return safe user information
    return res.status(200).json({
      message: "Login successful",
      accessToken,
      tokenType: "Bearer",
      expiresIn: process.env.JWT_EXPIRES_IN || "15m",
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
    console.error("Login error:", error);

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

    // Development-only token logging
    if (process.env.NODE_ENV === "development") {
      console.log("Password Reset Token:", resetToken);
    }

    return res.status(200).json(successResponse);
  } catch (error) {
    console.error("Forgot password error:", error);

    return res.status(500).json({
      message: "Something went wrong while processing your request",
    });
  }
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
    console.error("Reset password error:", error);

    return res.status(500).json({
      message: "Something went wrong while resetting your password",
    });
  }
};

// LOGOUT
export const logout = async (req: AuthRequest, res: Response) => {
  try {
    await prisma.user.update({
      where: {
        id: req.user!.sub,
      },
      data: {
        tokenVersion: {
          increment: 1,
        },
      },
    });

    return res.status(200).json({
      message: "Logged out successfully",
    });
  } catch (error) {
    console.error("Logout error:", error);

    return res.status(500).json({
      message: "Something went wrong while logging out",
    });
  }
};
