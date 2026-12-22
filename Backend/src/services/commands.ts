import { prisma } from "../lib/prisma.js";
import { recordEvent } from "./events.js";
import { defaultConfig } from "../scenes/catalog.js";
import type { ParameterDefinition, SceneConfig } from "../scenes/catalog.js";
import { requestedLevel } from "./exposure.js";
import { sceneParameters } from "./scenes.js";
import { publish } from "./sessionHub.js";

/*
 * Delivery of scene changes to the headset.
 *
 * The answer to "give me my commands" can get lost, so a command that was handed over is not yet a command that
 * arrived. One without a result is handed over again, but only when it cannot raise the exposure: an increase must
 * never happen at a moment the therapist did not choose. Whatever stays without a result becomes UNCONFIRMED, which
 * the therapist sees and can send again.
 */
const RESEND_AFTER_MS = 5_000; // the headset asks every 2 seconds and reports a result right away
const CONFIRM_TIMEOUT_MS = 12_000;
const MAX_DELIVERIES = 3;

type Changes = { parameter: string; value: unknown }[];
const asRecord = (changes: unknown) => Object.fromEntries((changes as Changes).map((c) => [c.parameter, c.value]));

/** True when a change raises the exposure from the current settings, or resumes a paused one. */
export const isIncrease = (parameters: ParameterDefinition[], changes: Record<string, unknown>, current: SceneConfig) =>
  requestedLevel(parameters, changes, current) != null || changes.pauseExposure === false;

/** The commands the headset should carry out now, marked as delivered. */
export async function takeCommands(sessionId: string) {
  const session = await prisma.therapySession.findUniqueOrThrow({
    where: { id: sessionId },
    select: { sceneConfig: true, scene: { select: { parameters: true } }, commands: { where: { status: { in: ["APPROVED", "DELIVERED", "UNCONFIRMED", "APPLIED"] } }, orderBy: { approvedAt: "asc" } } },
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
  const taken = [];
  for (const [index, command] of session.commands.entries()) {
    if (command.status !== "APPROVED" && !again(command, index)) continue;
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

/** After a stop request, changes still waiting for the headset that would raise the exposure are cancelled. Easing ones stay. */
export async function cancelWaitingIncreases(sessionId: string) {
  const session = await prisma.therapySession.findUniqueOrThrow({ where: { id: sessionId }, include: { scene: true, commands: { where: { status: "APPROVED" } } } });
  if (!session.scene) return;
  const parameters = sceneParameters(session.scene);
  const current = (session.sceneConfig as SceneConfig | null) ?? defaultConfig(parameters);
  for (const command of session.commands) {
    if (!isIncrease(parameters, asRecord(command.changes), current)) continue;
    const { count } = await prisma.sceneCommand.updateMany({ where: { id: command.id, status: "APPROVED" }, data: { status: "EXPIRED", completedAt: new Date() } });
    if (count) publish(sessionId, { type: "command.updated", command: { id: command.id, status: "EXPIRED" } });
  }
}

/** Tells therapists about changes the headset never answered. Runs on an interval. */
export async function flagUnconfirmedCommands() {
  const cutoff = new Date(Date.now() - CONFIRM_TIMEOUT_MS);
  const silent = await prisma.sceneCommand.findMany({ where: { status: "DELIVERED", deliveredAt: { lt: cutoff } }, select: { id: true, sessionId: true }, take: 200 });
  for (const { id, sessionId } of silent) {
    // Repeated so that of several API instances only one reports it, and a command that was just sent again stays.
    const { count } = await prisma.sceneCommand.updateMany({ where: { id, status: "DELIVERED", deliveredAt: { lt: cutoff } }, data: { status: "UNCONFIRMED" } });
    if (!count) continue;
    await recordEvent(sessionId, "SYSTEM", "command.unconfirmed", { commandId: id });
    publish(sessionId, { type: "command.updated", command: { id, status: "UNCONFIRMED" } });
  }
}
