
import rateLimit from "express-rate-limit";

export const loginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,

  limit: 5,

  // Only failed attempts count toward the limit.
  skipSuccessfulRequests: true,

  standardHeaders: "draft-8",
  legacyHeaders: false,

  message: {
    message: "Too many login attempts. Please try again after 15 minutes.",
    code: "RATE_LIMITED",
  },
});
