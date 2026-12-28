import type { NextFunction, Response } from "express";
import type { AuthRequest } from "../middleware/auth.middleware.js";

/*
 * Role-based permissions: the single place that says what each role may do.
 * A permission is only the first check. Every route that touches patient data also checks that the record belongs to
 * the caller, and for therapists that the patient still gives them access (see services/access.ts).
 */
export const PERMISSIONS = {
  "patients:read": ["THERAPIST"],
  "progress:read": ["THERAPIST"],
  "telemetry:read": ["THERAPIST"],
  "gate:manage": ["THERAPIST"],
  "recommendations:decide": ["THERAPIST"],
  "reports:manage": ["THERAPIST"],
  "homework:assign": ["THERAPIST"],
  "homework:perform": ["PATIENT"],
  "feedback:give": ["PATIENT"],
  // Safety. An administrator can stop a session and block a lost headset, and sees no clinical content while doing so.
  "sessions:kill": ["THERAPIST", "ADMIN"],
  "headset:revoke": ["THERAPIST", "ADMIN"],
  "sessions:attend": ["THERAPIST"],
  // The patient withdraws it, or tells the therapist, who records it.
  "consent:withdraw": ["PATIENT", "THERAPIST"],
  "safety:review": ["THERAPIST"],
  "crisis:see": ["PATIENT"],
  // Taking away a copy of their data, and asking for a correction, deletion or restriction.
  "data:own": ["PATIENT"],
  "two-factor:use": ["THERAPIST", "ADMIN"],
  // Administrators run the platform. They never see clinical content.
  "audit:read": ["ADMIN"],
  "retention:manage": ["ADMIN"],
  "flags:manage": ["ADMIN"],
  "two-factor:reset": ["ADMIN"],
  "therapists:manage": ["ADMIN"],
  "data-requests:handle": ["ADMIN"],
} as const satisfies Record<string, readonly ("ADMIN" | "THERAPIST" | "PATIENT")[]>;

export type Permission = keyof typeof PERMISSIONS;

export const can = (role: string, permission: Permission) => (PERMISSIONS[permission] as readonly string[]).includes(role);

// The label on the function lets the API spec read each route's permission from the running app (src/api/openapi.ts).
export const requirePermission = (permission: Permission) => Object.assign((req: AuthRequest, res: Response, next: NextFunction) => {
  if (!req.user) return res.status(401).json({ message: "Authentication is required", code: "UNAUTHENTICATED" });
  if (!can(req.user.role, permission)) return res.status(403).json({ message: "You do not have permission to access this resource", code: "FORBIDDEN" });
  return next();
}, { access: { permission, roles: PERMISSIONS[permission] as readonly string[] } });
