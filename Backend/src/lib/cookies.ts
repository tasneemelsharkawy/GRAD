import type { Request, Response } from "express";

export const SESSION_COOKIE = "mw_session";

export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) {
      try { return decodeURIComponent(part.slice(index + 1).trim()); } catch { return undefined; }
    }
  }
  return undefined;
}

const cookieOptions = () => ({
  httpOnly: true, // not readable by JavaScript, so the session can't be stolen by injected scripts
  sameSite: "lax" as const, // not sent on cross-site POSTs (CSRF protection)
  secure: process.env.NODE_ENV === "production",
  path: "/",
});

export function setSessionCookie(res: Response, token: string, maxAgeMs: number) {
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions(), maxAge: maxAgeMs });
}

export function clearSessionCookie(res: Response) {
  res.clearCookie(SESSION_COOKIE, cookieOptions());
}
