import type { NextFunction, Request, Response } from "express";
import type { ZodType } from "zod";
import { Prisma } from "../generated/prisma/client.js";
import { log, routeOf } from "./logger.js";

/** An error with an HTTP status and a stable machine-readable code for the frontend. */
export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string, public details?: unknown) {
    super(message);
  }
}

export const notFound = (what = "Resource") => new HttpError(404, `${what} not found`, "NOT_FOUND");
export const forbidden = (message = "You do not have permission to do this", code = "FORBIDDEN") => new HttpError(403, message, code);
export const conflict = (message: string, code = "CONFLICT") => new HttpError(409, message, code);

/** Parses input with a Zod schema; throws a 400 with the same shape the auth routes already use. */
export function parse<T>(schema: ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new HttpError(400, "Validation failed", "VALIDATION_ERROR",
      result.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })));
  }
  return result.data;
}

export const param = (req: Request, name: string) => {
  const value = req.params[name];
  if (typeof value !== "string" || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) throw notFound();
  return value;
};

/** Text the database can't store: a zero character, or half of a pair that makes one character. No real person types it. */
function unstorable(body: unknown) {
  const rest = [body]; // a list and not recursion: a body can be nested thousands of levels deep
  while (rest.length) {
    const value = rest.pop();
    if (typeof value === "string") { if (value.includes("\0") || !value.isWellFormed()) return true; }
    else if (typeof value === "object" && value !== null) for (const [key, inner] of Object.entries(value)) rest.push(key, inner);
  }
  return false;
}
export function rejectUnstorableText(req: Request, _res: Response, next: NextFunction) {
  if (/%00/.test(req.originalUrl) || unstorable(req.body)) throw new HttpError(400, "The request contains characters that can't be stored", "BAD_REQUEST");
  next();
}

// Express 5 forwards errors thrown in async handlers here.
export function errorHandler(error: unknown, req: Request, res: Response, _next: NextFunction) {
  if (error instanceof HttpError) {
    return res.status(error.status).json({ message: error.message, code: error.code, ...(error.details ? { errors: error.details } : {}) });
  }
  if (error instanceof SyntaxError && "body" in error) {
    return res.status(400).json({ message: "Request body is not valid JSON", code: "BAD_JSON" });
  }
  if (typeof error === "object" && error && "type" in error && (error as { type?: string }).type === "entity.too.large") {
    return res.status(413).json({ message: "The request is too large", code: "TOO_LARGE" });
  }
  // A broken address, or a body in an encoding the server doesn't know. "expose" marks errors that Express made for the caller.
  if (error instanceof URIError || (error instanceof Error && "expose" in error && error.expose === true)) {
    const unsupported = "status" in error && error.status === 415;
    return res.status(unsupported ? 415 : 400).json(unsupported ? { message: "The format of the request is not supported", code: "UNSUPPORTED_FORMAT" } : { message: "The request can't be read", code: "BAD_REQUEST" });
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
    return res.status(404).json({ message: "Resource not found", code: "NOT_FOUND" });
  }
  log("error", "http.unhandled_error", { method: req.method, route: routeOf(req), error });
  return res.status(500).json({ message: "Something went wrong. Please try again.", code: "INTERNAL_ERROR" });
}

/** Drops undefined keys (the project uses exactOptionalPropertyTypes, and Prisma treats undefined as "leave unchanged"). */
export function defined<T extends Record<string, unknown>>(obj: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(obj).filter(([, value]) => value !== undefined)) as { [K in keyof T]?: Exclude<T[K], undefined> };
}
