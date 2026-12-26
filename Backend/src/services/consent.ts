import { z } from "zod";
import type { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import { HttpError } from "../lib/http.js";
import { audit, type Actor } from "./audit.js";

/*
 * What people agree to: the terms, the privacy policy and, for patients, the use of their health data. The texts are in
 * Frontend/Frontend/src/legal. Each consent is stored with the version and the language that the person saw.
 */

/**
 * The version of both texts, the same as in Frontend/Frontend/src/legal/version.ts. Raise it with every change of their
 * meaning: everybody is then asked again. tests/consent.test.ts fails when a text changes and the version doesn't.
 * "draft" stays in it until a lawyer has approved the texts, so nobody's consent to a draft counts for the final ones.
 */
export const LEGAL_VERSION = "2026-12-27-draft";

export const consentSchema = z.object({
  version: z.string().max(40),
  language: z.enum(["en", "ar"]),
  terms: z.literal(true, { message: "You must accept the Terms of Use" }),
  privacy: z.literal(true, { message: "You must accept the Privacy Policy" }),
  healthData: z.literal(true, { message: "Patients must agree to the use of their health data" }).optional(),
}).strict();
export type ConsentInput = z.infer<typeof consentSchema>;

const kindsFor = (role: string) => (role === "PATIENT" ? (["TERMS", "PRIVACY", "HEALTH_DATA"] as const) : role === "THERAPIST" ? (["TERMS", "PRIVACY"] as const) : []);

/** Throws when somebody agreed to an older text, or a patient didn't agree to the use of health data. */
export function checkConsent(role: string, input: ConsentInput) {
  if (input.version !== LEGAL_VERSION) throw new HttpError(409, "The terms or the privacy policy have changed. Reload the page and read them again.", "CONSENT_OUTDATED");
  if (role === "PATIENT" && !input.healthData) throw new HttpError(400, "Patients must agree to the use of their health data", "CONSENT_REQUIRED");
}

export async function recordConsent(tx: Prisma.TransactionClient, actor: Actor & { id: string }, input: ConsentInput) {
  const kinds = [...kindsFor(actor.role)];
  // The first time counts: agreeing twice to the same version doesn't move the date.
  const { count } = await tx.consent.createMany({ data: kinds.map((kind) => ({ userId: actor.id, kind, version: input.version, language: input.language })), skipDuplicates: true });
  if (count) await audit(tx, actor, { action: "consent.given", entityType: "User", entityId: actor.id, metadata: { kinds, version: input.version, language: input.language } });
}

/** Whether the website has to ask for consent before it shows anything else. */
export async function consentNeeded(user: { id: string; role: string }) {
  const kinds = [...kindsFor(user.role)];
  return kinds.length > 0 && (await prisma.consent.count({ where: { userId: user.id, version: LEGAL_VERSION, kind: { in: kinds } } })) < kinds.length;
}
