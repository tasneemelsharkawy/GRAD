import { prisma } from "../lib/prisma.js";
import { recordEvent } from "./events.js";
import { defaultConfig } from "../scenes/catalog.js";
import type { ParameterDefinition, SceneConfig } from "../scenes/catalog.js";
import type { Prisma } from "../generated/prisma/client.js";
import { makesHarder } from "./exposure.js";
import { sceneParameters } from "./scenes.js";
import { publish } from "./sessionHub.js";
import { therapistAway } from "./presence.js";

/*
 * Delivery of scene changes to the headset.
 *
 * The answer to "give me my commands" can get lost, so a command that was handed over is not yet a command that
 * arrived. One without a result is handed over again, but only when it cannot raise the exposure: an increase must
 * never happen at a moment the therapist did not choose. Whatever stays without a result becomes UNCONFIRMED, which
 * the therapist sees and can send again.
 *
 * All times are the server's own: when it approved, handed over or last heard something. A headset's clock can be
 * hours wrong, so nothing the headset says about the time counts here.
 *
 * An increase is meant for this moment. One that waited too long, or was meant for a headset that was paired before
 * this one, is thrown away (EXPIRED) and never replayed; while the therapist is away it is held back. Easing changes
 * have no such limit: a pause that arrives late is still a pause.
 */
// Both limits are explained in docs/VR_INTEGRATION.md ("Why 12 seconds, and why 45"). They follow from the headset's timing.
const INCREASE_WINDOW_MS = 45_000; // 30 s until a headset counts as gone + 8 s request timeout + 2 s + 5 s to spare
const RESEND_AFTER_MS = 5_000; // the headset asks every 2 seconds and reports a result right away
const CONFIRM_TIMEOUT_MS = 12_000; // 8 s request timeout + 2 s until the next request + 2 s to spare
const MAX_DELIVERIES = 3;
/** How long a proposal of the assistant can be approved. It was made for that moment, like every increase. */
export const PROPOSAL_WINDOW_MS = 60_000;

type Changes = { parameter: string; value: unknown }[];
const asRecord = (changes: unknown) => Object.fromEntries((changes as Changes).map((c) => [c.parameter, c.value]));

/** True when a change makes the scene harder than the current settings (also darker, stormier or louder), or resumes a paused one. */
export const isIncrease = (parameters: ParameterDefinition[], changes: Record<string, unknown>, current: SceneConfig) =>
  changes.pauseExposure === false || parameters.some((def) => def.key in changes && makesHarder(def, current[def.key] ?? def.default, changes[def.key]));

/** The commands the headset should carry out now, marked as delivered. */
export async function takeCommands(sessionId: string) {
  const session = await prisma.therapySession.findUniqueOrThrow({
    where: { id: sessionId },
    select: { status: true, therapistSeenAt: true, therapistDisconnectedAt: true, vrConnectedAt: true, sceneConfig: true, scene: { select: { parameters: true } }, commands: { where: { status: { in: ["APPROVED", "DELIVERED", "UNCONFIRMED", "APPLIED"] } }, orderBy: { approvedAt: "asc" } } },
  });
  const parameters = session.scene ? sceneParameters(session.scene) : [];
  const current = (session.sceneConfig as SceneConfig | null) ?? defaultConfig(parameters);
  const now = Date.now();
  const again = (c: (typeof session.commands)[number], index: number) => {
    if (c.status !== "DELIVERED" || c.deliveries >= MAX_DELIVERIES || !c.deliveredAt || now - c.deliveredAt.getTime() < RESEND_AFTER_MS) return false;
    const changes = asRecord(c.changes);
    // A newer change of the same setting replaces this one.
    const replaced = session.commands.slice(index + 1).some((newer) => (newer.changes as Changes).some((x) => x.parameter in changes));
    return !replaced && !isIncrease(parameters, changes, current);
  };
  const away = therapistAway(session);
  const taken = [];
  for (const [index, command] of session.commands.entries()) {
    if (command.status !== "APPROVED" && !again(command, index)) continue;
    if (command.status === "APPROVED" && isIncrease(parameters, asRecord(command.changes), current)) {
      const approvedAt = (command.approvedAt ?? command.createdAt).getTime();
      if (now - approvedAt > INCREASE_WINDOW_MS || (session.vrConnectedAt && approvedAt < session.vrConnectedAt.getTime())) {
        const { count } = await prisma.sceneCommand.updateMany({ where: { id: command.id, status: "APPROVED" }, data: { status: "EXPIRED", completedAt: new Date() } });
        if (count) {
          await recordEvent(sessionId, "SYSTEM", "command.expired", { commandId: command.id });
          publish(sessionId, { type: "command.updated", command: { id: command.id, status: "EXPIRED" } });
        }
        continue;
      }
      if (away) continue;
    }
    // Only if nothing happened to it meanwhile, such as a stop request that cancelled it.
    const { count } = await prisma.sceneCommand.updateMany({
      where: { id: command.id, status: command.status, deliveries: command.deliveries },
      data: { status: "DELIVERED", deliveredAt: new Date(), deliveries: { increment: 1 } },
    });
    if (!count) continue;
    taken.push(command);
    publish(sessionId, { type: "command.updated", command: { id: command.id, status: "DELIVERED" } });
  }
  return taken;
}

/** After a stop request, changes still waiting for the headset that would raise the exposure are cancelled. Easing ones stay. Returns their ids, to publish once it is saved. */
export async function cancelWaitingIncreases(tx: Prisma.TransactionClient, sessionId: string) {
  const cancelled: string[] = [];
  const session = await tx.therapySession.findUniqueOrThrow({ where: { id: sessionId }, include: { scene: true, commands: { where: { status: "APPROVED" } } } });
  if (!session.scene) return cancelled;
  const parameters = sceneParameters(session.scene);
  const current = (session.sceneConfig as SceneConfig | null) ?? defaultConfig(parameters);
  for (const command of session.commands) {
    if (!isIncrease(parameters, asRecord(command.changes), current)) continue;
    const { count } = await tx.sceneCommand.updateMany({ where: { id: command.id, status: "APPROVED" }, data: { status: "EXPIRED", completedAt: new Date() } });
    if (count) cancelled.push(command.id);
  }
  return cancelled;
}

/**
 * Takes the session's row for this transaction, so that a proposal or an approval and a patient's stop can't pass each other
 * unseen: one of them waits until the other is saved.
 */
export const lockSession = (tx: Prisma.TransactionClient, sessionId: string) => tx.$queryRaw`SELECT 1 FROM "TherapySession" WHERE "id" = ${sessionId}::uuid FOR UPDATE`;

/** Proposals still waiting for a decision are thrown away: the patient stopped or paused, or another headset was paired. Returns their ids, to publish once it is saved. */
export async function expireProposals(tx: Prisma.TransactionClient, sessionId: string) {
  const expired = await tx.sceneCommand.updateManyAndReturn({ where: { sessionId, status: "PROPOSED" }, data: { status: "EXPIRED", completedAt: new Date() }, select: { id: true } });
  return expired.map((c) => c.id);
}

/** The patient stopped or paused since then. An answer the model was still working on is thrown away as well. */
export async function patientStoppedSince(tx: Prisma.TransactionClient, sessionId: string, since: Date) {
  const events = await tx.sessionEvent.findMany({ where: { sessionId, createdAt: { gte: since }, type: { in: ["vr.patient.stop_requested", "vr.scene.paused"] } }, select: { type: true, payload: true } });
  return events.some((e) => e.type === "vr.patient.stop_requested" || (e.payload as { by?: unknown } | null)?.by === "patient");
}

/** Marks proposals nobody decided on in time. Runs on an interval; the approval checks the age itself. */
export async function expireOldProposals() {
  const expired = await prisma.sceneCommand.updateManyAndReturn({ where: { status: "PROPOSED", createdAt: { lt: new Date(Date.now() - PROPOSAL_WINDOW_MS) } }, data: { status: "EXPIRED", completedAt: new Date() }, select: { id: true, sessionId: true } });
  for (const { id, sessionId } of expired) {
    await recordEvent(sessionId, "SYSTEM", "command.expired", { commandId: id });
    publish(sessionId, { type: "command.updated", command: { id, status: "EXPIRED" } });
  }
}

/** Tells therapists about changes the headset never answered. Runs on an interval. */
export async function flagUnconfirmedCommands() {
  const cutoff = new Date(Date.now() - CONFIRM_TIMEOUT_MS);
  const silent = await prisma.sceneCommand.findMany({ where: { status: "DELIVERED", deliveredAt: { lt: cutoff } }, select: { id: true, sessionId: true }, take: 200 });
  for (const { id, sessionId } of silent) {
    // Repeated so that of several API instances only one reports it, and a command that was just sent again stays.
    const { count } = await prisma.sceneCommand.updateMany({ where: { id, status: "DELIVERED", deliveredAt: { lt: cutoff } }, data: { status: "UNCONFIRMED", unconfirmedAt: new Date() } });
    if (!count) continue;
    await recordEvent(sessionId, "SYSTEM", "command.unconfirmed", { commandId: id });
    publish(sessionId, { type: "command.updated", command: { id, status: "UNCONFIRMED" } });
  }
}
