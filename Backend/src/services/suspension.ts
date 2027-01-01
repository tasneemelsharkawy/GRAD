import { prisma } from "../lib/prisma.js";
import { conflict, notFound } from "../lib/http.js";
import { sendAccountPausedEmail } from "../utils/mailer.js";
import { audit, type Actor } from "./audit.js";
import { cancelPlannedSessions, endRunningSessions } from "./endSession.js";
import { notify } from "./notify.js";
import { publish } from "./sessionHub.js";

/*
 * An administrator suspends a therapist: a licence was withdrawn, or there is a serious complaint. They are signed out
 * everywhere at once, a running session ends and the headset goes to its calm state, and planned sessions are cancelled.
 * The patients are told, without the reason. Nothing is deleted, and lifting the suspension gives the access back.
 */
export async function suspendTherapist(actor: Actor, userId: string, reason: string) {
  const user = await prisma.user.findFirst({ where: { id: userId, role: "THERAPIST" }, select: { email: true, firstName: true, lastName: true } });
  if (!user) throw notFound("Therapist");
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.user.updateMany({ where: { id: userId, accountStatus: "ACTIVE" }, data: { accountStatus: "SUSPENDED", tokenVersion: { increment: 1 } } });
    if (!count) throw conflict("Only an active account can be suspended.", "INVALID_STATUS");
    await audit(tx, actor, { action: "account.suspended", entityType: "User", entityId: userId, reason });
  });
  const cancelled = await cancelPlannedSessions({ therapistId: userId }, "Therapist not available");
  const ended = await endRunningSessions({ therapistId: userId }, "ACCESS_ENDED", actor);
  for (const s of [...cancelled, ...ended.sessions]) publish(s.id, { type: "access.revoked" });
  const name = `${user.firstName} ${user.lastName}`;
  const patients = new Set([...cancelled, ...ended.sessions].map((s) => s.patientId));
  for (const id of patients) await notify(id, "therapist.unavailable", "Your sessions were cancelled", `${name} is not available on MindScene at the moment. Your sessions with them were cancelled. Contact support if you need help.`, "/patient/sessions", { name });
  void sendAccountPausedEmail(user.email);
  return { endedSessions: ended.sessions.length, cancelledSessions: cancelled.length, headsetSilent: ended.headsetSilent };
}

export async function reinstateTherapist(actor: Actor, userId: string, reason: string) {
  await prisma.$transaction(async (tx) => {
    if (!(await tx.user.findFirst({ where: { id: userId, role: "THERAPIST" }, select: { id: true } }))) throw notFound("Therapist");
    const { count } = await tx.user.updateMany({ where: { id: userId, accountStatus: "SUSPENDED" }, data: { accountStatus: "ACTIVE", tokenVersion: { increment: 1 } } });
    if (!count) throw conflict("This account is not suspended.", "INVALID_STATUS");
    await audit(tx, actor, { action: "account.reinstated", entityType: "User", entityId: userId, reason });
  });
}
