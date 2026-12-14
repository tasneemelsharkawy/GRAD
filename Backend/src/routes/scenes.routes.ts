import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { notFound } from "../lib/http.js";
import { publicScene } from "../services/scenes.js";

// Public: the website lists the available therapeutic experiences.
const router = Router();

router.get("/", async (_req, res) => {
  const scenes = await prisma.scene.findMany({ where: { isActive: true }, orderBy: { sortOrder: "asc" } });
  res.json({ scenes: scenes.map(publicScene) });
});

router.get("/:slug", async (req, res) => {
  const scene = await prisma.scene.findFirst({ where: { slug: String(req.params.slug), isActive: true } });
  if (!scene) throw notFound("Scene");
  res.json({ scene: publicScene(scene) });
});

export default router;
