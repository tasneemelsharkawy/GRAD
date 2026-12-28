
import "dotenv/config";
import jwt from "jsonwebtoken";
import { createHash } from "node:crypto";
import type { StringValue } from "ms";

const JWT_SECRET = process.env.JWT_SECRET;

const JWT_EXPIRES_IN: StringValue =
  (process.env.JWT_EXPIRES_IN as StringValue) || "12h";

if (!JWT_SECRET) {
  throw new Error("JWT_SECRET is not defined in environment variables");
}

/*
 * Backend/.env was once in the public repository, so everybody can know the secret that stood in it and sign in as anybody
 * with it. Its fingerprint is enough to refuse it.
 */
const PUBLISHED = "97c5b3771daee2e9cee3b48c4ccc5868f20ae0a743d0bbe3f8c495f4e0a9865c"; // a fingerprint, not-a-secret
export const isPublishedSecret = (secret: string) => createHash("sha256").update(secret.trim()).digest("hex") === PUBLISHED;
for (const name of ["JWT_SECRET", "TWO_FACTOR_KEY"]) {
  if (isPublishedSecret(process.env[name] ?? "")) throw new Error(`${name} is the one that was published on GitHub. Make a new one: node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"`);
}

export const generateAccessToken = (
  userId: string,
  role: "ADMIN" | "THERAPIST" | "PATIENT",
  tokenVersion: number
): string => {
  return jwt.sign(
    {
      role,
      tokenVersion,
    },
    JWT_SECRET,
    {
      subject: userId,
      expiresIn: JWT_EXPIRES_IN,
      audience: "mindwell-web",
    }
  );
};

/** Milliseconds until the token expires, for the cookie's Max-Age. */
export const tokenLifetimeMs = (token: string): number => {
  const decoded = jwt.decode(token);
  const exp = typeof decoded === "object" && decoded && typeof decoded.exp === "number" ? decoded.exp : 0;
  return Math.max(0, exp * 1000 - Date.now());
};

export const JWT_SECRET_VALUE: string = JWT_SECRET;
