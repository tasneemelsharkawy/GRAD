import { prisma } from "../lib/prisma.js";
import { SCENE_CATALOG } from "../scenes/catalog.js";
import type { ParameterDefinition } from "../scenes/catalog.js";
import { notFound } from "../lib/http.js";

/** Upserts the catalog into the Scene table. Scenes removed from the catalog are deactivated, never deleted. */
export async function syncSceneCatalog() {
  for (const scene of SCENE_CATALOG) {
    const data = {
      name: scene.name, category: scene.category, summary: scene.summary, description: scene.description,
      therapeuticPurpose: scene.therapeuticPurpose, parameters: scene.parameters, sortOrder: scene.sortOrder, isActive: true,
    };
    await prisma.scene.upsert({ where: { slug: scene.slug }, create: { slug: scene.slug, ...data }, update: data });
  }
  await prisma.scene.updateMany({ where: { slug: { notIn: SCENE_CATALOG.map((s) => s.slug) } }, data: { isActive: false } });
}

export const sceneParameters = (scene: { parameters: unknown }) => scene.parameters as ParameterDefinition[];

export async function getActiveScene(id: string) {
  const scene = await prisma.scene.findFirst({ where: { id, isActive: true } });
  if (!scene) throw notFound("Scene");
  return scene;
}

export const publicScene = (scene: { id: string; slug: string; name: string; category: string; summary: string; description: string; therapeuticPurpose: string; parameters: unknown }) => ({
  id: scene.id, slug: scene.slug, name: scene.name, category: scene.category, summary: scene.summary,
  description: scene.description, therapeuticPurpose: scene.therapeuticPurpose, parameters: sceneParameters(scene),
});
