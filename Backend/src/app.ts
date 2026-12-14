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
import { errorHandler } from "./lib/http.js";

const app = express();

// Allow the frontend (a different origin in development and production) to call the API.
// CORS_ORIGIN can list several origins separated by commas. Cookies require credentials: true.
const allowedOrigins = (process.env.CORS_ORIGIN || "http://localhost:5173")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

app.disable("x-powered-by");
app.use(cors({ origin: allowedOrigins, credentials: true }));

// Small JSON bodies everywhere except the document upload, which carries a base64 file (max 5 MB).
const smallJson = express.json({ limit: "100kb" });
const uploadJson = express.json({ limit: "8mb" });
app.use((req, res, next) => (req.method === "POST" && req.path === "/api/therapist/documents" ? uploadJson : smallJson)(req, res, next));

app.get("/", (req, res) => {
  res.status(200).json({
    message: "Welcome to the MindWell API",
    status: "Running",
  });
});

// Public and separately authenticated routes first.
app.use("/api/auth", authRoutes);
app.use("/api/scenes", scenesRoutes);
app.use("/api/vr", vrRoutes);
app.use("/api/contact", contactRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/notifications", notificationsRoutes);
// Signed-in user routes (each router authenticates every request).
app.use("/api", profileRoutes);
app.use("/api", sessionsRoutes);
app.use("/api", linksRoutes);

app.use("/api", (req, res) => res.status(404).json({ message: "Not found", code: "NOT_FOUND" }));
app.use(errorHandler);

export default app;
