import type { Request } from "express";
import { prisma } from "../lib/prisma.js";
import type { Prisma } from "../generated/prisma/client.js";
import { RULES_VERSION } from "./gate.js";

type Db = Prisma.TransactionClient | typeof prisma;
export type AuditEntry = {
  action: string;
  entityType?: string;
  entityId?: string;
  patientId?: string | null;
  reason?: string | null;
  metadata?: Prisma.InputJsonValue;
};
export type Actor = { id: string | null; role: string; ip?: string | undefined };

export const SYSTEM_ACTOR: Actor = { id: null, role: "SYSTEM" };
export const actorOf = (req: Request): Actor => {
  const user = (req as Request & { user?: { sub: string; role: string } }).user;
  return { id: user?.sub ?? null, role: user?.role ?? "ANONYMOUS", ip: req.ip };
};

/**
 * Adds an entry to the append-only audit log. Pass the transaction client when the entry must exist exactly when the
 * change does: approvals and overrides are always written this way, so an unlogged decision cannot happen.
 */
export async function audit(db: Db, actor: Actor, entry: AuditEntry) {
  await db.auditLog.create({
    data: {
      actorId: actor.id, actorRole: actor.role, action: entry.action, ip: actor.ip ?? null,
      entityType: entry.entityType ?? null, entityId: entry.entityId ?? null, patientId: entry.patientId ?? null,
      rulesVersion: RULES_VERSION, reason: entry.reason ?? null, ...(entry.metadata !== undefined ? { metadata: entry.metadata } : {}),
    },
  });
}

const recentViews = new Map<string, number>();
const VIEW_WINDOW_MS = 10 * 60_000;
/** Logs that someone opened a patient's record. Reloads of the same record within ten minutes count as one view. */
export async function auditView(req: Request, entry: AuditEntry) {
  const actor = actorOf(req);
  const key = `${actor.id}:${entry.action}:${entry.entityId}`;
  const now = Date.now();
  if (now - (recentViews.get(key) ?? 0) < VIEW_WINDOW_MS) return;
  if (recentViews.size > 5000) for (const [k, at] of recentViews) if (now - at >= VIEW_WINDOW_MS) recentViews.delete(k);
  await audit(prisma, actor, entry);
  recentViews.set(key, now);
}
