import { z } from "zod";

/** Days without a time, as YYYY-MM-DD. They are stored as midnight UTC. */
export const toDate = (v: string | null | undefined) => (v === undefined ? undefined : v === null ? null : new Date(`${v}T00:00:00Z`));
export const isoDay = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
export const today = () => new Date(new Date().toISOString().slice(0, 10));

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use the format YYYY-MM-DD");
const real = (v: string) => { const d = new Date(`${v}T00:00:00Z`); return !Number.isNaN(d.getTime()) && isoDay(d) === v; };

export const ADULT_AGE = 18;
export const isAdult = (birth: Date) => new Date(Date.UTC(birth.getUTCFullYear() + ADULT_AGE, birth.getUTCMonth(), birth.getUTCDate())) <= new Date();

/** Patients and therapists must both be adults. How a guardian could agree for a child is still open (docs/DATA_PROTECTION.md). */
export const adultBirthDate = day
  .refine((v) => real(v) && new Date(v) <= new Date() && new Date(v).getUTCFullYear() >= 1900, { message: "Enter a valid date of birth", abort: true })
  .refine((v) => isAdult(new Date(v)), "You must be at least 18 years old to use MindScene.");

/** The last day on which a licence is valid. */
export const licenseDate = day.refine((v) => real(v) && new Date(v) >= today() && new Date(v).getUTCFullYear() <= new Date().getUTCFullYear() + 50, "Enter a date from today on. An expired license can't be used.");

/** Working days in Egypt: Friday and Saturday are the weekend. Public holidays are not known here, so the real limit is never earlier. */
export function addWorkingDays(from: Date, days: number) {
  const date = new Date(from);
  for (let left = days; left > 0;) { date.setUTCDate(date.getUTCDate() + 1); if (![5, 6].includes(date.getUTCDay())) left--; }
  return date;
}
