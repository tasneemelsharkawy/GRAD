
import express from "express";
import authRoutes from "./routes/auth.routes.js";

const app = express();

app.use(express.json());

app.get("/", (req, res) => {
  res.status(200).json({
    message: "Welcome to AERIA API",
    status: "Running",
  });
});

app.use("/api/auth", authRoutes);

export default app;
