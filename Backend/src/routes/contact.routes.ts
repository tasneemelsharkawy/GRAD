import { Router } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { defined, parse } from "../lib/http.js";
import { readCookie, SESSION_COOKIE } from "../lib/cookies.js";
import jwt from "jsonwebtoken";
import { JWT_SECRET_VALUE } from "../utils/jwt.js";

// Contact form: messages are stored for the MindScene team (no email delivery is configured).
const router = Router();
const limiter = rateLimit({ windowMs: 15 * 60_000, limit: 5, standardHeaders: "draft-8", legacyHeaders: false, message: { message: "Too many messages. Please try again later.", code: "RATE_LIMITED" } });

export const postBody = z.object({
  name: z.string().trim().min(2, "Enter your name").max(100),
  email: z.string().trim().email("Enter a valid email address").max(200).toLowerCase(),
  topic: z.enum(["General question", "Account help", "For therapists", "Privacy", "Other"]).optional(),
  message: z.string().trim().min(10, "Write at least 10 characters").max(3000),
}).strict();
router.post("/", limiter, async (req, res) => {
  const input = parse(postBody, req.body);
  let userId: string | undefined;
  try {
    const decoded = jwt.verify(readCookie(req, SESSION_COOKIE) ?? "", JWT_SECRET_VALUE, { algorithms: ["HS256"], audience: "mindwell-web" });
    if (typeof decoded === "object" && typeof decoded.sub === "string") userId = decoded.sub;
  } catch { /* anonymous message */ }
  await prisma.contactMessage.create({ data: { name: input.name, email: input.email, message: input.message, ...defined({ topic: input.topic, userId }) } });
  res.status(201).json({ message: "Thanks, your message was received." });
});

export default router;
