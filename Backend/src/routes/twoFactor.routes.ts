import { Router } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { HttpError, conflict, parse } from "../lib/http.js";
import { requirePermission } from "../lib/permissions.js";
import { setSessionCookie } from "../lib/cookies.js";
import { authenticate, type AuthRequest } from "../middleware/auth.middleware.js";
import { actorOf, audit } from "../services/audit.js";
import { beginSetup, finishSetup, newRecoveryCodes, readTicket, turnOff, twoFactorRequired, verifySecondStep } from "../services/twoFactor.js";
import { comparePassword } from "../utils/password.js";
import { generateAccessToken, tokenLifetimeMs } from "../utils/jwt.js";

/* Two-step sign-in: the second step, and setting it up. Mounted under /api/auth/2fa. */
const router = Router();

// Six digits can be guessed, so wrong codes are counted per account, wherever they come from.
export const codeLimiter = rateLimit({
  windowMs: 15 * 60_000, limit: 5, skipSuccessfulRequests: true, standardHeaders: "draft-8", legacyHeaders: false,
  keyGenerator: (req) => (req as AuthRequest).user?.sub ?? readTicket(String(req.body?.ticket ?? ""))?.userId ?? ipKeyGenerator(req.ip ?? ""),
  message: { message: "Too many attempts. Please wait a few minutes and try again.", code: "RATE_LIMITED" },
});
const code = z.string().trim().min(6, "Enter the 6-digit code").max(20);
const wrongCode = () => new HttpError(400, "That code is not correct. Check the time on your phone and try the newest code.", "WRONG_CODE");

export const postVerifyBody = z.object({ ticket: z.string().max(1000), code }).strict();
router.post("/verify", codeLimiter, async (req, res) => {
  const input = parse(postVerifyBody, req.body);
  const ticket = readTicket(input.ticket);
  const user = ticket ? await prisma.user.findUnique({ where: { id: ticket.userId }, select: { id: true, role: true, accountStatus: true, tokenVersion: true } }) : null;
  if (!ticket || !user || user.accountStatus !== "ACTIVE" || user.tokenVersion !== ticket.tokenVersion) throw new HttpError(401, "This sign-in took too long. Enter your password again.", "TICKET_EXPIRED");
  const actor = { id: user.id, role: user.role, ip: req.ip };
  const method = await verifySecondStep(user.id, input.code);
  if (!method) {
    await audit(prisma, { ...actor, id: null, role: "ANONYMOUS" }, { action: "auth.second_step_failed", entityType: "User", entityId: user.id });
    throw wrongCode();
  }
  const token = generateAccessToken(user.id, user.role, user.tokenVersion);
  setSessionCookie(res, token, tokenLifetimeMs(token));
  await audit(prisma, actor, { action: "auth.login", entityType: "User", entityId: user.id, metadata: { secondStep: method } });
  res.json({ message: "Login successful", recoveryCodesLeft: await prisma.recoveryCode.count({ where: { userId: user.id, usedAt: null } }) });
});

router.use(authenticate, requirePermission("two-factor:use"));

/** Changing two-step sign-in needs the password again: an unlocked computer must not be enough. */
export async function confirmPassword(req: AuthRequest, password: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.sub }, select: { email: true, passwordHash: true, totpEnabledAt: true } });
  if (!(await comparePassword(password, user.passwordHash))) throw new HttpError(400, "Your current password is incorrect", "WRONG_PASSWORD");
  return user;
}
const password = z.string().min(1, "Enter your current password").max(200);

export const postSetupBody = z.object({ password }).strict();
router.post("/setup", codeLimiter, async (req: AuthRequest, res) => {
  const input = parse(postSetupBody, req.body);
  const user = await confirmPassword(req, input.password);
  const setup = await beginSetup(req.user!.sub, user.email);
  if (!setup) throw conflict("Two-step sign-in is already on.", "ALREADY_ON");
  res.json(setup);
});

export const postEnableBody = z.object({ code }).strict();
router.post("/enable", codeLimiter, async (req: AuthRequest, res) => {
  const input = parse(postEnableBody, req.body);
  const recoveryCodes = await finishSetup(req.user!.sub, input.code);
  if (!recoveryCodes) throw wrongCode();
  await audit(prisma, actorOf(req), { action: "auth.two_factor_on", entityType: "User", entityId: req.user!.sub });
  res.json({ recoveryCodes });
});

export const postDisableBody = z.object({ password, code }).strict();
router.post("/disable", codeLimiter, async (req: AuthRequest, res) => {
  const input = parse(postDisableBody, req.body);
  if (twoFactorRequired()) throw conflict("Your account must keep two-step sign-in. You can make new recovery codes instead.", "TWO_FACTOR_REQUIRED");
  await confirmPassword(req, input.password);
  if (!(await verifySecondStep(req.user!.sub, input.code))) throw wrongCode();
  await turnOff(req.user!.sub);
  await audit(prisma, actorOf(req), { action: "auth.two_factor_off", entityType: "User", entityId: req.user!.sub });
  res.json({ ok: true });
});

export const postRecoveryCodesBody = z.object({ password, code }).strict();
router.post("/recovery-codes", codeLimiter, async (req: AuthRequest, res) => {
  const input = parse(postRecoveryCodesBody, req.body);
  await confirmPassword(req, input.password);
  if (!(await verifySecondStep(req.user!.sub, input.code))) throw wrongCode();
  const recoveryCodes = await newRecoveryCodes(req.user!.sub);
  await audit(prisma, actorOf(req), { action: "auth.recovery_codes_renewed", entityType: "User", entityId: req.user!.sub });
  res.json({ recoveryCodes });
});

export default router;
