/**
 * Development only: creates (or resets) two ready-to-use accounts, to try the dashboards without signing up,
 * confirming an email or waiting for a review.
 *
 *   npm run demo:accounts
 *
 *   therapist@mindscene.test  (email confirmed, profile approved)
 *   patient@mindscene.test    (email confirmed, linked to the therapist)
 *   password for both: Demo1234!
 *
 * Refuses to run in production.
 */
import "dotenv/config";
import { hashPassword } from "../src/utils/password.js";
import { prisma } from "../src/lib/prisma.js";
import { LEGAL_VERSION } from "../src/services/consent.js";
import { ensurePatientCode } from "../src/controllers/auth.controller.js";

if (process.env.NODE_ENV === "production") throw new Error("Demo accounts are for development only.");

const PASSWORD = "Demo1234!";
const now = new Date();
const passwordHash = await hashPassword(PASSWORD);
// Resetting the password and status of an existing demo account signs it out everywhere (tokenVersion).
const ready = { passwordHash, accountStatus: "ACTIVE" as const, emailVerifiedAt: now, tokenVersion: { increment: 1 } };

// The project was called MindWell before: keep the demo accounts that exist already, under their new address.
for (const who of ["therapist", "patient"]) await prisma.user.updateMany({ where: { email: `${who}@mindwell.test` }, data: { email: `${who}@mindscene.test` } });

const therapist = await prisma.user.upsert({
  where: { email: "therapist@mindscene.test" },
  create: { email: "therapist@mindscene.test", firstName: "Demo", lastName: "Therapist", role: "THERAPIST", passwordHash, accountStatus: "ACTIVE", emailVerifiedAt: now },
  update: ready,
});
await prisma.therapistProfile.upsert({
  where: { userId: therapist.id },
  create: { userId: therapist.id, professionalTitle: "Clinical Psychologist", specialization: "Anxiety and phobias", licenseNumber: "DEMO-0001", clinicAddress: "Nasr City, Cairo, Egypt", hasVrHeadset: true, verificationStatus: "APPROVED", submittedAt: now },
  update: { verificationStatus: "APPROVED" },
});

const patient = await prisma.user.upsert({
  where: { email: "patient@mindscene.test" },
  create: { email: "patient@mindscene.test", firstName: "Mona", lastName: "Demo", role: "PATIENT", passwordHash, accountStatus: "ACTIVE", emailVerifiedAt: now },
  // Not "Patient": the AI assistant refuses instructions that contain the patient's name.
  update: { ...ready, firstName: "Mona", lastName: "Demo" },
});
const code = await ensurePatientCode(patient.id);
await prisma.patientProfile.update({ where: { userId: patient.id }, data: { shareDataWithTherapist: true } });
// Made-up people, so nothing is asked of them. Real accounts agree on the website.
await prisma.consent.createMany({ skipDuplicates: true, data: ([[therapist.id, "TERMS"], [therapist.id, "PRIVACY"], [patient.id, "TERMS"], [patient.id, "PRIVACY"], [patient.id, "HEALTH_DATA"]] as const).map(([userId, kind]) => ({ userId, kind, version: LEGAL_VERSION, language: "en" })) });

await prisma.therapistPatientLink.upsert({
  where: { therapistId_patientId: { therapistId: therapist.id, patientId: patient.id } },
  create: { therapistId: therapist.id, patientId: patient.id, status: "ACTIVE", respondedAt: now },
  update: { status: "ACTIVE", respondedAt: now, endedAt: null },
});

console.log(`
Demo accounts are ready (password for both: ${PASSWORD})
  Therapist: therapist@mindscene.test   -> /therapist
  Patient:   patient@mindscene.test     -> /patient   (code ${code}, linked to the therapist)
`);
await prisma.$disconnect();
