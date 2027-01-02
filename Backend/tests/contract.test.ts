/*
 * The server's half of the VR contract. The Unity edit-mode tests need the Unity editor; these read the C# source and
 * the scene files as text, so a renamed setting or event is noticed on every machine.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { contractIsCurrent } from "../scripts/scene-contract.js";
import { SCENE_CATALOG } from "../src/scenes/catalog.js";
import { TELEMETRY_TYPES } from "../src/scenes/telemetry.js";

const assets = fileURLToPath(new URL("../../VR Scenes/Assets/", import.meta.url));
const read = (path: string) => readFileSync(assets + path, "utf8").replace(/\r\n/g, "\n");
const scripts = readdirSync(`${assets}Scripts`, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".cs")).map((f) => read(`Scripts/${f}`));
const adapter = read("Scripts/AquaphobiaEnvironment.cs");

test("the exported contract is up to date (npm run contract:write)", () => assert.ok(contractIsCurrent()));

test("telemetry: the app and the server use the same event names", () => {
  const used = new Set(scripts.flatMap((s) => [...s.matchAll(/(?:Telemetry\.Send|QueueTelemetry)\(\s*"([^"]+)"/g)].map((m) => m[1]!)));
  assert.deepEqual([...used].sort(), [...TELEMETRY_TYPES].sort());
});

test("scenes: every setting on the website exists in the app, with a range at least as wide", () => {
  const known = new Set([...adapter.split("static bool IsKnownKey")[1]!.split("return true;")[0]!.matchAll(/case "(\w+)"/g)].map((m) => m[1]!));
  const ranges = new Map([...adapter.matchAll(/case "(\w+)": return Number\(v, ([\d.]+), ([\w.]+),/g)].map((m) => [m[1]!, [Number(m[2]), Number(m[3])] as const]));
  const registry = new Map([...read("Scripts/MindScene/SceneRegistry.cs").matchAll(/\{ "([\w-]+)", "(\w+)" \}/g)].map((m) => [m[1]!, m[2]!]));
  for (const scene of SCENE_CATALOG.filter((s) => s.headsetAvailable !== false)) {
    const unity = registry.get(scene.slug);
    assert.ok(unity, `${scene.slug} has no Unity scene in SceneRegistry`);
    const yaml = read(`Aquaphobia/Scenes/${unity}.unity`);
    const site = yaml.split(/^--- /m).find((block) => block.includes(`\n  slug: ${scene.slug}\n`));
    const list = (name: string) => site?.match(new RegExp(`\\n  ${name}:\\n((?:  - .*\\n)*)`))?.[1]?.split("\n").filter(Boolean).map((l) => l.slice(4).trim()) ?? [];
    if (scene.slug !== "aquaphobia-poolside") assert.ok(site, `${unity} doesn't say that it is ${scene.slug}`);
    const [outside, inside, excluded] = [list("catalogKeys"), list("internalKeys"), list("excludedKeys")];
    for (const p of scene.parameters) {
      if (p.object) continue; // the next test
      if (p.key === "pauseExposure") continue; // the router's own setting
      const key = outside.includes(p.key) ? inside[outside.indexOf(p.key)]! : p.key;
      assert.ok(known.has(key) && !excluded.includes(p.key), `${scene.slug}: the app doesn't know ${p.key}`);
      const range = ranges.get(key);
      if (p.type === "number" && range) assert.ok(range[0] <= p.min && !(range[1] < p.max), `${scene.slug}: ${p.key} ${p.min}..${p.max}, but the app takes ${range.join("..")}`);
    }
  }
});

test("scene objects: the app knows the same things, actions, colours and places as the website", () => {
  const source = read("Scripts/SceneObjects.cs");
  const lists = new Map([...source.matchAll(/static readonly string\[\] (\w+) =\s*\{([^}]*)\}/g)].map((m) => [m[1]!, [...m[2]!.matchAll(/"(\w+)"/g)].map((x) => x[1]!)]));
  const known = Object.fromEntries([...source.split("> Known =")[1]!.split("};")[0]!.matchAll(/\{ "([\w.]+)", ("?\w+"?) \}/g)].map((m) => [m[1]!, lists.get(m[2]!) ?? m[2]!]));
  const expected = Object.fromEntries(SCENE_CATALOG.flatMap((s) => s.parameters.filter((p) => p.object)).map((p) => [p.key, p.type === "boolean" ? "null" : p.type === "enum" ? p.options.map((o) => o.value) : p.max === 4 ? '"count"' : '"size"']));
  assert.ok(Object.keys(expected).length > 20);
  assert.deepEqual(known, expected);
});

test("emergency exit: one second on the headset, and it needs no connection", () => {
  assert.match(read("Scripts/EmergencyExit.cs"), /public float holdSeconds = 1f;/);
  const exit = read("Scripts/MindScene/SessionCommandRouter.cs").split("public bool PatientEmergencyExit")[1]!.split("\n        }")[0]!;
  assert.ok(exit.includes("EnterSafeState") && !/GradLink|UnityWebRequest|IsConnected/.test(exit));
});
