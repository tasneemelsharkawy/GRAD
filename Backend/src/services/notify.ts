import { prisma } from "../lib/prisma.js";
import { logError } from "../lib/logger.js";

/**
 * Stores an in-app notification for a user. Failures are logged and never break the main action.
 * `title` and `body` are the English text; the website builds the reader's language from `type` and `params`.
 */
export async function notify(userId: string, type: string, title: string, body: string, link?: string, params?: Record<string, string>) {
  try {
    await prisma.notification.create({ data: { userId, type, title, body, ...(link ? { link } : {}), ...(params ? { params } : {}) } });
  } catch (error) {
    logError("notification.failed")(error);
  }
}
