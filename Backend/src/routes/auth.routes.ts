
import { Router } from "express";
import {
  getAuthStatus,
  register,
  verifyEmail,
  login,
  forgotPassword,
  resetPassword,
  logout,
  me,
  changePassword,
} from "../controllers/auth.controller.js";

import {
  forgotPasswordRateLimiter,
  resetPasswordRateLimiter,
} from "../middleware/passwordResetRateLimit.middleware.js";

import { authenticate } from "../middleware/auth.middleware.js";
import { readCookie, SESSION_COOKIE } from "../lib/cookies.js";
import { authorize } from "../middleware/authorize.middleware.js";
import type { AuthRequest } from "../middleware/auth.middleware.js";
import { loginRateLimiter } from "../middleware/loginRateLimit.middleware.js";


const router = Router();

router.get("/", getAuthStatus);

router.post("/register", register);

router.get("/verify-email", verifyEmail);

router.post("/login", loginRateLimiter, login);

router.post("/logout", logout);

router.get("/me", authenticate, me);

// Like /me, but answers { user: null } instead of 401 when nobody is signed in (used on page load).
router.get("/session", (req, res, next) => (readCookie(req, SESSION_COOKIE) ? authenticate(req, res, next) : res.json({ user: null })), me);

router.post("/change-password", authenticate, loginRateLimiter, changePassword);

router.post(
  "/forgot-password",
  forgotPasswordRateLimiter,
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
