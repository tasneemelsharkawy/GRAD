
import "dotenv/config";
import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { prisma } from "../lib/prisma.js";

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

export interface AuthRequest extends Request {
  user?: {
    sub: string;
    role: UserRole;
  };
}

export const authenticate = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({
      message: "Authentication token is required",
    });
  }

  const token = authHeader.slice(7).trim();

  if (!token || token.includes(" ")) {
    return res.status(401).json({
      message: "Invalid authentication token",
    });
  }

  let decoded: AuthTokenPayload;

  try {
    const verified = jwt.verify(token, JWT_SECRET, {
      algorithms: ["HS256"],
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
      },
    });

    if (!user) {
      return res.status(401).json({
        message: "User account not found",
      });
    }

    if (user.accountStatus !== "ACTIVE") {
      return res.status(403).json({
        message: "Your account is not active",
      });
    }

    if (decoded.tokenVersion !== user.tokenVersion) {
      return res.status(401).json({
        message: "Session has expired. Please log in again.",
      });
    }

    req.user = {
      sub: user.id,
      role: user.role,
    };

    return next();
  } catch (error) {
    console.error("Authentication middleware error:", error);

    return res.status(500).json({
      message: "Something went wrong during authentication",
    });
  }
};
