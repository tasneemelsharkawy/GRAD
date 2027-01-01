import express from "express";
import cors from "cors";
import authRoutes from "./routes/auth.routes.js";
import scenesRoutes from "./routes/scenes.routes.js";
import vrRoutes from "./routes/vr.routes.js";
import contactRoutes from "./routes/contact.routes.js";
import profileRoutes from "./routes/profile.routes.js";
import linksRoutes from "./routes/links.routes.js";
import sessionsRoutes from "./routes/sessions.routes.js";
import notificationsRoutes from "./routes/notifications.routes.js";
import adminRoutes from "./routes/admin.routes.js";
import clinicalRoutes from "./routes/clinical.routes.js";
import safetyRoutes from "./routes/safety.routes.js";
import homeworkRoutes from "./routes/homework.routes.js";
import dataRequestsRoutes from "./routes/dataRequests.routes.js";
import twoFactorRoutes from "./routes/twoFactor.routes.js";
import { errorHandler, rejectUnstorableText } from "./lib/http.js";
import { log, requestLogger } from "./lib/logger.js";
import { prisma } from "./lib/prisma.js";
import { securityHeaders } from "./middleware/securityHeaders.middleware.js";
import { addressLimiter, headsetLimiter } from "./middleware/rateLimits.js";
import { hubReady } from "./services/sessionHub.js";

const app = express();

// Allow the frontend (a different origin in development and production) to call the API.
// CORS_ORIGIN can list several origins separated by commas. Cookies require credentials: true.
const allowedOrigins = (process.env.CORS_ORIGIN || "http://localhost:5173")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

app.disable("x-powered-by");
// Behind a reverse proxy: how many proxies to trust for the caller's address (rate limits, audit log) and protocol.
if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);
app.use(requestLogger);
app.use(securityHeaders);
app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use("/api", addressLimiter, headsetLimiter); // before the body is read

// Small JSON bodies everywhere except the document upload, which carries a base64 file (max 5 MB).
const smallJson = express.json({ limit: "100kb" });
const uploadJson = express.json({ limit: "8mb" });
app.use((req, res, next) => (req.method === "POST" && (req.path === "/api/therapist/documents" || req.path === "/api/auth/signup-documents") ? uploadJson : smallJson)(req, res, next));
app.use(rejectUnstorableText);

app.get("/", (req, res) => {
  res.status(200).json({
    message: "Welcome to the MindScene API",
    status: "Running",
  });
});

/* For whatever watches the service. /health: the process answers. /ready: it can also do its work, so send it traffic. */
app.get("/health", (_req, res) => res.json({ status: "ok" }));
app.get("/ready", async (_req, res) => {
  const database = await prisma.$queryRaw`SELECT 1`.then(() => true, (error) => { log("error", "ready.database_failed", { error }); return false; });
  const messaging = hubReady();
  res.status(database && messaging ? 200 : 503).json({ status: database && messaging ? "ready" : "not_ready", database, messaging });
});

// Public and separately authenticated routes first.
/** Where each router is mounted. The API spec reads this list, so a new router belongs here. */
export const MOUNTS = [
  ["/api/auth/2fa", twoFactorRoutes], ["/api/auth", authRoutes], ["/api/scenes", scenesRoutes], ["/api/vr", vrRoutes], ["/api/contact", contactRoutes],
  ["/api/admin", adminRoutes], ["/api/notifications", notificationsRoutes],
  ["/api", profileRoutes], ["/api", sessionsRoutes], ["/api", linksRoutes], ["/api", clinicalRoutes], ["/api", homeworkRoutes], ["/api", safetyRoutes], ["/api", dataRequestsRoutes],
] as const;
for (const [path, router] of MOUNTS) app.use(path, router);

app.use("/api", (req, res) => res.status(404).json({ message: "Not found", code: "NOT_FOUND" }));
app.use(errorHandler);

export default app;
