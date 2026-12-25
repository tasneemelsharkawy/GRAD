
import type { Response, NextFunction } from "express";
import type { AuthRequest } from "./auth.middleware.js";

type UserRole = "ADMIN" | "THERAPIST" | "PATIENT";

export const authorize = (...allowedRoles: UserRole[]) => {
  // The label is read by the API spec (src/api/openapi.ts).
  return Object.assign((
    req: AuthRequest,
    res: Response,
    next: NextFunction
  ) => {
    if (!req.user) {
      return res.status(401).json({
        message: "Authentication is required",
        code: "UNAUTHENTICATED",
      });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        message: "You do not have permission to access this resource",
        code: "FORBIDDEN",
      });
    }

    next();
  }, { access: { roles: allowedRoles as readonly string[] } });
};
