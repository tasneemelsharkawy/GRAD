import { listFlags } from "./flags.js";
import { prisma } from "../lib/prisma.js";
import { SCENE_CATALOG } from "../scenes/catalog.js";
import type { ParameterDefinition } from "../scenes/catalog.js";
import { conflict, notFound } from "../lib/http.js";

/** Upserts the catalog into the Scene table. Scenes removed from the catalog are deactivated, never deleted. */
export async function syncSceneCatalog() {
  const flags = await listFlags();
  for (const scene of SCENE_CATALOG) {
    const data = {
      name: scene.name, category: scene.category, summary: scene.summary, description: scene.description,
      therapeuticPurpose: scene.therapeuticPurpose, parameters: scene.parameters, sortOrder: scene.sortOrder, isActive: true, headsetAvailable: flags.find((f) => f.key === `scene.${scene.slug}`)!.enabled,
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

/** A scene that is in the headset application and switched on (services/flags.ts); others can be read about but not used. */
export function requireHeadsetScene<T extends { headsetAvailable: boolean }>(scene: T): T {
  if (!scene.headsetAvailable) throw conflict("This scene isn't available for sessions yet. Choose another scene.", "SCENE_NOT_IN_HEADSET");
  return scene;
}

export const publicScene = (scene: { id: string; slug: string; name: string; category: string; summary: string; description: string; therapeuticPurpose: string; headsetAvailable: boolean; parameters: unknown }) => ({
  id: scene.id, slug: scene.slug, name: scene.name, category: scene.category, summary: scene.summary,
  description: scene.description, therapeuticPurpose: scene.therapeuticPurpose, headsetAvailable: scene.headsetAvailable, parameters: sceneParameters(scene),
});
