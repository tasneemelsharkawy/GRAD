import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import jwt from "jsonwebtoken";
import { prisma } from "../lib/prisma.js";
import type { Prisma } from "../generated/prisma/client.js";
import { JWT_SECRET_VALUE } from "../utils/jwt.js";
import { sendTwoFactorResetEmail } from "../utils/mailer.js";
import { conflict, notFound } from "../lib/http.js";
import { audit, type Actor } from "./audit.js";
import { notify } from "./notify.js";

/*
 * Two-step sign-in for therapists and administrators: the password, then a 6-digit code from an authenticator app
 * (TOTP, RFC 6238: SHA-1, 30 seconds, 6 digits, which every such app supports).
 *
 * The secret has to be readable by the server, so it can't be hashed; it is encrypted, so that a copy of the database
 * alone is not enough to make codes. Recovery codes are long and random, so a keyed hash is enough for them.
 */
export const TWO_FACTOR_ROLES = ["THERAPIST", "ADMIN"] as const;
export const mayUseTwoFactor = (role: string) => (TWO_FACTOR_ROLES as readonly string[]).includes(role);
/** Where it is required, these roles can do nothing except set it up. On by default in production. */
export const twoFactorRequired = () => (process.env.REQUIRE_TWO_FACTOR ? process.env.REQUIRE_TWO_FACTOR === "true" : process.env.NODE_ENV === "production");

const STEP_SECONDS = 30;
const RECOVERY_CODES = 10;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"; // base32
// With a key of its own, the sign-in secret can be changed without locking everybody out of two-step sign-in.
// "mindwell" (the old project name) must stay: with another word, nothing encrypted so far can be read.
const key = Buffer.from(hkdfSync("sha256", process.env.TWO_FACTOR_KEY || JWT_SECRET_VALUE, "mindwell", "two-factor", 32));

function encrypt(text: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}
function decrypt(stored: string) {
  const raw = Buffer.from(stored, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
}

function fromBase32(text: string) {
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const c of text) {
    value = (value << 5) | ALPHABET.indexOf(c);
    bits += 5;
    if (bits >= 8) { bits -= 8; out.push((value >>> bits) & 255); value &= (1 << bits) - 1; }
  }
  return Buffer.from(out);
}

/** The code of one 30-second step. */
export function totp(secret: string, step: number) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", fromBase32(secret)).update(counter).digest();
  const offset = mac[mac.length - 1]! & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}
export const currentStep = () => Math.floor(Date.now() / 1000 / STEP_SECONDS);
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
/** The step the code belongs to, allowing for a phone clock that is up to 30 seconds off. */
const matchingStep = (secret: string, code: string) => [0, -1, 1].map((d) => currentStep() + d).find((step) => same(totp(secret, step), code)) ?? null;

const hashCode = (userId: string, code: string) => createHmac("sha256", key).update(`${userId}:${code}`).digest("hex");
const normalize = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Replaces all recovery codes. They are returned once and never stored in plain text. */
async function issueRecoveryCodes(tx: Prisma.TransactionClient, userId: string) {
  const codes = Array.from({ length: RECOVERY_CODES }, () => Array.from({ length: 12 }, () => ALPHABET[randomInt(32)]).join(""));
  await tx.recoveryCode.deleteMany({ where: { userId } });
  await tx.recoveryCode.createMany({ data: codes.map((code) => ({ userId, codeHash: hashCode(userId, code) })) });
  return codes.map((c) => c.match(/.{4}/g)!.join("-"));
}

/** Makes a new secret. It counts only after a first code proved that the app has it. */
export async function beginSetup(userId: string, email: string) {
  const secret = Array.from({ length: 32 }, () => ALPHABET[randomInt(32)]).join(""); // 160 bits
  const { count } = await prisma.user.updateMany({ where: { id: userId, totpEnabledAt: null }, data: { totpSecret: encrypt(secret), totpLastStep: null } });
  if (!count) return null;
  return { secret, uri: `otpauth://totp/${encodeURIComponent(`MindScene:${email}`)}?secret=${secret}&issuer=MindScene` };
}

export async function finishSetup(userId: string, code: string) {
  return prisma.$transaction(async (tx) => {
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { totpSecret: true, totpEnabledAt: true } });
    if (!user.totpSecret || user.totpEnabledAt) return null;
    const step = matchingStep(decrypt(user.totpSecret), code);
    if (step == null) return null;
    const { count } = await tx.user.updateMany({ where: { id: userId, totpEnabledAt: null }, data: { totpEnabledAt: new Date(), totpLastStep: step } });
    return count ? issueRecoveryCodes(tx, userId) : null;
  });
}

/** Checks a code from the app, or a recovery code. Each works once. */
export async function verifySecondStep(userId: string, given: string): Promise<"app" | "recovery" | null> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { totpSecret: true, totpEnabledAt: true } });
  if (!user?.totpEnabledAt || !user.totpSecret) return null;
  const code = normalize(given);
  if (/^\d{6}$/.test(code)) {
    const step = matchingStep(decrypt(user.totpSecret), code);
    if (step == null) return null;
    // Only a later step than the last one counts, so a code that somebody saw being typed is already used up.
    const { count } = await prisma.user.updateMany({ where: { id: userId, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] }, data: { totpLastStep: step } });
    return count ? "app" : null;
  }
  const { count } = await prisma.recoveryCode.updateMany({ where: { userId, codeHash: hashCode(userId, code), usedAt: null }, data: { usedAt: new Date() } });
  return count ? "recovery" : null;
}

export const turnOff = (userId: string) => prisma.$transaction([
  prisma.user.update({ where: { id: userId }, data: { totpSecret: null, totpEnabledAt: null, totpLastStep: null } }),
  prisma.recoveryCode.deleteMany({ where: { userId } }),
]);
/**
 * For somebody who lost the phone and the recovery codes: turns two-step sign-in off and ends every session, so that the
 * person sets it up again with their password. The caller has made sure by phone or in person that it is really them.
 * Until then the password alone opens the account, which is why it is logged and the owner is told.
 */
export async function resetTwoFactor(actor: Actor, email: string, reason: string) {
  const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() }, select: { id: true, email: true, role: true, totpEnabledAt: true } });
  if (!user || !mayUseTwoFactor(user.role)) throw notFound("Account");
  if (user.id === actor.id) throw conflict("You can't reset your own two-step sign-in. Use a recovery code, or ask another administrator.", "OWN_ACCOUNT");
  if (!user.totpEnabledAt) throw conflict("Two-step sign-in is not on for this account.", "NOT_ON");
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: user.id }, data: { totpSecret: null, totpEnabledAt: null, totpLastStep: null, tokenVersion: { increment: 1 } } });
    await tx.recoveryCode.deleteMany({ where: { userId: user.id } });
    await audit(tx, actor, { action: "auth.two_factor_reset", entityType: "User", entityId: user.id, reason });
  });
  await notify(user.id, "auth.two_factor_reset", "Two-step sign-in was reset", "An administrator reset your two-step sign-in. If you didn't ask for this, change your password and tell your administrator.");
  await sendTwoFactorResetEmail(user.email);
}
export const newRecoveryCodes = (userId: string) => prisma.$transaction((tx) => issueRecoveryCodes(tx, userId));

/* Between the two steps: proof that the password was right, valid for five minutes and for nothing else. */
const AUDIENCE = "mindwell-2fa";
export const issueTicket = (userId: string, tokenVersion: number) => jwt.sign({ tokenVersion }, JWT_SECRET_VALUE, { subject: userId, audience: AUDIENCE, expiresIn: "5m", algorithm: "HS256" });
export function readTicket(ticket: string) {
  try {
    const decoded = jwt.verify(ticket, JWT_SECRET_VALUE, { algorithms: ["HS256"], audience: AUDIENCE });
    return typeof decoded === "object" && typeof decoded.sub === "string" && typeof decoded.tokenVersion === "number" ? { userId: decoded.sub, tokenVersion: decoded.tokenVersion as number } : null;
  } catch { return null; }
}
