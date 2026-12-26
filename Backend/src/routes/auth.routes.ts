
import { Router } from "express";
import {
  getAuthStatus,
  register,
  verifyEmail,
  login,
  forgotPassword,
  resetPassword,
  resendVerification,
  logout,
  me,
  changePassword,
  giveConsent,
} from "../controllers/auth.controller.js";

import {
  forgotPasswordRateLimiter,
  resetPasswordRateLimiter,
} from "../middleware/passwordResetRateLimit.middleware.js";

import { authenticate } from "../middleware/auth.middleware.js";
import { readCookie, SESSION_COOKIE } from "../lib/cookies.js";
import { authorize } from "../middleware/authorize.middleware.js";
import type { AuthRequest } from "../middleware/auth.middleware.js";
import { mailboxLimiter, registerLimiter, resendLimiter } from "../middleware/rateLimits.js";
import { changePasswordRateLimiter, loginAddressRateLimiter, loginRateLimiter } from "../middleware/loginRateLimit.middleware.js";
import rateLimit from "express-rate-limit";
import { forgotPasswordSchema } from "../validators/auth.validator.js";
import { prisma } from "../lib/prisma.js";
import { saveSignupDocument } from "../services/therapistDocuments.js";


const router = Router();

router.get("/", getAuthStatus);

router.post("/register", registerLimiter, register);

// The certificate and the national ID, sent right after the account is created on the last sign-up step.
const signupDocumentsLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 20, standardHeaders: "draft-8", legacyHeaders: false, message: { message: "Too many uploads. Please wait a while and try again.", code: "RATE_LIMITED" } });
router.post("/signup-documents", signupDocumentsLimiter, async (req, res) => { res.status(201).json(await saveSignupDocument(req)); });

// Lets the first sign-up screen tell people straight away that an email already has an account,
// instead of only at the last step. Rate-limited so it can't be used to scan for addresses.
const emailCheckRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { message: "Too many attempts. Please wait a few minutes and try again.", code: "RATE_LIMITED" },
});
router.post("/email-available", emailCheckRateLimiter, async (req, res) => {
  const parsed = forgotPasswordSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Enter a valid email address.", code: "VALIDATION_ERROR" });
  const existing = await prisma.user.findUnique({ where: { email: parsed.data.email }, select: { id: true } });
  return res.json({ available: !existing });
});

router.get("/verify-email", verifyEmail);
router.post("/resend-verification", resendLimiter, mailboxLimiter, resendVerification);

router.post("/login", loginAddressRateLimiter, loginRateLimiter, login);

router.post("/logout", logout);

router.get("/me", authenticate, me);

// Like /me, but answers { user: null } instead of 401 when nobody is signed in (used on page load).
router.get("/session", (req, res, next) => (readCookie(req, SESSION_COOKIE) ? authenticate(req, res, next) : res.json({ user: null })), me);

router.post("/consent", authenticate, giveConsent);

router.post("/change-password", authenticate, changePasswordRateLimiter, changePassword);

router.post(
  "/forgot-password",
  forgotPasswordRateLimiter,
  mailboxLimiter,
  forgotPassword
);

router.post(
  "/reset-password",
  resetPasswordRateLimiter,
  resetPassword
);

router.get(
  "/protected",
  authenticate,
  authorize("ADMIN"),
  (req: AuthRequest, res) => {
    res.status(200).json({
      message: "You have accessed an admin-only route",
      user: req.user,
    });
  }
);

export default router;
