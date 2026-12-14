// Email delivery is not set up yet. Until it is, the links that would be emailed are
// printed to the server console (outside production) so the flow can be tested end to end.
// Replace the bodies of these functions with a real email provider (e.g. Nodemailer) later.

const FRONTEND_URL = (process.env.FRONTEND_URL || "http://localhost:5173").replace(/\/$/, "");
const isProduction = process.env.NODE_ENV === "production";

const logLink = (label: string, email: string, link: string) => {
  if (isProduction) return;
  console.log(`\n[dev email] ${label} for ${email}:\n  ${link}\n`);
};

export const sendVerificationEmail = async (email: string, token: string) => {
  logLink(
    "Email verification link",
    email,
    `${FRONTEND_URL}/verify-email?token=${encodeURIComponent(token)}`
  );
};

export const sendPasswordResetEmail = async (email: string, token: string) => {
  logLink(
    "Password reset link",
    email,
    `${FRONTEND_URL}/reset-password?token=${encodeURIComponent(token)}`
  );
};
