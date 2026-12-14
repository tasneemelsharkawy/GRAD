import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { notFound, param } from "../lib/http.js";
import { authenticate, type AuthRequest } from "../middleware/auth.middleware.js";

const router = Router();
router.use(authenticate);

router.get("/", async (req: AuthRequest, res) => {
  const [notifications, unread] = await Promise.all([
    prisma.notification.findMany({ where: { userId: req.user!.sub }, orderBy: { createdAt: "desc" }, take: 100 }),
    prisma.notification.count({ where: { userId: req.user!.sub, readAt: null } }),
  ]);
  res.json({ unread, notifications: notifications.map(({ userId: _user, ...n }) => n) });
});

router.post("/read-all", async (req: AuthRequest, res) => {
  await prisma.notification.updateMany({ where: { userId: req.user!.sub, readAt: null }, data: { readAt: new Date() } });
  res.json({ message: "All notifications marked as read" });
});

router.post("/:id/read", async (req: AuthRequest, res) => {
  const result = await prisma.notification.updateMany({ where: { id: param(req, "id"), userId: req.user!.sub, readAt: null }, data: { readAt: new Date() } });
  if (result.count === 0) {
    const exists = await prisma.notification.findFirst({ where: { id: param(req, "id"), userId: req.user!.sub }, select: { id: true } });
    if (!exists) throw notFound("Notification");
  }
  res.json({ message: "Marked as read" });
});

export default router;
