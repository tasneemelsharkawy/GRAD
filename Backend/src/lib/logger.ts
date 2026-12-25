import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac, randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { JWT_SECRET_VALUE } from "../utils/jwt.js";

/*
 * Structured logging: one JSON object per line, so that a log service can search and count without guessing.
 * Lines never contain names, e-mail addresses, request bodies or full addresses (an address can hold a record's id):
 * the route is logged as its pattern, and the user as a keyed hash that is the same for all of that user's requests.
 */
type Level = "info" | "warn" | "error";
type Fields = Record<string, unknown>;

const context = new AsyncLocalStorage<{ requestId: string }>();
let sink = (level: Level, line: string) => { (level === "info" ? process.stdout : process.stderr).write(`${line}\n`); };
/** Tests read the log through this. */
export const setLogSink = (next: typeof sink) => { const before = sink; sink = next; return before; };

const describe = (error: unknown) => (error instanceof Error ? { name: error.name, message: error.message, stack: error.stack } : { message: String(error) });

export function log(level: Level, event: string, fields: Fields = {}) {
  const { error, ...rest } = fields;
  const requestId = context.getStore()?.requestId;
  sink(level, JSON.stringify({ time: new Date().toISOString(), level, event, ...(requestId ? { requestId } : {}), ...rest, ...(error !== undefined ? { error: describe(error) } : {}) }));
}
/** For intervals and background work: `job().catch(logError("vr.sweep_failed"))`. */
export const logError = (event: string) => (error: unknown) => log("error", event, { error });

/** The same user always gets the same hash, but the hash can't be turned back into the user without the key. */
export const hashUser = (id: string) => createHmac("sha256", process.env.LOG_HASH_KEY || JWT_SECRET_VALUE).update(id).digest("hex").slice(0, 16);

/**
 * The route as it is written in the code, e.g. /api/sessions/:id. Express has forgotten where the router was mounted by
 * the time a request ends, so the fixed part in front comes from the address: it never contains an id.
 */
export function routeOf(req: Request) {
  if (typeof req.route?.path !== "string") return "unmatched";
  const parts = (text: string) => text.split("?")[0]!.split("/").filter(Boolean);
  const pattern = parts(req.route.path);
  const address = parts(req.originalUrl);
  return `/${[...address.slice(0, address.length - pattern.length), ...pattern].join("/")}`;
}

/** Gives each request an id (also sent back as X-Request-Id) and logs it when it ends. */
export function requestLogger(req: Request, res: Response, next: NextFunction) {
  const given = req.headers["x-request-id"];
  const requestId = typeof given === "string" && /^[\w-]{8,64}$/.test(given) ? given : randomUUID();
  res.setHeader("X-Request-Id", requestId);
  const started = process.hrtime.bigint();
  res.once("close", () => {
    const user = (req as Request & { user?: { sub: string } }).user;
    const pattern = req.route?.path as string | undefined;
    const quiet = pattern === "/health" || pattern === "/ready";
    if (quiet && res.statusCode < 400) return; // a monitor asks every few seconds
    log(res.statusCode >= 500 ? "error" : "info", "http.request", {
      requestId, method: req.method, route: routeOf(req), status: res.statusCode,
      durationMs: Math.round(Number(process.hrtime.bigint() - started) / 1e6), userHash: user ? hashUser(user.sub) : null,
    });
  });
  context.run({ requestId }, next);
}
