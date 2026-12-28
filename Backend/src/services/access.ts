import { prisma } from "../lib/prisma.js";
import { notFound } from "../lib/http.js";

/** A therapist may use a patient's data only while the patient's access grant (the link) is ACTIVE. */
export async function hasActiveLink(therapistId: string, patientId: string) {
  const link = await prisma.therapistPatientLink.findUnique({ where: { therapistId_patientId: { therapistId, patientId } }, select: { status: true } });
  return link?.status === "ACTIVE";
}

/** Whether a live view may stay open: the patient still gives access, and the therapist's account wasn't suspended. */
export async function mayWatch(therapistId: string, patientId: string) {
  const link = await prisma.therapistPatientLink.findUnique({ where: { therapistId_patientId: { therapistId, patientId } }, select: { status: true, therapist: { select: { accountStatus: true } } } });
  return link?.status === "ACTIVE" && link.therapist.accountStatus === "ACTIVE";
}

/** Answers 404, not 403, so that nobody can probe which patients exist. */
export async function requireActiveLink(therapistId: string, patientId: string) {
  const link = await prisma.therapistPatientLink.findUnique({ where: { therapistId_patientId: { therapistId, patientId } } });
  if (link?.status !== "ACTIVE") throw notFound("Patient");
  return link;
}
