
import { prisma } from "./lib/prisma.js";

async function main() {
  try {
    const result = await prisma.$queryRaw<
      Array<{ connected: number }>
    >`SELECT 1 AS connected`;

    console.log("Database connection successful!");
    console.log(result);
  } catch (error) {
    console.error("Database connection failed:", error);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

void main();
