using System.Collections.Generic;
using System.Linq;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;

namespace Aquaphobia.EditorTools
{
    /// <summary>
    /// Brings the pool scene (AquaticCenter) up to the look of the sea scenes without rebuilding it: real tile, plaster
    /// and lawn materials, a stainless ladder at each end, a springboard, cushioned loungers, potted and garden palms,
    /// scanned lifebuoys, and a cheaper, more even lighting set-up. The player, managers, water, start positions,
    /// interactions and the room itself are not touched. Can be run again at any time; the pool builder also runs it.
    /// </summary>
    public static class PoolUpgrade
    {
        const string Generated = "Assets/Aquaphobia/Generated";
        const string GroupName = "PoolDressing";

        [MenuItem("MindScene/Upgrade Pool Scene")]
        public static void UpgradeFromMenu()
        {
            if (EditorApplication.isPlaying) { EditorUtility.DisplayDialog("Pool scene", "Stop Play Mode first.", "OK"); return; }
            if (!EditorSceneManager.SaveCurrentModifiedScenesIfUserWantsTo()) return;
            UpgradeScene();
        }

        [MenuItem("MindScene/Rebuild All Scenes")]
        public static void RebuildAllFromMenu()
        {
            if (EditorApplication.isPlaying) { EditorUtility.DisplayDialog("Rebuild scenes", "Stop Play Mode first.", "OK"); return; }
            if (!EditorUtility.DisplayDialog("Rebuild scenes", "This rebuilds the beach, deep-sea and shark scenes and upgrades the pool scene. " +
                    "Anything changed by hand in the first three is lost. It takes a few minutes.", "Rebuild", "Cancel")) return;
            if (!EditorSceneManager.SaveCurrentModifiedScenesIfUserWantsTo()) return;
            RebuildAll();
        }

        public static void RebuildAll()
        {
            BeachSceneBuilder.Build();
            DeepSeaSceneBuilder.Build();
            SharkSceneBuilder.Build();
            UpgradeScene();
        }

        /// <summary>Opens the pool scene, upgrades it and saves it.</summary>
        public static void UpgradeScene()
        {
            var scene = EditorSceneManager.GetActiveScene().path == AquaphobiaSceneBuilder.ScenePath
                ? EditorSceneManager.GetActiveScene()
                : EditorSceneManager.OpenScene(AquaphobiaSceneBuilder.ScenePath, OpenSceneMode.Single);
            var root = scene.GetRootGameObjects().FirstOrDefault(g => g.name == "AquaticCenter");
            if (root == null)
            {
                Debug.LogError("MindScene: " + AquaphobiaSceneBuilder.ScenePath + " has no AquaticCenter object. Build the pool scene first.");
                return;
            }
            Apply(root.transform);
            EditorSceneManager.MarkSceneDirty(scene);
            EditorSceneManager.SaveScene(scene);
            AssetDatabase.SaveAssets();
            Debug.Log("MindScene: pool scene upgraded.");
        }

        /// <summary>Upgrades the pool built under `root`. Deck level is y = 0, the pool is x -12..12, z 0..30.</summary>
        internal static void Apply(Transform root)
        {
            Surfaces(root);

            // out with the stand-ins (and with an earlier run's furniture)
            var old = new[] { GroupName, "PoolLadder", "LightShafts", "Pot", "Leaves", "Leaves2", "LoungerSeat", "LoungerBack", "LoungerLegL", "LoungerLegR" };
            foreach (var t in root.GetComponentsInChildren<Transform>(true).ToArray())
            {
                if (t == null || t == root) continue;
                if (old.Contains(t.name) || t.name.StartsWith("TreeTrunk") || t.name.StartsWith("TreeCrown") || t.name.StartsWith("LifeRing")) Object.DestroyImmediate(t.gameObject);
            }

            var g = new GameObject(GroupName).transform;
            g.SetParent(root, false);
            Equipment(root, g);
            Plants(g);
            Lighting(root);
        }

        // ------------------------------------------------------------------ materials

        static void Surfaces(Transform root)
        {
            // the tile materials keep their tiling (one texture = 1 m); only their look changes
            foreach (var guid in AssetDatabase.FindAssets("t:Material", new[] { Generated }))
            {
                var mat = AssetDatabase.LoadAssetAtPath<Material>(AssetDatabase.GUIDToAssetPath(guid));
                if (mat.name.StartsWith("PoolTile")) Tile(mat, "pool_tile", 0.55f);
                else if (mat.name.StartsWith("DeckTile")) Tile(mat, "deck_tile", 0.7f);
                else if (mat.name.StartsWith("WallTileAccent")) Tile(mat, "navy_tile", 0.55f);
                else
                    switch (mat.name)
                    {
                        case "WallPlaster":
                            Plaster(mat, new Color(0.93f, 0.93f, 0.90f), new Vector2(14f, 5f));
                            break;
                        case "Ceiling":
                            // a pale ceiling: the water mirrors it, and it spreads the light as in a real pool hall
                            Plaster(mat, new Color(0.86f, 0.88f, 0.89f), new Vector2(12f, 16f));
                            break;
                        case "Beam":
                            mat.SetColor("_BaseColor", new Color(0.70f, 0.73f, 0.76f));   // painted steel
                            mat.SetFloat("_Metallic", 0f);
                            mat.SetFloat("_Smoothness", 0.4f);
                            break;
                        case "Navy":   // painted signs and the uniform colour: plain, never tiled
                            mat.SetColor("_BaseColor", new Color(0.06f, 0.13f, 0.30f));
                            mat.SetTexture("_BaseMap", null);
                            mat.SetTexture("_BumpMap", null);
                            mat.SetTexture("_MetallicGlossMap", null);
                            mat.DisableKeyword("_NORMALMAP");
                            mat.DisableKeyword("_METALLICSPECGLOSSMAP");
                            mat.SetFloat("_Metallic", 0f);
                            mat.SetFloat("_Smoothness", 0.6f);
                            break;
                        case "Metal":
                            mat.SetColor("_BaseColor", new Color(0.78f, 0.79f, 0.80f));
                            mat.SetFloat("_Smoothness", 0.78f);
                            break;
                    }
                EditorUtility.SetDirty(mat);
            }

            // the end wall is one stretched box: its tiles were 6 m wide
            SetMaterial(root, "PoolEndWall", TileVariant("PoolTileEndWall", "PoolTile", new Vector2(24f, 5f)));
            // the thin navy trim around the deck, with whole tiles along it
            SetMaterial(root, "TrimN", TileVariant("PoolTrimX", "WallTileAccent", new Vector2(24.6f, 0.3f)));
            SetMaterial(root, "TrimS", TileVariant("PoolTrimX", "WallTileAccent", new Vector2(24.6f, 0.3f)));
            SetMaterial(root, "TrimW", TileVariant("PoolTrimZ", "WallTileAccent", new Vector2(0.3f, 30f)));
            SetMaterial(root, "TrimE", TileVariant("PoolTrimZ", "WallTileAccent", new Vector2(0.3f, 30f)));

            var lawn = Scenery.Lit("PoolLawn", new Color(0.72f, 0.86f, 0.52f), 0.08f, 0f,
                PolyHavenAssets.Tex($"{PolyHavenAssets.Root}/leafy_grass/leafy_grass_diff_1k.jpg", false, false, 512),
                PolyHavenAssets.Tex($"{PolyHavenAssets.Root}/leafy_grass/leafy_grass_nor_gl_1k.jpg", true, true, 512), 1f, new Vector2(60f, 40f));
            foreach (var n in new[] { "GrassNorth", "GrassSouth", "GrassWest", "GrassEast" }) SetMaterial(root, n, lawn);
        }

        static void Tile(Material mat, string set, float bump)
        {
            mat.SetColor("_BaseColor", Color.white);
            mat.SetTexture("_BaseMap", Scenery.Texture(set + "_diff_1k.jpg", androidSize: 1024));
            mat.SetTexture("_BumpMap", Scenery.Texture(set + "_nor_gl_1k.jpg", true, true, 1024));
            mat.SetFloat("_BumpScale", bump);
            mat.EnableKeyword("_NORMALMAP");
            // wet glaze, dull grout
            mat.SetTexture("_MetallicGlossMap", Scenery.Texture(set + "_ms.png", false, true));
            mat.SetFloat("_Metallic", 0f);
            mat.SetFloat("_SmoothnessTextureChannel", 0f);
            mat.SetFloat("_Smoothness", 1f);
            mat.EnableKeyword("_METALLICSPECGLOSSMAP");
            mat.enableInstancing = true;
        }

        static void Plaster(Material mat, Color color, Vector2 tiling)
        {
            mat.SetColor("_BaseColor", color);
            mat.SetTexture("_BaseMap", Scenery.Texture("plaster_diff_1k.jpg"));
            mat.SetTexture("_BumpMap", Scenery.Texture("plaster_nor_gl_1k.jpg", true, true));
            mat.SetTextureScale("_BaseMap", tiling);
            mat.SetFloat("_BumpScale", 0.5f);
            mat.EnableKeyword("_NORMALMAP");
            mat.SetFloat("_Smoothness", 0.18f);
        }

        static Material TileVariant(string name, string source, Vector2 tiling)
            => Scenery.Share($"{Generated}/{name}.mat", () =>
            {
                var m = new Material(AssetDatabase.LoadAssetAtPath<Material>($"{Generated}/{source}.mat"));
                m.SetTextureScale("_BaseMap", tiling);
                return m;
            });

        static IEnumerable<Transform> Named(Transform root, string name) => root.GetComponentsInChildren<Transform>(true).Where(t => t.name == name);

        static void SetMaterial(Transform root, string name, Material mat)
        {
            foreach (var t in Named(root, name))
                if (t.TryGetComponent<MeshRenderer>(out var r)) r.sharedMaterial = mat;
        }

        // ------------------------------------------------------------------ furniture and equipment

        static void Equipment(Transform root, Transform g)
        {
            // ladders in both side walls: shallow end and deep end
            Scenery.PoolLadder(g, new Vector3(12f, 0f, 7f), -90f);
            Scenery.PoolLadder(g, new Vector3(12f, 0f, 27.5f), -90f);
            Scenery.PoolLadder(g, new Vector3(-12f, 0f, 29.2f), 90f);
            // springboard over the 5 m end: stand on the far deck, tip 1.6 m out over the water
            Scenery.DivingBoard(g, new Vector3(7f, 0f, 33.28f), 180f);

            // loungers along the windows, feet to the water; clear of the steps (z 8) and of the place to sit on the edge (z 11)
            float[] loungers = { 13.2f, 14.8f, 17.6f, 19.2f, 22.0f, 23.6f, 26.4f, 28.0f };
            foreach (float z in loungers) Scenery.Lounger(g, new Vector3(-14.0f, 0f, z), 90f);

            // lifebuoys on the far wall and by the shallow end
            foreach (float x in new[] { -8.2f, 2.0f }) PolyHavenAssets.Prop("lifebuoy", g, new Vector3(x, 1.35f, 35.72f), 180f);
            PolyHavenAssets.Prop("lifebuoy", g, new Vector3(15.75f, 1.35f, 12f), -90f);
            PolyHavenAssets.Prop("WetFloorSign_01", g, new Vector3(13.6f, 0f, 1.2f), 215f);

            // the pool-depth sign stood on the water: back onto the deck, beside the place to stand at the edge
            foreach (var t in Named(root, "DepthSign")) t.position = new Vector3(-7.2f, 0f, -0.9f);

            // the handrails of the entry steps: bent steel tube in place of square bars (whose colliders stay)
            foreach (var steps in Named(root, "PoolSteps").ToArray())
                foreach (var bar in steps.GetComponentsInChildren<MeshRenderer>(true).Where(r => r.name.StartsWith("RailBar_")).ToArray())
                {
                    float x = bar.transform.localPosition.x;
                    foreach (var r in steps.GetComponentsInChildren<MeshRenderer>(true))
                        if (r.name.StartsWith("Rail") && Mathf.Abs(r.transform.localPosition.x - x) < 0.01f) r.enabled = false;
                    Scenery.Handrail(g, steps.TransformPoint(new Vector3(x, 0f, 0f)), steps.eulerAngles.y);
                }

            // the safety rope was 12 m long in a 24 m pool: two lengths, wall to wall
            var rope = Named(root, "SafetyRope").FirstOrDefault();
            if (rope != null && Named(root, "SafetyRope").Count() == 1)
            {
                var source = PrefabUtility.GetCorrespondingObjectFromSource(rope.gameObject);
                var second = source != null ? (GameObject)PrefabUtility.InstantiatePrefab(source, rope.parent) : Object.Instantiate(rope.gameObject, rope.parent);
                second.name = "SafetyRope";
                second.transform.SetPositionAndRotation(rope.position + Vector3.right * 6f, rope.rotation);
                rope.position += Vector3.left * 6f;
            }
        }

        static void Plants(Transform g)
        {
            foreach (var p in new[] { new Vector2(-15.2f, 4f), new Vector2(-15.2f, 16.2f), new Vector2(-15.2f, 20.6f), new Vector2(-15.2f, 25f), new Vector2(-15.2f, 34.6f), new Vector2(15.1f, 3f), new Vector2(15.1f, 34.8f), new Vector2(-15.2f, -6.6f), new Vector2(15.1f, -6.6f) })
                Scenery.PottedPalm(g, new Vector3(p.x, 0f, p.y), p.y * 43f);

            // the garden outside the windows
            for (int i = 0; i < 8; i++)
            {
                float z = -5f + i * 6.1f, x = -20.5f - (i * 37 % 5) * 1.1f;
                Scenery.Palm(g, new Vector3(x, -0.12f, z), 5.6f + (i * 53 % 7) * 0.4f, i * 137f, i);
                Scenery.PalmBush(g, new Vector3(-18.6f - (i % 3) * 0.7f, -0.14f, z + 2.7f), 1.5f + (i % 3) * 0.35f, i * 71f);
            }
        }

        // ------------------------------------------------------------------ lighting

        static void Lighting(Transform root)
        {
            var lights = root.Find("Lights");
            var env = root.GetComponentInChildren<EnvironmentManager>(true);
            if (lights == null || env == null) return;

            // The hall had thirty point lights: fifteen HallLights, and fifteen strong CeilingLights in the room itself
            // that the therapist's dimmer never reached. Hung 1.4 m under the ceiling, the last row burnt white spots
            // into the far wall; on Quest each object only takes the four strongest, so long walls were lit in patches.
            // Now one soft light from above for the whole hall, and six lamps for shape and glints, all of them dimmable.
            foreach (var t in root.GetComponentsInChildren<Transform>(true).Where(t => t.name == "HallLight" || t.name == "HallFill" || t.name.StartsWith("CeilingLight")).ToArray())
                Object.DestroyImmediate(t.gameObject);

            var added = new List<Light>();
            Light Add(string name, LightType type, Vector3 position, Vector3 euler, Color color, float intensity, float range)
            {
                var go = new GameObject(name);
                go.transform.SetParent(lights, false);
                go.transform.SetPositionAndRotation(position, Quaternion.Euler(euler));
                var l = go.AddComponent<Light>();
                l.type = type;
                l.color = color;
                l.intensity = intensity;
                if (type != LightType.Directional) l.range = range;
                l.shadows = LightShadows.None;
                added.Add(l);
                return l;
            }
            Add("HallFill", LightType.Directional, new Vector3(0f, 8f, 14f), new Vector3(52f, 28f, 0f), new Color(1f, 0.97f, 0.92f), 1.25f, 0f);
            foreach (float x in new[] { -6f, 6f })
                foreach (float z in new[] { 3f, 14f, 25f })
                    Add("HallLight", LightType.Point, new Vector3(x, 6.9f, z), Vector3.zero, new Color(1f, 0.93f, 0.84f), 9f, 17f);

            // lit, tiled water: the far end fades to pool blue, not to black
            var underwater = Object.FindAnyObjectByType<UnderwaterEffectController>();
            if (underwater != null)
            {
                underwater.clearWaterFog = new Color(0.10f, 0.42f, 0.54f);
                underwater.murkyWaterFog = new Color(0.07f, 0.20f, 0.24f);
                EditorUtility.SetDirty(underwater);
            }

            // the therapist's brightness setting dims these as it did the old ones
            env.dimmableLights = (env.dimmableLights ?? new Light[0]).Where(l => l != null).Concat(added).ToArray();
            EditorUtility.SetDirty(env);
        }
    }
}
