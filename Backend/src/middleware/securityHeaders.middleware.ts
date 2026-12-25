import type { NextFunction, Request, Response } from "express";

/*
 * Standard security headers. The API answers with JSON and documents, never with a page, so its content policy can
 * forbid everything. The website is served separately and has its own, wider policy (Frontend/scripts/security-headers.mjs).
 */
export const API_CSP = "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export function securityHeaders(req: Request, res: Response, next: NextFunction) {
  res.setHeader("Content-Security-Policy", API_CSP);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  // For browsers that don't know frame-ancestors.
  res.setHeader("X-Frame-Options", "DENY");
  // Browsers ignore this over plain HTTP, and on a developer's computer it would force HTTPS on localhost.
  if (req.secure || process.env.NODE_ENV === "production") res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  // Patient records must not stay in browser or proxy caches.
  if (req.path.startsWith("/api/")) res.setHeader("Cache-Control", "private, no-store");
  // Headset telemetry and records travel only over HTTPS when this is on (recommended in production).
  if (process.env.REQUIRE_HTTPS === "true" && !req.secure && !["/health", "/ready"].includes(req.path)) return res.status(403).json({ message: "Use HTTPS", code: "HTTPS_REQUIRED" });
  return next();
}
