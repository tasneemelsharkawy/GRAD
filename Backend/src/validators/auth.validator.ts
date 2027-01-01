
import { z } from "zod";
import { adultBirthDate, licenseDate } from "../lib/dates.js";
import { consentSchema } from "../services/consent.js";

export const registerProfileSchema = z
  .object({
    gender: z.enum(["Male", "Female"]).optional(),
    // Required, because MindScene is for adults only.
    dateOfBirth: adultBirthDate,
    // Patient
    supportPreferences: z.array(z.enum(["Phobias", "Anxiety", "Other"])).max(3).optional(),
    shareDataWithTherapist: z.boolean().optional(),
    // Therapist
    hasVrHeadset: z.boolean().optional(),
    clinicAddress: z.string().trim().min(3).max(300).optional(),
    licenseNumber: z.string().trim().min(3).max(60).optional(),
    licenseExpiresAt: licenseDate.optional(),
    supervisorName: z.string().trim().min(3).max(120).optional(),
    supervisorLicenseNumber: z.string().trim().min(3).max(60).optional(),
  })
  .strict();

export const registerSchema = z
  .object({
    firstName: z
      .string()
      .trim()
      .min(2, "First name must be at least 2 characters")
      .max(50),

    lastName: z
      .string()
      .trim()
      .min(2, "Last name must be at least 2 characters")
      .max(50),

    email: z
      .string()
      .trim()
      .email("Invalid email address")
      .toLowerCase(),

    password: z
      .string()
      .min(8, "Password must be at least 8 characters")
      .refine(
        (password) => Buffer.byteLength(password, "utf8") <= 72,
        "Password must not exceed 72 bytes"
      ),

    role: z.enum(["PATIENT", "THERAPIST"]),

    // Without it there is no account.
    consent: consentSchema,

    // Answers from the sign-up steps. Only the date of birth is required.
    profile: registerProfileSchema,
  })
  .strict();

export type RegisterInput = z.infer<typeof registerSchema>;

export const verifyEmailSchema = z.object({
  token: z.string().min(1, "Verification token is required"),
});

export const loginSchema = z
  .object({
    email: z
      .string()
      .trim()
      .email("Invalid email address")
      .toLowerCase(),

    password: z
      .string()
      .min(1, "Password is required"),
  })
  .strict();

export type LoginInput = z.infer<typeof loginSchema>;

// ==============================
// FORGOT PASSWORD
// ==============================

export const forgotPasswordSchema = z
  .object({
    email: z
      .string()
      .trim()
      .email("Invalid email address")
      .toLowerCase(),
  })
  .strict();

// ==============================
// RESET PASSWORD
// ==============================

export const resetPasswordSchema = z
  .object({
    token: z.string().min(1, "Reset token is required"),

    newPassword: z
      .string()
      .min(8, "Password must be at least 8 characters")
      .refine(
        (password) => Buffer.byteLength(password, "utf8") <= 72,
        "Password must not exceed 72 bytes"
      ),
  })
  .strict();

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Enter your current password"),
    newPassword: z
      .string()
      .min(8, "Password must be at least 8 characters")
      .refine((password) => Buffer.byteLength(password, "utf8") <= 72, "Password must not exceed 72 bytes"),
  })
  .strict();
