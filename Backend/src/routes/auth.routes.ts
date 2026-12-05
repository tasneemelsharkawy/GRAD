
import { Router } from "express";
import {
  getAuthStatus,
  register,
  verifyEmail,
  login,
  forgotPassword,
  resetPassword,
  logout,
} from "../controllers/auth.controller.js";

import {
  forgotPasswordRateLimiter,
  resetPasswordRateLimiter,
} from "../middleware/passwordResetRateLimit.middleware.js";

import { authenticate } from "../middleware/auth.middleware.js";
import { authorize } from "../middleware/authorize.middleware.js";
import type { AuthRequest } from "../middleware/auth.middleware.js";
import { loginRateLimiter } from "../middleware/loginRateLimit.middleware.js";


const router = Router();

router.get("/", getAuthStatus);

router.post("/register", register);

router.get("/verify-email", verifyEmail);

router.post("/login", loginRateLimiter, login);

router.post("/logout", authenticate, logout);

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
