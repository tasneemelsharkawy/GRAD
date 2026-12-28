import { prisma } from "../lib/prisma.js";
import { isoDay, today } from "../lib/dates.js";
import { notify } from "./notify.js";

/*
 * A therapist's licence ends on a day. From the next day on they can't take on patients or plan and start sessions. What they
 * must still be able to do goes on: stop or ease a running session, complete it and write up the record.
 */
const REMIND_DAYS = 30;
const RENEW_DAYS = 60;
const inDays = (days: number) => new Date(today().getTime() + days * 86_400_000);

type License = { verificationStatus: string; licenseExpiresAt: Date | null; licenseCheckedAt: Date | null };
export const licenseExpired = (p: Pick<License, "licenseExpiresAt">) => p.licenseExpiresAt != null && p.licenseExpiresAt < today();
export const maySeePatients = (p: Pick<License, "verificationStatus" | "licenseExpiresAt"> | null | undefined) => p?.verificationStatus === "APPROVED" && !licenseExpired(p);
/** An approved therapist can send a new licence when the old one runs out soon, or was never compared with a date. */
export const mayRenewLicense = (p: License) => p.verificationStatus === "APPROVED" && (!p.licenseCheckedAt || (p.licenseExpiresAt != null && p.licenseExpiresAt < inDays(RENEW_DAYS)));

export const adminIds = async () => (await prisma.user.findMany({ where: { role: "ADMIN", accountStatus: "ACTIVE" }, select: { id: true } })).map((a) => a.id);

/** Tells a therapist and the administrators once that a licence runs out within 30 days, or already has. */
export async function remindLicenses() {
  const due = await prisma.therapistProfile.findMany({ where: { verificationStatus: "APPROVED", licenseExpiresAt: { lt: inDays(REMIND_DAYS) }, licenseRemindedAt: null, user: { accountStatus: "ACTIVE" } }, take: 200, select: { id: true, userId: true, licenseExpiresAt: true, user: { select: { firstName: true, lastName: true } } } });
  for (const p of due) {
    const { count } = await prisma.therapistProfile.updateMany({ where: { id: p.id, licenseRemindedAt: null }, data: { licenseRemindedAt: new Date() } });
    if (!count) continue; // another API instance was faster
    const at = isoDay(p.licenseExpiresAt)!, name = `${p.user.firstName} ${p.user.lastName}`;
    await notify(p.userId, "license.expiring", "Your license runs out", `Your license is valid until ${at}. Upload the new one under Verification. Without it you can't plan or start sessions after that day.`, "/therapist/verification", { day: at });
    for (const admin of await adminIds()) await notify(admin, "license.expiring_admin", "A license runs out", `The license of ${name} is valid until ${at}.`, `/admin/therapists/${p.userId}`, { name, day: at });
  }
}
