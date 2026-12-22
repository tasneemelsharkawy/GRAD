import { randomUUID } from "node:crypto";
import { prisma } from "../lib/prisma.js";
import type { Prisma } from "../generated/prisma/client.js";
import { publish } from "./sessionHub.js";

/** Stores an event and shares it with the therapist's page. With a dedupeKey, an event that is already stored is skipped (returns null). */
export async function recordEvent(sessionId: string, source: "THERAPIST" | "VR_CLIENT" | "SYSTEM", type: string, payload?: Prisma.InputJsonValue, dedupeKey?: string) {
  const event = { id: randomUUID(), sessionId, source, type, payload: payload ?? null, createdAt: new Date() };
  const stored = await prisma.sessionEvent.createMany({ data: { id: event.id, sessionId, source, type, createdAt: event.createdAt, ...(payload !== undefined ? { payload } : {}), ...(dedupeKey ? { dedupeKey } : {}) }, skipDuplicates: true });
  if (!stored.count) return null;
  publish(sessionId, { type: "session.event", event: { id: event.id, source: event.source, type: event.type, payload: event.payload, createdAt: event.createdAt.toISOString() } });
  return event;
}
