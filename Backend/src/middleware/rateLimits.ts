import type { Request } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import type { AuthRequest } from "./auth.middleware.js";

/*
 * General limits, on top of the strict ones for sign-in, codes, pairing and the contact form. docs/THREAT_MODEL.md lists all.
 *
 * They are meant for programs, not people: a busy therapist stays far below them. What keeps a patient safe is never
 * limited. An emergency stop that answers "too many requests" would be worse than any flood.
 */
const MINUTE = 60_000;
const setting = (name: string, normal: number) => () => { const value = Number(process.env[name]); return value > 0 ? value : normal; };
// Says how long to wait for real: "a minute" was wrong for the limits that count per 15 minutes or per hour.
const message = (req: Request) => {
  const reset = (req as Request & { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime;
  const minutes = reset ? Math.max(1, Math.ceil((reset.getTime() - Date.now()) / MINUTE)) : 1;
  return { message: minutes === 1 ? "Too many requests. Please wait a minute and try again." : `Too many requests. Please wait ${minutes} minutes and try again.`, code: "RATE_LIMITED", retryAfterMinutes: minutes };
};
const options = { standardHeaders: "draft-8", legacyHeaders: false, message } as const;

/** Everything a running session needs: stopping, easing, withdrawing consent, blocking a headset, "the therapist is here". */
const SAFETY = /^\/api\/sessions\/[^/]+\/(kill|withdraw-consent|complete|presence|commands|vr)(\/|$)/;
const pathOf = (req: Request) => req.originalUrl.split("?")[0]!;
const isSafety = (req: Request) => SAFETY.test(pathOf(req));
const isHeadset = (req: Request) => pathOf(req).startsWith("/api/vr/");

/** Development without a mail server: no email leaves the computer, so there is no inbox to flood and nothing to limit. */
const noMailServer = () => process.env.NODE_ENV === "development" && !process.env.SMTP_URL;

/** One address, signed in or not. High, because a whole clinic can share one address. */
export const addressLimiter = rateLimit({ ...options, windowMs: MINUTE, limit: setting("RATE_LIMIT_ADDRESS", 1200), skip: (req) => isSafety(req) || isHeadset(req) });

/** Headsets ask every 2 seconds, so only refused requests count: a working headset can never reach this. */
export const headsetLimiter = rateLimit({ ...options, windowMs: MINUTE, limit: setting("RATE_LIMIT_HEADSET_ERRORS", 300), skipSuccessfulRequests: true, skip: (req) => !isHeadset(req) });

const byUser = (req: Request) => (req as AuthRequest).user!.sub;
/** One account, wherever it is signed in. Reached through `authenticate`. */
export const userLimiter = rateLimit({ ...options, windowMs: MINUTE, limit: setting("RATE_LIMIT_USER", 600), keyGenerator: byUser, skip: isSafety });
export const userWriteLimiter = rateLimit({ ...options, windowMs: MINUTE, limit: setting("RATE_LIMIT_USER_WRITES", 120), keyGenerator: byUser, skip: (req) => isSafety(req) || req.method === "GET" || req.method === "HEAD" });

/** New accounts from one address: enough for a clinic that signs up its patients on one afternoon. */
export const registerLimiter = rateLimit({ ...options, windowMs: 60 * MINUTE, limit: setting("RATE_LIMIT_REGISTER", 20), skipFailedRequests: true });
/** "Send the link again" from one address. Separate from "forgot password", so that one never uses up the tries of the other. */
export const resendLimiter = rateLimit({ ...options, windowMs: 15 * MINUTE, limit: 5, skip: () => noMailServer() });
/** Emails to one mailbox, wherever the requests come from, so that nobody can flood somebody else's inbox. */
export const mailboxLimiter = rateLimit({
  ...options, windowMs: 60 * MINUTE, limit: setting("RATE_LIMIT_MAILBOX", 5), skip: () => noMailServer(),
  keyGenerator: (req) => (typeof req.body?.email === "string" ? `mail:${req.body.email.trim().toLowerCase()}` : ipKeyGenerator(req.ip ?? "")),
});
/** Uploads are the largest requests (5 MB) and stay on the disk. */
export const uploadLimiter = rateLimit({ ...options, windowMs: 60 * MINUTE, limit: setting("RATE_LIMIT_UPLOADS", 30), keyGenerator: byUser });
