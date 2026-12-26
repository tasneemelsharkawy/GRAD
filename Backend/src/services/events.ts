import { randomUUID } from "node:crypto";
import { prisma } from "../lib/prisma.js";
import type { Prisma } from "../generated/prisma/client.js";
import { publish } from "./sessionHub.js";

/**
 * Stores an event and shares it with the therapist's page. With a dedupeKey, an event that is already stored is skipped (returns null).
 * What has to happen because of the event goes into `effect`: it is saved together with the event or not at all, so a
 * stored event always means that the server also acted on it.
 */
export async function recordEvent(sessionId: string, source: "THERAPIST" | "VR_CLIENT" | "SYSTEM", type: string, payload?: Prisma.InputJsonValue, dedupeKey?: string, effect?: (tx: Prisma.TransactionClient) => Promise<void>) {
  const event = { id: randomUUID(), sessionId, source, type, payload: payload ?? null, createdAt: new Date() };
  const store = (tx: Prisma.TransactionClient) => tx.sessionEvent.createMany({ data: { id: event.id, sessionId, source, type, createdAt: event.createdAt, ...(payload !== undefined ? { payload } : {}), ...(dedupeKey ? { dedupeKey } : {}) }, skipDuplicates: true });
  const stored = effect
    ? await prisma.$transaction(async (tx) => { const result = await store(tx); if (result.count) await effect(tx); return result; })
    : await store(prisma);
  if (!stored.count) return null;
  publish(sessionId, { type: "session.event", event: { id: event.id, source: event.source, type: event.type, payload: event.payload, createdAt: event.createdAt.toISOString() } });
  return event;
}
