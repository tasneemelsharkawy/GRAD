import type { Request } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import type { AuthRequest } from "./auth.middleware.js";

/*
 * General limits, on top of the strict ones for sign-in, codes, pairing and the contact form. docs/THREAT_MODEL.md lists all.
 *
 * They are meant for programs, not people: a busy therapist stays far below them. What keeps a patient safe is never
 * limited. An emergency stop that answers "too many requests" would be worse than any flood.
 */
const setting = (name: string, normal: number) => () => { const value = Number(process.env[name]); return value > 0 ? value : normal; };
const message = { message: "Too many requests. Please wait a minute and try again.", code: "RATE_LIMITED" };
const options = { standardHeaders: "draft-8", legacyHeaders: false, message } as const;
const MINUTE = 60_000;

/** Everything a running session needs: stopping, easing, withdrawing consent, blocking a headset, "the therapist is here". */
const SAFETY = /^\/api\/sessions\/[^/]+\/(kill|withdraw-consent|complete|presence|commands|vr)(\/|$)/;
const pathOf = (req: Request) => req.originalUrl.split("?")[0]!;
const isSafety = (req: Request) => SAFETY.test(pathOf(req));
const isHeadset = (req: Request) => pathOf(req).startsWith("/api/vr/");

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
export const resendLimiter = rateLimit({ ...options, windowMs: 15 * MINUTE, limit: 5 });
/** Emails to one mailbox, wherever the requests come from, so that nobody can flood somebody else's inbox. */
export const mailboxLimiter = rateLimit({
  ...options, windowMs: 60 * MINUTE, limit: setting("RATE_LIMIT_MAILBOX", 5),
  keyGenerator: (req) => (typeof req.body?.email === "string" ? `mail:${req.body.email.trim().toLowerCase()}` : ipKeyGenerator(req.ip ?? "")),
});
/** Uploads are the largest requests (5 MB) and stay on the disk. */
export const uploadLimiter = rateLimit({ ...options, windowMs: 60 * MINUTE, limit: setting("RATE_LIMIT_UPLOADS", 30), keyGenerator: byUser });
