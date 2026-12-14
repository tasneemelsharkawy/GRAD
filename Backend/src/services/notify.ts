import { prisma } from "../lib/prisma.js";

/** Stores an in-app notification for a user. Failures are logged and never break the main action. */
export async function notify(userId: string, type: string, title: string, body: string, link?: string) {
  try {
    await prisma.notification.create({ data: { userId, type, title, body, ...(link ? { link } : {}) } });
  } catch (error) {
    console.error("Could not create notification:", error);
  }
}
