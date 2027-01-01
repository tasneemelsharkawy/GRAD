import { prisma } from "../lib/prisma.js";
import { hasActiveLink } from "./access.js";
import { SYSTEM_ACTOR, audit } from "./audit.js";
import { notify } from "./notify.js";

/*
 * When a patient rates their distress very high, MindScene shows where to get help right now and tells the therapist.
 * It is not a diagnosis and not a risk assessment: one number can't say how somebody is. It only makes help easy to find.
 */
export function crisisThreshold() {
  const value = Number(process.env.CRISIS_SUDS_THRESHOLD || 90);
  if (!Number.isInteger(value) || value < 1 || value > 100) throw new Error("CRISIS_SUDS_THRESHOLD must be a whole number from 1 to 100");
  return value;
}

type Rating = { patientId: string; therapistId: string; source: "HOMEWORK" | "SESSION"; sourceId: string; value: number };
/** Call it for every distress rating (0-100) a patient gives. One notice per task or session, however many ratings follow. */
export async function noteRating({ patientId, therapistId, source, sourceId, value }: Rating) {
  const threshold = crisisThreshold();
  if (value < threshold) return;
  const { count } = await prisma.crisisNotice.createMany({ data: [{ patientId, source, sourceId, value, threshold }], skipDuplicates: true });
  if (!count) return;
  await audit(prisma, SYSTEM_ACTOR, { action: "crisis.help_shown", entityType: source === "HOMEWORK" ? "HomeworkTask" : "TherapySession", entityId: sourceId, patientId });
  if (!(await hasActiveLink(therapistId, patientId))) return;
  const p = await prisma.user.findUniqueOrThrow({ where: { id: patientId }, select: { firstName: true, lastName: true } });
  const name = `${p.firstName} ${p.lastName}`;
  await notify(therapistId, "crisis.high_rating", "Very high distress", `${name} rated their distress at ${value} out of 100. This is not a diagnosis. Please contact them.`,
    source === "HOMEWORK" ? `/therapist/patients/${patientId}/progress` : `/therapist/sessions/${sourceId}`, { name, value: String(value) });
}
