/*
 * npm run two-factor:reset -- <email> "<reason>"
 * The last way back in, for the only administrator who lost the phone and the recovery codes. It needs access to the
 * server, which is the proof. With a second administrator, use Administration → Settings instead.
 */
import "dotenv/config";
import { prisma } from "../src/lib/prisma.js";
import { SYSTEM_ACTOR } from "../src/services/audit.js";
import { resetTwoFactor } from "../src/services/twoFactor.js";

const [email, reason] = process.argv.slice(2);
try {
  if (!email || !reason || reason.trim().length < 10) throw new Error('Use: npm run two-factor:reset -- <email> "<reason, at least 10 characters>"');
  await resetTwoFactor(SYSTEM_ACTOR, email, reason.trim());
  console.log("Two-step sign-in was reset. Sign in with the password and set it up again now.");
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally { await prisma.$disconnect(); }
