import { prisma } from "../lib/prisma.js";
import { notFound } from "../lib/http.js";

/** A therapist may use a patient's data only while the patient's access grant (the link) is ACTIVE. */
export async function hasActiveLink(therapistId: string, patientId: string) {
  const link = await prisma.therapistPatientLink.findUnique({ where: { therapistId_patientId: { therapistId, patientId } }, select: { status: true } });
  return link?.status === "ACTIVE";
}

/** Answers 404, not 403, so that nobody can probe which patients exist. */
export async function requireActiveLink(therapistId: string, patientId: string) {
  const link = await prisma.therapistPatientLink.findUnique({ where: { therapistId_patientId: { therapistId, patientId } } });
  if (link?.status !== "ACTIVE") throw notFound("Patient");
  return link;
}
