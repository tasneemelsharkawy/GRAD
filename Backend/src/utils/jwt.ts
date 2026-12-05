
import "dotenv/config";
import jwt from "jsonwebtoken";
import type { StringValue } from "ms";

const JWT_SECRET = process.env.JWT_SECRET;

const JWT_EXPIRES_IN: StringValue =
  (process.env.JWT_EXPIRES_IN as StringValue) || "15m";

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
    }
  );
};
