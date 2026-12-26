import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import type { Request } from "express";
import type { AuthRequest } from "./auth.middleware.js";

const options = {
  windowMs: 15 * 60 * 1000,

  // Only failed attempts count toward the limit.
  skipSuccessfulRequests: true,

  standardHeaders: "draft-8",
  legacyHeaders: false,

  message: {
    message: "Too many login attempts. Please try again after 15 minutes.",
    code: "RATE_LIMITED",
  },
} as const;

const address = (req: Request) => ipKeyGenerator(req.ip ?? "");

/** Guessing one password. Counted per account and address: a whole clinic can share one address. */
export const loginRateLimiter = rateLimit({
  ...options,
  limit: 5,
  keyGenerator: (req) => `${address(req)} ${typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : ""}`,
});

/** Guessing the passwords of many accounts from one address. */
export const loginAddressRateLimiter = rateLimit({
  ...options,
  limit: () => { const value = Number(process.env.RATE_LIMIT_SIGN_IN_ADDRESS); return value > 0 ? value : 50; },
});

/** The current password, asked for again when somebody changes it. Reached through `authenticate`. */
export const changePasswordRateLimiter = rateLimit({
  ...options,
  limit: 5,
  keyGenerator: (req) => (req as AuthRequest).user!.sub,
});
