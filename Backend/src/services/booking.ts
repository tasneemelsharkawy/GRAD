import { conflict } from "../lib/http.js";
import type { Prisma } from "../generated/prisma/client.js";

const MINUTE = 60_000;
const LONGEST_SESSION = 180; // minutes; the most a plan may have (routes/sessions.routes.ts)

/**
 * Refuses a time at which the therapist or the patient already has an open session. Call it in the transaction that
 * saves the session: the locks make two bookings for the same person wait for each other, so both can't find it free.
 */
export async function requireFreeTime(tx: Prisma.TransactionClient, plan: { therapistId: string; patientId: string; scheduledAt: Date; plannedMinutes: number; sessionId?: string }) {
  // Always in the same order, so that two bookings never wait for each other in a circle.
  for (const person of [plan.therapistId, plan.patientId].sort()) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${person}, 0))`;
  const start = plan.scheduledAt.getTime();
  const nearby = await tx.therapySession.findMany({
    where: {
      OR: [{ therapistId: plan.therapistId }, { patientId: plan.patientId }],
      status: { in: ["SCHEDULED", "IN_PROGRESS"] },
      scheduledAt: { gt: new Date(start - LONGEST_SESSION * MINUTE), lt: new Date(start + plan.plannedMinutes * MINUTE) },
      ...(plan.sessionId ? { id: { not: plan.sessionId } } : {}),
    },
    select: { scheduledAt: true, plannedMinutes: true },
  });
  // It doesn't say whose session it is: the patient may be seeing somebody else, and that is private.
  if (nearby.some((s) => s.scheduledAt.getTime() + s.plannedMinutes * MINUTE > start)) throw conflict("You or the patient already have a session at this time. Choose another time.", "TIME_TAKEN");
}
