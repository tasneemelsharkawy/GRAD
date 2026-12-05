
import "dotenv/config";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";

// Read the database connection string
const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is not defined");
}

// Create the PostgreSQL adapter
const adapter = new PrismaPg({ connectionString });

// Create one Prisma Client instance
export const prisma = new PrismaClient({ adapter });
