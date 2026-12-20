using System.Collections.Generic;
using System.Linq;
using UnityEditor;
using UnityEngine;
using UnityEngine.Rendering;

namespace Aquaphobia.EditorTools
{
    /// <summary>
    /// The plants, corals and furniture the scene builders share. Everything is placed as a LODGroup of real meshes:
    /// scanned corals (Smithsonian, CC0), and generated palms, kelp, grasses, umbrellas, towels and pool equipment
    /// (PropMeshes). Meshes and materials live once in Assets/Aquaphobia/Scenery and are updated in place, so every
    /// scene that uses them keeps its references when another scene is rebuilt.
    /// </summary>
    internal static class Scenery
    {
        internal const string Root = "Assets/Aquaphobia/Scenery";
        internal const string Corals = "Assets/Aquaphobia/ThirdParty/SmithsonianCorals";

        internal static readonly string[] BranchingCorals = { "coral_staghorn", "coral_elkhorn", "coral_antler", "coral_cauliflower" };
        internal static readonly string[] MassiveCorals = { "coral_brain", "coral_boulder" };

        // ------------------------------------------------------------------ shared assets

        static readonly Dictionary<string, Object> made = new Dictionary<string, Object>();   // made since the last script reload

        /// <summary>Creates the asset, or overwrites the existing one's contents (its GUID, and so every reference, stays).</summary>
        internal static T Share<T>(string path, System.Func<T> make) where T : Object
        {
            if (made.TryGetValue(path, out var done) && done != null) return (T)done;
            BuilderAssets.EnsureFolder(System.IO.Path.GetDirectoryName(path).Replace('\\', '/'));
            var obj = make();
            obj.name = System.IO.Path.GetFileNameWithoutExtension(path);
            var existing = AssetDatabase.LoadAssetAtPath<T>(path);
            if (existing != null)
            {
                EditorUtility.CopySerialized(obj, existing);
                EditorUtility.SetDirty(existing);
                Object.DestroyImmediate(obj);
                obj = existing;
            }
            else AssetDatabase.CreateAsset(obj, path);
            made[path] = obj;
            return obj;
        }

        static Mesh[] Meshes(string name, int levels, System.Func<string, int, Mesh> make)
        {
            var m = new Mesh[levels];
            for (int i = 0; i < levels; i++)
            {
                int level = i;
                string file = name + "_LOD" + i;
                m[i] = Share($"{Root}/Meshes/{file}.asset", () => make(file, level));
            }
            return m;
        }

        internal static Texture2D Texture(string file, bool normal = false, bool linear = false, int androidSize = 512)
            => PolyHavenAssets.Tex($"{Root}/Textures/{file}", linear, normal, androidSize);

        /// <summary>A lit PBR material from one of our own texture sets (name_diff_1k, _nor_gl_1k, _ms) or plain values.</summary>
        internal static Material Lit(string name, Color color, float smoothness, float metallic = 0f, Texture2D albedo = null, Texture2D normal = null,
                                     float normalScale = 1f, Vector2? tiling = null)
            => Share($"{Root}/Materials/{name}.mat", () =>
            {
                var mat = new Material(Shader.Find("Universal Render Pipeline/Lit")) { enableInstancing = true };
                mat.SetColor("_BaseColor", color);
                mat.SetFloat("_Smoothness", smoothness);
                mat.SetFloat("_Metallic", metallic);
                if (albedo != null) mat.SetTexture("_BaseMap", albedo);
                if (tiling.HasValue) mat.SetTextureScale("_BaseMap", tiling.Value);
                if (normal != null)
                {
                    mat.SetTexture("_BumpMap", normal);
                    mat.SetFloat("_BumpScale", normalScale);
                    mat.EnableKeyword("_NORMALMAP");
                }
                return mat;
            });

        static Material Foliage(string name, Texture2D tex, Color tint, bool cutout, float sway, float speed, float wave, float flutter, float translucency)
            => Share($"{Root}/Materials/{name}.mat", () =>
            {
                var mat = new Material(Shader.Find("Aquaphobia/Foliage")) { enableInstancing = true };
                if (tex != null) mat.SetTexture("_BaseMap", tex);
                mat.SetColor("_BaseColor", tint);
                mat.SetFloat("_AlphaTest", cutout ? 1f : 0f);
                if (cutout) mat.EnableKeyword("_ALPHATEST_ON");
                mat.SetFloat("_Cutoff", 0.35f);
                mat.SetFloat("_SwayAmount", sway);
                mat.SetFloat("_SwaySpeed", speed);
                mat.SetFloat("_SwayWave", wave);
                mat.SetFloat("_Flutter", flutter);
                mat.SetFloat("_Translucency", translucency);
                return mat;
            });

        internal static Material Steel => Lit("StainlessSteel", new Color(0.78f, 0.79f, 0.80f), 0.82f, 1f);
        static Material Rubber => Lit("BlackRubber", new Color(0.05f, 0.05f, 0.055f), 0.25f);
        static Material Bark => Lit("PalmBark", new Color(0.86f, 0.80f, 0.72f), 0.12f, 0f, PolyHavenAssets.Tex($"{PolyHavenAssets.Root}/palm_tree_bark/palm_tree_bark_diff_1k.jpg", false, false, 512),
                                    PolyHavenAssets.Tex($"{PolyHavenAssets.Root}/palm_tree_bark/palm_tree_bark_nor_gl_1k.jpg", true, true, 512));
        static Material PalmLeaf => Foliage("PalmFrond", Texture("palm_frond.png", androidSize: 1024), Color.white, true, 0.16f, 1.1f, 0.25f, 0.035f, 0.55f);
        static Material PottedLeaf => Foliage("PottedFrond", Texture("palm_frond.png", androidSize: 1024), new Color(0.82f, 0.9f, 0.82f), true, 0.006f, 0.5f, 0.2f, 0.001f, 0.4f);
        static Material KelpMat => Foliage("Kelp", Texture("kelp_blade_diff.jpg"), new Color(1.25f, 1.2f, 1.1f), false, 0.55f, 0.55f, 0.55f, 0.025f, 0.8f);
        static Material SeaGrassMat => Foliage("SeaGrass", null, Color.white, false, 0.16f, 0.9f, 1.5f, 0.02f, 0.6f);
        static Material DuneGrassMat => Foliage("DuneGrass", null, Color.white, false, 0.07f, 1.9f, 0.8f, 0.02f, 0.5f);

        // ------------------------------------------------------------------ placing

        /// <summary>
        /// Places one object made of LOD meshes. `materials` are matched to the sub-meshes. `sizes` are the screen heights
        /// (fraction of the view) below which the next level, and after the last one nothing, is drawn.
        /// </summary>
        internal static GameObject Place(Transform parent, string name, Mesh[] lods, Material[] materials, Vector3 position, Quaternion rotation,
                                         float scale = 1f, float[] sizes = null, bool shadows = true)
        {
            sizes ??= lods.Length == 1 ? new[] { 0.01f } : lods.Length == 2 ? new[] { 0.16f, 0.012f } : new[] { 0.28f, 0.09f, 0.012f };
            var root = new GameObject(name);
            root.transform.SetParent(parent, false);
            root.transform.SetPositionAndRotation(position, rotation);
            root.transform.localScale = Vector3.one * scale;
            var levels = new LOD[lods.Length];
            for (int i = 0; i < lods.Length; i++)
            {
                var go = new GameObject("LOD" + i);
                go.transform.SetParent(root.transform, false);
                go.AddComponent<MeshFilter>().sharedMesh = lods[i];
                var r = go.AddComponent<MeshRenderer>();
                r.sharedMaterials = materials.Take(lods[i].subMeshCount).ToArray();
                // the farthest level is too small on screen for its shadow to be missed
                r.shadowCastingMode = shadows && (i == 0 || i < lods.Length - 1) ? ShadowCastingMode.On : ShadowCastingMode.Off;
                GameObjectUtility.SetStaticEditorFlags(go, StaticEditorFlags.OccludeeStatic | StaticEditorFlags.ReflectionProbeStatic);
                levels[i] = new LOD(sizes[i], new Renderer[] { r });
            }
            var group = root.AddComponent<LODGroup>();
            group.SetLODs(levels);
            group.RecalculateBounds();
            return root;
        }

        static Quaternion Yaw(float degrees) => Quaternion.Euler(0f, degrees, 0f);

        // ------------------------------------------------------------------ plants

        /// <summary>A coconut palm, `height` metres to the crown. It leans towards `leanYaw` (degrees, 0 = +Z).</summary>
        internal static GameObject Palm(Transform parent, Vector3 ground, float height, float leanYaw, int variant)
        {
            variant = Mathf.Abs(variant) % 3;
            var m = Meshes("Palm" + variant, 3, (n, l) => PropMeshes.Palm(n, 11 + variant * 7, 7f, 2.9f, 20 + variant * 2, l));
            return Place(parent, "Palm", m, new[] { Bark, PalmLeaf }, ground, Yaw(leanYaw - 90f), height / 7f, new[] { 0.45f, 0.16f, 0.015f });
        }

        /// <summary>A low palm bush (undergrowth, or in a pot when `indoors`).</summary>
        internal static GameObject PalmBush(Transform parent, Vector3 ground, float height, float yaw, bool indoors = false)
        {
            var m = Meshes("PalmBush", 2, (n, l) => PropMeshes.Palm(n, 5, 0f, 1.5f, 13, l));
            return Place(parent, "PalmBush", m, new[] { indoors ? PottedLeaf : PalmLeaf }, ground, Yaw(yaw), height / 1.45f);
        }

        /// <summary>A palm bush in a scanned clay pot (Poly Haven), about 1.7 m high.</summary>
        internal static GameObject PottedPalm(Transform parent, Vector3 floor, float yaw)
        {
            var g = new GameObject("PottedPalm").transform;
            g.SetParent(parent, false);
            g.position = floor;
            float soil = 0f;
            var pot = PolyHavenAssets.Prop("planter_pot_clay", g, floor, yaw, true, 1f, 0.55f);
            if (pot != null) soil = pot.GetComponentInChildren<MeshRenderer>().bounds.size.y * 0.82f;
            PalmBush(g, floor + Vector3.up * soil, 1.35f, yaw * 1.7f, true);
            return g.gameObject;
        }

        internal static GameObject Kelp(Transform parent, Vector3 ground, float height, float yaw, int variant)
        {
            variant = Mathf.Abs(variant) % 3;
            var m = Meshes("Kelp" + variant, 3, (n, l) => PropMeshes.Kelp(n, 3 + variant * 5, 5f, 3 + variant, l));
            return Place(parent, "Kelp", m, new[] { KelpMat }, ground, Yaw(yaw), height / 5f, new[] { 0.5f, 0.2f, 0.03f }, false);
        }

        internal static GameObject SeaGrass(Transform parent, Vector3 ground, float scale, float yaw, int variant)
        {
            variant = Mathf.Abs(variant) % 2;
            var m = Meshes("SeaGrass" + variant, 2, (n, l) => PropMeshes.SeaGrass(n, 21 + variant, l));
            return Place(parent, "SeaGrass", m, new[] { SeaGrassMat }, ground, Yaw(yaw), scale, new[] { 0.15f, 0.025f }, false);
        }

        /// <summary>
        /// Dune grass as a few large meshes that follow the ground, one per stretch of dune, in place of hundreds of
        /// separate tufts. The meshes belong to the scene being built (they follow its ground).
        /// </summary>
        internal static void DuneGrass(Transform parent, System.Func<float, float, float> height, System.Random rnd, int clumps, float xMax, float zNear, float zFar, float clearPath)
        {
            const int chunks = 8;
            for (int c = 0; c < chunks; c++)
            {
                float x0 = Mathf.Lerp(-xMax, xMax, c / (float)chunks), x1 = Mathf.Lerp(-xMax, xMax, (c + 1f) / chunks), cx = (x0 + x1) * 0.5f, cz = (zNear + zFar) * 0.5f;
                var pivot = new Vector3(cx, height(cx, cz), cz);
                var b = new PropMeshes.Builder();
                for (int i = 0; i < clumps / chunks; i++)
                {
                    float x = Mathf.Lerp(x0, x1, (float)rnd.NextDouble()), z = Mathf.Lerp(zNear, zFar, (float)rnd.NextDouble());
                    // grass grows in stands, with bare sand between them
                    if (Mathf.Abs(x) < clearPath || Mathf.PerlinNoise(x * 0.12f + 40f, z * 0.2f + 9f) < 0.38f) continue;
                    PropMeshes.GrassClump(b, rnd, new Vector3(x, height(x, z) - 0.03f, z) - pivot, 16, 0.55f + 0.35f * (float)rnd.NextDouble(), 0.0055f, 0.55f, 0.14f, 3,
                                          new Color(0.28f, 0.27f, 0.13f), new Color(0.62f, 0.58f, 0.34f));
                }
                if (b.Count == 0) continue;
                var go = new GameObject("DuneGrass");
                go.transform.SetParent(parent, false);
                go.transform.position = pivot;
                go.AddComponent<MeshFilter>().sharedMesh = BeachSceneBuilder.SaveAsset(b.ToMesh("DuneGrass" + c), "DuneGrass" + c + ".asset");
                var r = go.AddComponent<MeshRenderer>();
                r.sharedMaterial = DuneGrassMat;
                r.shadowCastingMode = ShadowCastingMode.Off;
            }
        }

        // ------------------------------------------------------------------ corals

        // the museum specimens are bleached skeletons: each is tinted like the living coral
        static readonly (string name, Color color)[] CoralColors =
        {
            ("ochre", new Color(0.84f, 0.58f, 0.27f)), ("olive", new Color(0.60f, 0.62f, 0.30f)),
            ("rose", new Color(0.88f, 0.46f, 0.44f)), ("mauve", new Color(0.60f, 0.46f, 0.74f)),
        };

        static int CoralColor(string kind, int pick)
        {
            switch (kind)
            {
                case "coral_staghorn": return pick % 2 == 0 ? 0 : 3;
                case "coral_elkhorn": return 0;
                case "coral_antler": return pick % 2 == 0 ? 1 : 2;
                case "coral_cauliflower": return pick % 2 == 0 ? 2 : 3;
                case "coral_boulder": return 1;
                default: return pick % 2 == 0 ? 1 : 0;
            }
        }

        static Mesh[] LodMeshes(string folder, string asset)
        {
            var m = AssetDatabase.LoadAllAssetsAtPath($"{folder}/{asset}/{asset}_lods.asset").OfType<Mesh>()
                .OrderByDescending(x => x.vertexCount).ToArray();   // by detail, not by name: Unity renames the file's main mesh after the file
            return m.Length > 0 ? m : null;
        }

        /// <summary>A scanned coral colony about `size` times its natural dimensions, set a little into the ground.</summary>
        internal static GameObject Coral(string kind, Transform parent, Vector3 ground, float yaw, float size, int pick, float tilt = 0f)
        {
            var m = LodMeshes(Corals, kind);
            if (m == null) return null;
            var (colorName, color) = CoralColors[CoralColor(kind, pick)];
            var mat = Share($"{Corals}/{kind}/{kind}_{colorName}.mat", () =>
            {
                var c = new Material(Shader.Find("Universal Render Pipeline/Lit")) { enableInstancing = true };
                c.SetColor("_BaseColor", color);
                c.SetTexture("_BaseMap", PolyHavenAssets.Tex($"{Corals}/{kind}/{kind}_diff_1k.jpg", false, false, 512));
                c.SetTexture("_BumpMap", PolyHavenAssets.Tex($"{Corals}/{kind}/{kind}_nor_gl_1k.jpg", true, true, 512));
                c.SetFloat("_BumpScale", 1f);
                c.EnableKeyword("_NORMALMAP");
                c.SetFloat("_Smoothness", 0.22f);
                return c;
            });
            var rot = Quaternion.Euler(tilt, yaw, tilt * 0.6f);
            return Place(parent, kind, m, new[] { mat }, ground + Vector3.down * (m[0].bounds.size.y * size * 0.07f), rot, size, new[] { 0.30f, 0.10f, 0.015f }, false);
        }

        /// <summary>
        /// A small reef: one or two rocks with coral colonies of different kinds and sizes on and around them.
        /// height(x, z) is the ground. Nothing is taller than maxHeight metres.
        /// </summary>
        internal static void Reef(Transform parent, Vector2 center, float radius, int colonies, System.Func<float, float, float> height, System.Random rnd, bool rocks = true, float size = 1f)
        {
            var g = new GameObject("Reef").transform;
            g.SetParent(parent, false);
            g.position = new Vector3(center.x, height(center.x, center.y), center.y);
            float N(float a, float b) => a + (float)rnd.NextDouble() * (b - a);
            if (rocks)
                for (int i = 0; i < 2; i++)
                {
                    float a = N(0f, 6.28f), d = i * radius * 0.45f, x = center.x + Mathf.Cos(a) * d, z = center.y + Mathf.Sin(a) * d;
                    PolyHavenAssets.Rock(i == 0 ? "rock_09" : "namaqualand_boulder_02", g, new Vector3(x, height(x, z), z), new Vector3(0f, N(0f, 360f), 0f), radius * N(0.75f, 1.0f), false);
                }
            for (int i = 0; i < colonies; i++)
            {
                // colonies crowd near the middle; every third is a massive (round) coral, the rest branch
                float a = i * 2.39996f + N(-0.3f, 0.3f), d = radius * Mathf.Sqrt((i + 0.6f) / colonies) * N(0.8f, 1.1f);
                float x = center.x + Mathf.Cos(a) * d, z = center.y + Mathf.Sin(a) * d;
                string kind = i % 3 == 1 ? MassiveCorals[rnd.Next(MassiveCorals.Length)] : BranchingCorals[(i + rnd.Next(2)) % BranchingCorals.Length];
                Coral(kind, g, new Vector3(x, height(x, z), z), N(0f, 360f), size * N(0.7f, 1.5f), rnd.Next(4), N(-9f, 9f));
            }
        }

        /// <summary>A loose stand of kelp with sea grass at its foot.</summary>
        internal static void KelpStand(Transform parent, Vector2 center, float radius, int plants, float plantHeight, System.Func<float, float, float> height, System.Random rnd)
        {
            var g = new GameObject("KelpStand").transform;
            g.SetParent(parent, false);
            g.position = new Vector3(center.x, height(center.x, center.y), center.y);
            float N(float a, float b) => a + (float)rnd.NextDouble() * (b - a);
            for (int i = 0; i < plants; i++)
            {
                float a = i * 2.39996f + N(-0.4f, 0.4f), d = radius * Mathf.Sqrt((i + 0.3f) / plants);
                float x = center.x + Mathf.Cos(a) * d, z = center.y + Mathf.Sin(a) * d;
                Kelp(g, new Vector3(x, height(x, z), z), plantHeight * N(0.65f, 1.05f), N(0f, 360f), i + rnd.Next(3));
                if (i % 2 == 0) SeaGrass(g, new Vector3(x + 0.6f, height(x + 0.6f, z - 0.5f), z - 0.5f), N(0.7f, 1.1f), N(0f, 360f), i);
            }
        }

        // ------------------------------------------------------------------ beach furniture

        internal static GameObject Umbrella(Transform parent, Vector3 ground, int variant, float tilt, float yaw)
        {
            variant = Mathf.Abs(variant) % 2;
            var white = new Color(0.93f, 0.90f, 0.84f);
            var color = variant == 0 ? new Color(0.90f, 0.62f, 0.16f) : new Color(0.10f, 0.24f, 0.42f);
            var m = Meshes("Umbrella" + variant, 2, (n, l) => PropMeshes.Umbrella(n, color, white, l));
            var cloth = Foliage("UmbrellaCloth", Texture("plaster_diff_1k.jpg"), Color.white, false, 0.02f, 2.2f, 1f, 0.012f, 0.55f);
            var pole = Lit("UmbrellaWood", new Color(0.86f, 0.62f, 0.40f), 0.35f, 0f, PolyHavenAssets.Tex($"{PolyHavenAssets.Root}/wood_floor_deck/wood_floor_deck_diff_1k.jpg", false, false),
                           PolyHavenAssets.Tex($"{PolyHavenAssets.Root}/wood_floor_deck/wood_floor_deck_nor_gl_1k.jpg", true, true), 0.4f);
            return Place(parent, "Umbrella", m, new[] { cloth, pole }, ground, Quaternion.Euler(tilt, yaw, 0f), 1f, new[] { 0.14f, 0.01f });
        }

        /// <summary>A towel laid on the sand, following its slope.</summary>
        internal static GameObject Towel(Transform parent, Vector2 at, float yaw, int variant, System.Func<float, float, float> height)
        {
            variant = Mathf.Abs(variant) % 2;
            var m = Meshes("Towel" + variant, 1, (n, l) => PropMeshes.Towel(n, 3 + variant * 4));
            var mat = Lit(variant == 0 ? "TowelBlue" : "TowelCoral", Color.white, 0.08f, 0f, Texture(variant == 0 ? "towel_blue.jpg" : "towel_coral.jpg"),
                          PolyHavenAssets.Tex($"{PolyHavenAssets.Root}/cotton_jersey/cotton_jersey_nor_gl_1k.jpg", true, true, 512), 0.8f);
            const float e = 0.8f;
            Vector3 n = Vector3.Cross(new Vector3(0f, height(at.x, at.y + e) - height(at.x, at.y - e), 2f * e), new Vector3(2f * e, height(at.x + e, at.y) - height(at.x - e, at.y), 0f)).normalized;
            return Place(parent, "Towel", m, new[] { mat }, new Vector3(at.x, height(at.x, at.y) + 0.004f, at.y), Quaternion.FromToRotation(Vector3.up, n) * Yaw(yaw), 1f, null, false);
        }

        // ------------------------------------------------------------------ pool equipment

        internal static GameObject PoolLadder(Transform parent, Vector3 edge, float yaw)
            => Place(parent, "PoolLadder", Meshes("PoolLadder", 2, PropMeshes.PoolLadder), new[] { Steel, Rubber }, edge, Yaw(yaw), 1f, new[] { 0.2f, 0.01f });

        /// <summary>Handrail of the pool's entry steps; origin on the deck at the pool's edge, +Z into the pool.</summary>
        internal static GameObject Handrail(Transform parent, Vector3 edge, float yaw)
            => Place(parent, "Handrail", Meshes("Handrail", 2, PropMeshes.Handrail), new[] { Steel }, edge, Yaw(yaw), 1f, new[] { 0.2f, 0.01f });

        internal static GameObject DivingBoard(Transform parent, Vector3 deck, float yaw)
        {
            var board = Lit("DivingBoard", new Color(0.86f, 0.89f, 0.90f), 0.5f);
            var grit = Lit("DivingBoardGrit", new Color(0.30f, 0.55f, 0.66f), 0.12f, 0f, null, Texture("plaster_nor_gl_1k.jpg", true, true), 1.5f, new Vector2(6f, 6f));
            var go = Place(parent, "DivingBoard", Meshes("DivingBoard", 2, PropMeshes.DivingBoard), new[] { Steel, board, grit }, deck, Yaw(yaw), 1f, new[] { 0.2f, 0.01f });
            // solid stand on the deck; the board itself is above head-high reach over the water and stays passable
            var box = go.AddComponent<BoxCollider>();
            box.center = new Vector3(0f, 0.95f, 0.85f);
            box.size = new Vector3(0.82f, 1.9f, 2.9f);
            return go;
        }

        internal static GameObject Lounger(Transform parent, Vector3 floor, float yaw)
        {
            var cushion = Lit("LoungerCushion", new Color(0.88f, 0.87f, 0.83f), 0.15f, 0f, null,
                              PolyHavenAssets.Tex($"{PolyHavenAssets.Root}/cotton_jersey/cotton_jersey_nor_gl_1k.jpg", true, true, 512), 0.8f, new Vector2(3f, 3f));
            var frame = Lit("LoungerFrame", new Color(0.62f, 0.64f, 0.66f), 0.6f, 0.9f);
            var go = Place(parent, "Lounger", Meshes("Lounger", 2, PropMeshes.Lounger), new[] { frame, cushion }, floor, Yaw(yaw), 1f, new[] { 0.16f, 0.01f });
            var box = go.AddComponent<BoxCollider>();
            box.center = new Vector3(0f, 0.25f, 0f);
            box.size = new Vector3(0.7f, 0.5f, 1.9f);
            return go;
        }

        internal static Mesh[] ModelLods(string asset) => LodMeshes(PolyHavenAssets.Root, asset);
    }
}
