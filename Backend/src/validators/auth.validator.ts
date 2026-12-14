
import { z } from "zod";

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use the format YYYY-MM-DD")
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date <= new Date() && date.getUTCFullYear() >= 1900;
  }, "Enter a valid date of birth");

export const registerProfileSchema = z
  .object({
    gender: z.enum(["Male", "Female"]).optional(),
    dateOfBirth: isoDate.optional(),
    // Patient
    supportPreferences: z.array(z.enum(["Phobias", "Anxiety", "Other"])).max(3).optional(),
    shareDataWithTherapist: z.boolean().optional(),
    acceptedTerms: z.literal(true, { message: "You must accept the Terms of Use" }),
    acceptedPrivacy: z.literal(true, { message: "You must accept the Privacy Policy" }),
    // Therapist
    hasVrHeadset: z.boolean().optional(),
    clinicAddress: z.string().trim().min(3).max(300).optional(),
    licenseNumber: z.string().trim().min(3).max(60).optional(),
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

    // Answers from the sign-up steps. Optional so older API clients keep working.
    profile: registerProfileSchema.optional(),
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
