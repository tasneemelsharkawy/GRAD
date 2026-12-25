
import "dotenv/config";
import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { prisma } from "../lib/prisma.js";
import { readCookie, SESSION_COOKIE } from "../lib/cookies.js";
import { log } from "../lib/logger.js";
import { userLimiter, userWriteLimiter } from "./rateLimits.js";
import { mayUseTwoFactor, twoFactorRequired } from "../services/twoFactor.js";

const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET) {
  throw new Error("JWT_SECRET is not defined in environment variables");
}

type UserRole = "ADMIN" | "THERAPIST" | "PATIENT";

interface AuthTokenPayload {
  sub: string;
  role: UserRole;
  tokenVersion: number;
}

const isValidRole = (role: unknown): role is UserRole => {
  return (
    role === "ADMIN" ||
    role === "THERAPIST" ||
    role === "PATIENT"
  );
};

const PENDING_ALLOWED = new Set(["/api/auth/me", "/api/auth/session", "/api/auth/logout"]);

export interface AuthRequest extends Request {
  user?: {
    sub: string;
    role: UserRole;
  };
}

// Several routers are mounted on /api and each one starts with authenticate, so one request can pass it several times
// on its way to the router that answers. Only the first pass checks and counts toward the per-account limits:
// before, one click counted up to six times and people were told "too many requests" after a handful of clicks.
const AUTHENTICATED = Symbol("authenticated");

export const authenticate = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  if ((req as AuthRequest & { [AUTHENTICATED]?: true })[AUTHENTICATED] && req.user) return next();
  // Browsers send the httpOnly session cookie; other API clients may send "Authorization: Bearer <token>".
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : readCookie(req, SESSION_COOKIE);

  if (!token || token.includes(" ")) {
    return res.status(401).json({
      message: "Authentication token is required",
      code: "UNAUTHENTICATED",
    });
  }

  let decoded: AuthTokenPayload;

  try {
    const verified = jwt.verify(token, JWT_SECRET, {
      algorithms: ["HS256"],
      audience: "mindwell-web",
    });

    if (typeof verified !== "object" || verified === null) {
      return res.status(401).json({
        message: "Invalid authentication token",
      });
    }

    if (
      typeof verified.sub !== "string" ||
      verified.sub.length === 0 ||
      !isValidRole(verified.role) ||
      typeof verified.tokenVersion !== "number" ||
      !Number.isInteger(verified.tokenVersion) ||
      verified.tokenVersion < 0
    ) {
      return res.status(401).json({
        message: "Invalid authentication token",
      });
    }

    decoded = verified as AuthTokenPayload;
  } catch {
    return res.status(401).json({
      message: "Invalid or expired authentication token",
    });
  }

  try {
    const user = await prisma.user.findUnique({
      where: {
        id: decoded.sub,
      },
      select: {
        id: true,
        role: true,
        accountStatus: true,
        tokenVersion: true,
        totpEnabledAt: true,
      },
    });

    if (!user) {
      return res.status(401).json({
        message: "User account not found",
      });
    }

    // Signed in but the email isn't confirmed yet: only the session itself (who am I, sign out) is open.
    if (user.accountStatus === "PENDING_EMAIL_VERIFICATION") {
      const path = req.originalUrl.split("?")[0] ?? "";
      if (!PENDING_ALLOWED.has(path)) {
        return res.status(403).json({ message: "Please confirm your email address to continue.", code: "EMAIL_NOT_VERIFIED" });
      }
    } else if (user.accountStatus !== "ACTIVE") {
      return res.status(403).json({
        message: "Your account is not active",
      });
    }

    if (decoded.tokenVersion !== user.tokenVersion) {
      return res.status(401).json({
        message: "Session has expired. Please log in again.",
      });
    }

    // Without the second step, a therapist or administrator can only reach the account routes, to set it up.
    if (!user.totpEnabledAt && mayUseTwoFactor(user.role) && twoFactorRequired() && !req.originalUrl.startsWith("/api/auth/")) {
      return res.status(403).json({ message: "Set up two-step sign-in to continue.", code: "TWO_FACTOR_SETUP_REQUIRED" });
    }

    req.user = {
      sub: user.id,
      role: user.role,
    };
    (req as AuthRequest & { [AUTHENTICATED]?: true })[AUTHENTICATED] = true;

    // Only now is it known whose request this is. Each limiter answers by itself when there are too many.
    return void userLimiter(req, res, (error) => (error ? next(error) : void userWriteLimiter(req, res, next)));
  } catch (error) {
    log("error", "auth.middleware_failed", { error });

    return res.status(500).json({
      message: "Something went wrong during authentication",
    });
  }
};
