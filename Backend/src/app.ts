import express from "express";
import cors from "cors";
import authRoutes from "./routes/auth.routes.js";

const app = express();

// Allow the frontend (a different origin in development and production) to call the API.
// CORS_ORIGIN can list several origins separated by commas.
const allowedOrigins = (process.env.CORS_ORIGIN || "http://localhost:5173")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(cors({ origin: allowedOrigins }));
app.use(express.json());

app.get("/", (req, res) => {
  res.status(200).json({
    message: "Welcome to AERIA API",
    status: "Running",
  });
});

app.use("/api/auth", authRoutes);

export default app;
