
import bcrypt from "bcryptjs";

const SALT_ROUNDS = 12;

// Hash a password during registration
export const hashPassword = async (
  password: string
): Promise<string> => {
  return bcrypt.hash(password, SALT_ROUNDS);
};

// Compare the login password with the stored password hash
export const comparePassword = async (
  password: string,
  passwordHash: string
): Promise<boolean> => {
  return bcrypt.compare(password, passwordHash);
};
