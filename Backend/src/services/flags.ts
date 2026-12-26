import { prisma } from "../lib/prisma.js";
import { HttpError, conflict } from "../lib/http.js";
import { SCENE_CATALOG } from "../scenes/catalog.js";
import { audit, type Actor } from "./audit.js";

/*
 * Feature switches: things that must never be on by accident. Each has a safe default; an administrator changes it with
 * a reason, and both go into the audit log.
 *
 * A scene needs two things: the Unity app contains it (`headsetAvailable` in the catalog) and its switch is on. In
 * production every scene starts off, until its test on a real headset is signed (docs/HEADSET_TEST.md). Elsewhere the
 * scenes are on, because that test and the automatic ones need them.
 */
/** No AI in production until docs/AI.md is done. Named, so that a server without NODE_ENV counts as production. */
const aiAllowedHere = () => process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test";
type Flag = { key: string; label: string; description: string; default: () => boolean; ready: () => boolean };

export const FLAGS: Flag[] = [
  { key: "ai.assistant", label: "AI scene assistant", description: "Turns a therapist's instruction into a proposal that the therapist approves. For development only: it can't be switched on in production.", default: () => false, ready: aiAllowedHere },
  ...SCENE_CATALOG.map((scene): Flag => ({
    key: `scene.${scene.slug}`, label: scene.name, description: "Switch it on after its headset test is signed.",
    default: () => process.env.NODE_ENV !== "production" && scene.headsetAvailable !== false, ready: () => scene.headsetAvailable !== false,
  })),
];
const known = (key: string) => FLAGS.find((f) => f.key === key);

/** Something that isn't ready is off, whatever the table says. */
export async function flagOn(key: string) {
  const flag = known(key);
  if (!flag?.ready()) return false;
  return (await prisma.featureFlag.findUnique({ where: { key } }))?.enabled ?? flag.default();
}

export async function listFlags() {
  const rows = await prisma.featureFlag.findMany();
  const people = await prisma.user.findMany({ where: { id: { in: rows.flatMap((r) => (r.updatedById ? [r.updatedById] : [])) } }, select: { id: true, firstName: true, lastName: true } });
  return FLAGS.map((f) => {
    const row = rows.find((r) => r.key === f.key);
    const by = people.find((p) => p.id === row?.updatedById);
    return { key: f.key, label: f.label, description: f.description, ready: f.ready(), enabled: f.ready() && (row?.enabled ?? f.default()), reason: row?.reason ?? null, updatedAt: row?.updatedAt ?? null, updatedBy: by ? `${by.firstName} ${by.lastName}` : null };
  });
}

export async function setFlag(actor: Actor, key: string, enabled: boolean, reason: string) {
  const flag = known(key);
  if (!flag) throw new HttpError(404, "Feature not found", "NOT_FOUND");
  if (enabled && !flag.ready()) throw conflict("This feature isn't available here yet, so it can't be switched on.", "FEATURE_NOT_READY");
  await prisma.$transaction(async (tx) => {
    await tx.featureFlag.upsert({ where: { key }, create: { key, enabled, reason, updatedById: actor.id }, update: { enabled, reason, updatedById: actor.id } });
    // The scene table carries the result, so every query that asks for usable scenes follows the switch.
    if (key.startsWith("scene.")) await tx.scene.updateMany({ where: { slug: key.slice(6) }, data: { headsetAvailable: enabled } });
    await audit(tx, actor, { action: "flag.changed", entityType: "FeatureFlag", entityId: key, reason, metadata: { enabled } });
  });
}
