/*
 * The security headers of the website. The API sends its own, stricter ones (Backend/src/middleware/securityHeaders…).
 *
 * `vite preview` uses them, so a mistake shows up before a release. In production the program that serves `dist` must
 * send them. Print them for that:   node scripts/security-headers.mjs          (name: value, one per line)
 *                                   node scripts/security-headers.mjs nginx    (ready for an nginx "location")
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Built from index.html, so an edit of the small script in it can't silently break the page. */
export function securityHeaders(html = readFileSync(new URL("../index.html", import.meta.url), "utf8"), api = process.env.VITE_API_BASE_URL ?? "") {
  const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash("sha256").update(m[1].replace(/\r\n/g, "\n")).digest("base64")}'`);
  const policy = {
    "default-src": ["'self'"],
    "script-src": ["'self'", ...inline], // no 'unsafe-inline': a script smuggled into a page doesn't run
    "style-src": ["'self'", "https://fonts.googleapis.com"],
    "font-src": ["'self'", "https://fonts.gstatic.com"],
    "img-src": ["'self'", "data:", "blob:", "https://*.tile.openstreetmap.org"], // the clinic map
    "connect-src": ["'self'", "https://nominatim.openstreetmap.org", "https://photon.komoot.io", ...(api ? [new URL(api).origin] : [])],
    "worker-src": ["'self'", "blob:"],
    "object-src": ["'none'"], "base-uri": ["'none'"], "form-action": ["'self'"],
    "frame-ancestors": ["'none'"], // nobody can put the site in a frame and trick somebody into a click
  };
  return {
    "Content-Security-Policy": Object.entries(policy).map(([k, v]) => `${k} ${v.join(" ")}`).join("; "),
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let html; // the built page is what gets served
  try { html = readFileSync(new URL("../dist/index.html", import.meta.url), "utf8"); } catch { /* not built yet: the source has the same script */ }
  for (const [name, value] of Object.entries(securityHeaders(html))) console.log(process.argv[2] === "nginx" ? `add_header ${name} "${value}" always;` : `${name}: ${value}`);
}
