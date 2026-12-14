
import "dotenv/config";
import jwt from "jsonwebtoken";
import type { StringValue } from "ms";

const JWT_SECRET = process.env.JWT_SECRET;

const JWT_EXPIRES_IN: StringValue =
  (process.env.JWT_EXPIRES_IN as StringValue) || "12h";

if (!JWT_SECRET) {
  throw new Error("JWT_SECRET is not defined in environment variables");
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
