import { prisma } from "../lib/prisma.js";
import { json, summaryOf, historySelect } from "./clinical.js";
import { SYSTEM_ACTOR, audit } from "./audit.js";
import type { Actor } from "./audit.js";
import { logError } from "../lib/logger.js";

/*
 * Automatic deletion of data that is past its retention period (see docs/DATA_PROTECTION.md).
 * Raw headset events are deleted first; the per-session results they led to stay with the clinical record.
 * Clinical records themselves (sessions, notes, reports, homework) are never deleted automatically.
 */
const days = (name: string, fallback: number, minimum: number) => {
  const value = Number(process.env[name] || fallback);
  if (!Number.isInteger(value) || value < minimum) throw new Error(`${name} must be a whole number of days, at least ${minimum}`);
  return value;
};
export const retentionPolicy = () => ({
  telemetryDays: days("RETENTION_TELEMETRY_DAYS", 365, 1),
  notificationDays: days("RETENTION_NOTIFICATION_DAYS", 180, 1),
  auditDays: days("RETENTION_AUDIT_DAYS", 2190, 180),
  tokenDays: days("RETENTION_TOKEN_DAYS", 7, 1),
});

const LOCK_KEY = 728_114_001;
const BATCH = 200;

export async function runRetention(actor: Actor = SYSTEM_ACTOR) {
  const policy = retentionPolicy();
  const before = (n: number) => new Date(Date.now() - n * 86_400_000);

  // 1. Make sure every session keeps its results before its raw events go.
  const due = { status: { in: ["COMPLETED" as const, "CANCELLED" as const] }, telemetryPurgedAt: null, OR: [{ endedAt: { lt: before(policy.telemetryDays) } }, { endedAt: null, cancelledAt: { lt: before(policy.telemetryDays) } }] };
  const sessions = await prisma.therapySession.findMany({ where: due, take: BATCH, orderBy: { scheduledAt: "asc" }, select: historySelect });
  for (const s of sessions) await summaryOf(s);

  return prisma.$transaction(async (tx) => {
    // With several API instances only one cleans up at a time.
    const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(${LOCK_KEY}::bigint) AS locked`;
    if (!lock?.locked) return null;
    const ids = sessions.map((s) => s.id);
    const events = await tx.sessionEvent.deleteMany({ where: { sessionId: { in: ids } } });
    await tx.therapySession.updateMany({ where: { id: { in: ids } }, data: { telemetryPurgedAt: new Date() } });
    const notifications = await tx.notification.deleteMany({ where: { createdAt: { lt: before(policy.notificationDays) } } });
    const expired = { expiresAt: { lt: before(policy.tokenDays) } };
    const tokens = (await tx.emailVerificationToken.deleteMany({ where: expired })).count + (await tx.passwordResetToken.deleteMany({ where: expired })).count;
    // The audit log refuses deletions except in a transaction that says it is the retention job.
    await tx.$executeRaw`SELECT set_config('mindwell.audit_retention', 'on', true)`;
    const auditEntries = await tx.auditLog.deleteMany({ where: { createdAt: { lt: before(policy.auditDays) } } });
    const deleted = { telemetryEvents: events.count, telemetrySessions: ids.length, notifications: notifications.count, tokens, auditEntries: auditEntries.count };
    const run = await tx.retentionRun.create({ data: { policy: json(policy), deleted: json(deleted) } });
    await audit(tx, actor, { action: "retention.run", entityType: "RetentionRun", entityId: run.id, metadata: json(deleted) });
    return { run, more: sessions.length === BATCH };
  }, { timeout: 60_000 });
}

/** Runs shortly after start and then daily, in batches until nothing is left. */
export function scheduleRetention() {
  retentionPolicy(); // a wrong setting stops the server from starting instead of deleting the wrong data
  const run = async () => { try { while ((await runRetention())?.more) { /* next batch */ } } catch (error) { logError("retention.failed")(error); } };
  setTimeout(run, 60_000).unref();
  setInterval(run, 24 * 3600_000).unref();
}
