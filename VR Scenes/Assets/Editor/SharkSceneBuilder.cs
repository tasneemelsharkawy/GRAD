using System.Collections.Generic;
using System.Linq;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;
using B = Aquaphobia.EditorTools.BeachSceneBuilder;

namespace Aquaphobia.EditorTools
{
    /// <summary>
    /// Generates the shark scene for squalophobia (catalog slug "squalophobia-sharks"), separate from the beach
    /// scene: an aquarium (a corridor of shark pictures, a hall in front of a large tank, a glass tunnel through
    /// the tank) and, for the last stages, a calm beach with a shark's fin far out at sea. The sharks themselves are
    /// procedural (SharkBody) and kept beyond the stage's distance by SharkDirector.
    ///
    /// Everything it creates lives in Assets/Aquaphobia/Sharks and Assets/Aquaphobia/Scenes/Sharks.unity.
    /// </summary>
    public static class SharkSceneBuilder
    {
        public const string ScenePath = "Assets/Aquaphobia/Scenes/Sharks.unity";
        const string ConfigPath = "Assets/Aquaphobia/Configurations/Config_Sharks.asset";
        const int IgnoreRaycast = 2;
        internal const string SharkModelFolder = "Assets/Aquaphobia/Models/Shark";

        // aquarium layout (world space), far inland behind the dunes so it is never seen from the beach
        const float CorridorZ0 = -204f, CorridorZ1 = -188f, CorridorHalfW = 2f, CorridorH = 3.2f;
        const float HallZ1 = -176f, HallHalfW = 10f, HallH = 5f;   // the hall runs from CorridorZ1 to the glass
        const float GlassZ = -176f, TankZ1 = -154f, TankFloorY = -0.3f, TankTopY = 4.7f;
        const float TunnelX = -5f, TunnelAxisY = 0.3f, TunnelR = 2f, TunnelEndZ = -160f;

        static Material floorMat, wallMat, ceilingMat, tankWall, tankSand, glass, haze, tankSurface, frame;

        [MenuItem("MindScene/Build Shark Scene (squalophobia-sharks)")]
        public static void BuildFromMenu()
        {
            if (EditorApplication.isPlaying)
            {
                EditorUtility.DisplayDialog("Shark scene", "Stop Play Mode first, then build the scene again.", "OK");
                return;
            }
            if (!EditorUtility.DisplayDialog("Shark scene", "This creates (or replaces) " + ScenePath +
                    " and the assets in Assets/Aquaphobia/Sharks. Other scenes are not changed.", "Build", "Cancel")) return;
            if (!EditorSceneManager.SaveCurrentModifiedScenesIfUserWantsTo()) return;
            Build();
        }

        public static void Build()
        {
            B.Folder = "Assets/Aquaphobia/Sharks";
            BuilderAssets.EnsureFolder(B.Folder);
            var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
            B.root = new GameObject("Sharks").transform;

            B.CreateMaterials();
            CreateAquariumMaterials();
            var sun = B.BuildSkyAndSun();

            // the open-sea part: the same bay as the beach scene
            B.BuildSand();
            var water = B.BuildSea(out var trigger);
            B.BuildSwash();
            B.BuildBoardwalk();
            B.BuildProps();

            BuildAquarium();
            var director = new GameObject("Sharks").AddComponent<SharkDirector>();
            director.transform.SetParent(B.root, false);
            director.tankMin = new Vector3(-HallHalfW, TankFloorY, GlassZ);
            director.tankMax = new Vector3(HallHalfW, TankTopY, TankZ1);
            director.glassZ = GlassZ;
            director.tunnelX = TunnelX;
            director.tunnelAxisY = TunnelAxisY;
            director.tunnelRadius = TunnelR;
            director.tunnelStartZ = GlassZ;
            director.tunnelEndZ = TunnelEndZ;
            // sharkMaterial is left empty: the director makes a lit material with the countershaded skin at runtime
            // a real shark model, if one has been put in Assets/Aquaphobia/Models/Shark (see the README there)
            // the real, animated shark model where present (Models/Shark); else the procedural shark
            var sharkModel = SharkModelImport.Prepare(out float sharkYaw);
            if (sharkModel != null)
            {
                director.sharkPrefab = sharkModel;
                director.prefabYaw = sharkYaw;
            }

            var underwater = B.BuildVolumes();
            BuildSystems(water, trigger, underwater);

            RenderSettings.sun = sun;
            EditorSceneManager.SaveScene(scene, ScenePath);
            var list = EditorBuildSettings.scenes.ToList();
            if (!list.Any(s => s.path == ScenePath)) list.Add(new EditorBuildSettingsScene(ScenePath, true));
            EditorBuildSettings.scenes = list.ToArray();
            AssetDatabase.SaveAssets();
            Debug.Log("MindScene: shark scene built at " + ScenePath);
        }

        // ------------------------------------------------------------------ materials

        static void CreateAquariumMaterials()
        {
            floorMat = B.Lit("AquariumFloor", new Color(0.32f, 0.34f, 0.37f), 0.45f);
            wallMat = B.Lit("AquariumWall", new Color(0.30f, 0.36f, 0.44f), 0.2f);
            ceilingMat = B.Lit("AquariumCeiling", new Color(0.06f, 0.07f, 0.09f), 0.1f);
            frame = B.Lit("GlassFrame", new Color(0.12f, 0.13f, 0.15f), 0.6f, null, null, 0f, Vector2.one, 0.6f);
            tankWall = B.Lit("TankWall", new Color(0.10f, 0.34f, 0.42f), 0.15f);
            tankSand = PolyHavenAssets.Pbr("aerial_beach_01", "TankSandScan", new Color(0.78f, 0.82f, 0.80f), new Vector2(3f, 3.3f)) ?? B.Lit("TankSand", new Color(0.50f, 0.62f, 0.62f), 0.2f,
                AssetDatabase.LoadAssetAtPath<Texture2D>(B.Folder + "/SandAlbedo.png"),
                AssetDatabase.LoadAssetAtPath<Texture2D>(B.Folder + "/SandRipples.png"), 0.4f, new Vector2(0.4f, 0.4f));
            // unlit: a lit glass would mirror the outdoor sky probe, which looks wrong indoors
            glass = Unlit("AquariumGlass", new Color(0.30f, 0.62f, 0.72f, 0.10f), null, true);
            haze = Unlit("TankHaze", new Color(0.06f, 0.36f, 0.48f, 0.22f), null, true);
            tankSurface = Unlit("TankSurface", new Color(0.45f, 0.80f, 0.92f, 0.45f),
                AssetDatabase.LoadAssetAtPath<Texture2D>(B.Folder + "/FoamNoise.png"), true);
            tankSurface.SetTextureScale("_BaseMap", new Vector2(2.5f, 2.5f));
        }

        static Material Unlit(string name, Color color, Texture2D tex, bool transparent)
        {
            var mat = new Material(Shader.Find("Universal Render Pipeline/Unlit")) { name = name };
            mat.SetColor("_BaseColor", color);
            if (tex != null) mat.SetTexture("_BaseMap", tex);
            if (transparent)
            {
                mat.SetFloat("_Surface", 1f);
                mat.SetFloat("_Blend", 0f);
                mat.SetFloat("_SrcBlend", (float)BlendMode.SrcAlpha);
                mat.SetFloat("_DstBlend", (float)BlendMode.OneMinusSrcAlpha);
                mat.SetFloat("_ZWrite", 0f);
                mat.SetFloat("_Cull", 0f);
                mat.SetOverrideTag("RenderType", "Transparent");
                mat.EnableKeyword("_SURFACE_TYPE_TRANSPARENT");
                mat.renderQueue = (int)RenderQueue.Transparent;
            }
            return B.SaveAsset(mat, name + ".mat");
        }

        // ------------------------------------------------------------------ aquarium

        static void BuildAquarium()
        {
            var g = B.Group("Aquarium");
            float midCZ = (CorridorZ0 + CorridorZ1) * 0.5f, lenC = CorridorZ1 - CorridorZ0;
            float midHZ = (CorridorZ1 + HallZ1) * 0.5f, lenH = HallZ1 - CorridorZ1;

            // corridor with the pictures
            B.Box(g, "CorridorFloor", new Vector3(0f, -0.1f, midCZ), new Vector3(CorridorHalfW * 2f, 0.2f, lenC), floorMat);
            B.Box(g, "CorridorCeiling", new Vector3(0f, CorridorH + 0.1f, midCZ), new Vector3(CorridorHalfW * 2f + 0.4f, 0.2f, lenC), ceilingMat);
            B.Box(g, "CorridorWallL", new Vector3(-CorridorHalfW - 0.1f, CorridorH * 0.5f, midCZ), new Vector3(0.2f, CorridorH, lenC), wallMat);
            B.Box(g, "CorridorWallR", new Vector3(CorridorHalfW + 0.1f, CorridorH * 0.5f, midCZ), new Vector3(0.2f, CorridorH, lenC), wallMat);
            B.Box(g, "CorridorEnd", new Vector3(0f, CorridorH * 0.5f, CorridorZ0 - 0.1f), new Vector3(CorridorHalfW * 2f + 0.4f, CorridorH, 0.2f), wallMat);
            Posters(g);

            // hall in front of the tank
            B.Box(g, "HallFloor", new Vector3(0f, -0.1f, midHZ), new Vector3(HallHalfW * 2f, 0.2f, lenH), floorMat);
            B.Box(g, "HallCeiling", new Vector3(0f, HallH + 0.1f, (CorridorZ1 + TankZ1) * 0.5f), new Vector3(HallHalfW * 2f + 0.6f, 0.2f, TankZ1 - CorridorZ1 + 0.4f), ceilingMat);
            B.Box(g, "HallWallL", new Vector3(-HallHalfW - 0.1f, HallH * 0.5f, (CorridorZ1 + TankZ1) * 0.5f), new Vector3(0.2f, HallH + 0.6f, TankZ1 - CorridorZ1), wallMat);
            B.Box(g, "HallWallR", new Vector3(HallHalfW + 0.1f, HallH * 0.5f, (CorridorZ1 + TankZ1) * 0.5f), new Vector3(0.2f, HallH + 0.6f, TankZ1 - CorridorZ1), wallMat);
            float sideW = HallHalfW - CorridorHalfW;
            B.Box(g, "HallBackL", new Vector3(-(CorridorHalfW + sideW * 0.5f), HallH * 0.5f, CorridorZ1 - 0.1f), new Vector3(sideW, HallH, 0.2f), wallMat);
            B.Box(g, "HallBackR", new Vector3(CorridorHalfW + sideW * 0.5f, HallH * 0.5f, CorridorZ1 - 0.1f), new Vector3(sideW, HallH, 0.2f), wallMat);
            B.Box(g, "HallBackTop", new Vector3(0f, (CorridorH + HallH) * 0.5f, CorridorZ1 - 0.1f), new Vector3(CorridorHalfW * 2f, HallH - CorridorH, 0.2f), wallMat);
            foreach (float x in new[] { -5.5f, 5.5f })
            {
                B.Box(g, "BenchSeat", new Vector3(x, 0.45f, -183.5f), new Vector3(2.2f, 0.08f, 0.5f), B.woodDark);
                B.Box(g, "BenchBase", new Vector3(x, 0.21f, -183.5f), new Vector3(1.8f, 0.42f, 0.35f), frame, false);
            }

            // the tank: sand floor, dark walls, a shimmering surface, rocks, depth haze
            float midTZ = (GlassZ + TankZ1) * 0.5f, lenT = TankZ1 - GlassZ;
            B.Box(g, "TankBottom", new Vector3(0f, TankFloorY - 0.1f, midTZ), new Vector3(HallHalfW * 2f, 0.2f, lenT), tankSand, false);
            B.Box(g, "TankWallL", new Vector3(-HallHalfW - 0.05f, 2.5f, midTZ), new Vector3(0.1f, 6f, lenT), tankWall, false);
            B.Box(g, "TankWallR", new Vector3(HallHalfW + 0.05f, 2.5f, midTZ), new Vector3(0.1f, 6f, lenT), tankWall, false);
            B.Box(g, "TankWallBack", new Vector3(0f, 2.5f, TankZ1 + 0.05f), new Vector3(HallHalfW * 2f, 6f, 0.1f), tankWall, false);
            var surface = GameObject.CreatePrimitive(PrimitiveType.Quad);
            surface.name = "TankSurface";
            surface.transform.SetParent(g, false);
            surface.transform.position = new Vector3(0f, TankTopY, midTZ);
            surface.transform.rotation = Quaternion.Euler(-90f, 0f, 0f);   // faces down
            surface.transform.localScale = new Vector3(HallHalfW * 2f, lenT, 1f);
            surface.GetComponent<MeshRenderer>().sharedMaterial = tankSurface;
            Object.DestroyImmediate(surface.GetComponent<Collider>());
            surface.AddComponent<TextureScroll>();
            var rnd = new System.Random(13);
            for (int i = 0; i < 16; i++)
            {
                float x = -9f + (float)rnd.NextDouble() * 18f, z = -170f + (float)rnd.NextDouble() * 15f;
                if (Mathf.Abs(x - TunnelX) < TunnelR + 0.8f && z < TunnelEndZ + 0.5f) continue;
                float rs = 0.6f + (float)rnd.NextDouble() * 1.8f;
                var scanned = PolyHavenAssets.Rock(i % 2 == 0 ? "namaqualand_boulder_02" : "rock_09", g,
                    new Vector3(x, TankFloorY, z), new Vector3(0f, (float)rnd.NextDouble() * 360f, 0f), rs * 1.5f, false);
                if (scanned != null) scanned.name = "TankRock";
            }
            // corals on the sand and kelp along the walls: low, or out of the way, so the sharks have the open water
            float Floor(float x, float z) => TankFloorY;
            foreach (var r in new[] { new Vector3(2.2f, -172.6f, 1.1f), new Vector3(7.2f, -170.5f, 1.3f), new Vector3(3.6f, -165.5f, 1.4f), new Vector3(-1.2f, -169f, 0.8f), new Vector3(-8.4f, -164.5f, 0.8f), new Vector3(-4.5f, -157.8f, 1.2f), new Vector3(6.5f, -159.5f, 1.4f) })
                Scenery.Reef(g, new Vector2(r.x, r.y), r.z, 6, Floor, rnd, false, 0.62f);
            foreach (var k in new[] { new Vector3(9.2f, -173.5f, 2.6f), new Vector3(9.3f, -166f, 3.2f), new Vector3(9.2f, -156.5f, 3.6f), new Vector3(4.5f, -155f, 3.4f), new Vector3(0.5f, -154.9f, 3.0f), new Vector3(-6f, -155f, 3.5f), new Vector3(-9.3f, -157.5f, 3.6f), new Vector3(-9.3f, -168f, 2.8f) })
                Scenery.Kelp(g, new Vector3(k.x, TankFloorY, k.y), k.z, k.y * 47f, Mathf.RoundToInt(k.x));
            // haze sheets: far things in the tank fade into blue (kept clear of the tunnel)
            foreach (float z in new[] { -170f, -164f })
                HazeSheet(g, new Vector3((TunnelX + TunnelR + 0.6f + HallHalfW) * 0.5f, 2.2f, z), new Vector2(HallHalfW - TunnelX - TunnelR - 0.6f, 5f));
            foreach (float z in new[] { -158f, -156f })
                HazeSheet(g, new Vector3(0f, 2.2f, z), new Vector2(HallHalfW * 2f, 5f));

            // the glass front, with an opening for the tunnel, in a dark frame
            float gx0 = -HallHalfW + 0.5f, gx1 = HallHalfW - 0.5f, tunnelL = TunnelX - TunnelR, tunnelRgt = TunnelX + TunnelR;
            GlassPane(g, "GlassLeft", gx0, tunnelL, 0.1f, 4.6f);
            GlassPane(g, "GlassRight", tunnelRgt, gx1, 0.1f, 4.6f);
            GlassPane(g, "GlassOverTunnel", tunnelL, tunnelRgt, TunnelAxisY + TunnelR, 4.6f);
            B.Box(g, "FrameTop", new Vector3(0f, 4.75f, GlassZ - 0.05f), new Vector3(HallHalfW * 2f, 0.3f, 0.25f), frame, false);
            B.Box(g, "FrameBottom", new Vector3(0f, 0.05f, GlassZ - 0.05f), new Vector3(HallHalfW * 2f, 0.1f, 0.25f), frame, false);
            B.Box(g, "FrameL", new Vector3(-HallHalfW + 0.25f, 2.4f, GlassZ - 0.05f), new Vector3(0.5f, 4.8f, 0.25f), frame, false);
            B.Box(g, "FrameR", new Vector3(HallHalfW - 0.25f, 2.4f, GlassZ - 0.05f), new Vector3(0.5f, 4.8f, 0.25f), frame, false);

            // glass tunnel into the tank: a walkway under a half-tube of glass, closed at the far end
            B.Box(g, "TunnelFloor", new Vector3(TunnelX, -0.1f, (GlassZ + TunnelEndZ) * 0.5f), new Vector3(TunnelR * 2f, 0.2f, TunnelEndZ - GlassZ), floorMat);
            var tube = new GameObject("TunnelGlass");
            tube.transform.SetParent(g, false);
            tube.AddComponent<MeshFilter>().sharedMesh = B.SaveAsset(TunnelMesh(), "TunnelGlass.asset");
            tube.AddComponent<MeshRenderer>().sharedMaterial = glass;
            foreach (float side in new[] { -1f, 1f })   // invisible walls along the glass
            {
                var w = B.Box(g, "TunnelWall", new Vector3(TunnelX + side * (TunnelR - 0.25f), 1.2f, (GlassZ + TunnelEndZ) * 0.5f), new Vector3(0.1f, 2.4f, TunnelEndZ - GlassZ), frame);
                w.GetComponent<MeshRenderer>().enabled = false;
                w.layer = IgnoreRaycast;
            }
            var end = B.Box(g, "TunnelEndWall", new Vector3(TunnelX, 1.2f, TunnelEndZ - 0.2f), new Vector3(TunnelR * 2f, 2.4f, 0.1f), frame);
            end.GetComponent<MeshRenderer>().enabled = false;
            end.layer = IgnoreRaycast;
            // tunnel floor lights
            var strip = Unlit("TunnelLightStrip", new Color(0.35f, 0.75f, 0.85f), null, false);
            foreach (float side in new[] { -1f, 1f })
                B.Box(g, "TunnelLightStrip", new Vector3(TunnelX + side * 1.55f, 0.015f, (GlassZ + TunnelEndZ) * 0.5f), new Vector3(0.05f, 0.03f, TunnelEndZ - GlassZ - 0.4f), strip, false);

            // building shell around the tank
            B.Box(g, "RoofOverTank", new Vector3(0f, 6.2f, midTZ), new Vector3(HallHalfW * 2f + 1f, 0.3f, lenT + 1f), ceilingMat, false);

            // lights: dim warm corridor and hall, bright blue-green in the tank
            Light Point(string name, Vector3 p, Color c, float intensity, float range)
            {
                var go = new GameObject(name);
                go.transform.SetParent(g, false);
                go.transform.position = p;
                var l = go.AddComponent<Light>();
                l.type = LightType.Point;
                l.color = c;
                l.intensity = intensity;
                l.range = range;
                l.shadows = LightShadows.None;
                return l;
            }
            var warm = new Color(1f, 0.85f, 0.7f);
            foreach (float z in new[] { -201f, -196.5f, -192f })
                Point("CorridorLight", new Vector3(0f, CorridorH - 0.3f, z), warm, 4f, 8f);
            Point("HallLight", new Vector3(-5f, HallH - 0.4f, -183f), warm, 3f, 11f);
            Point("HallLight", new Vector3(5f, HallH - 0.4f, -183f), warm, 3f, 11f);
            // above the water, under the roof (as real aquarium lamps). Kept soft: a point light only 2 m above a
            // shark's back lit it several times brighter than the rest of the tank, and bloom then turned the
            // shark into a white glare. The tank's base light is the ambient light and the blue haze.
            foreach (var p in new[] { new Vector3(-5f, 5.8f, -170f), new Vector3(4f, 5.8f, -168f), new Vector3(0f, 5.8f, -159f) })
                Point("TankLight", p, new Color(0.45f, 0.85f, 1f), 1.5f, 12f);
            Point("TunnelLight", new Vector3(TunnelX, 1.9f, -168f), new Color(0.6f, 0.85f, 1f), 0.9f, 6f);
        }

        static void GlassPane(Transform g, string name, float x0, float x1, float y0, float y1)
        {
            var pane = B.Box(g, name, new Vector3((x0 + x1) * 0.5f, (y0 + y1) * 0.5f, GlassZ - 0.05f), new Vector3(x1 - x0, y1 - y0, 0.08f), glass);
            pane.isStatic = false;
        }

        static void HazeSheet(Transform g, Vector3 center, Vector2 size)
        {
            var q = GameObject.CreatePrimitive(PrimitiveType.Quad);
            q.name = "TankHaze";
            q.transform.SetParent(g, false);
            q.transform.position = center;
            q.transform.localScale = new Vector3(size.x, size.y, 1f);
            q.GetComponent<MeshRenderer>().sharedMaterial = haze;
            q.GetComponent<MeshRenderer>().shadowCastingMode = ShadowCastingMode.Off;
            Object.DestroyImmediate(q.GetComponent<Collider>());
        }

        /// <summary>Half a tube of glass along Z (both sides), with a half-disc closing the far end.</summary>
        static Mesh TunnelMesh()
        {
            const int seg = 24;
            var v = new List<Vector3>();
            var t = new List<int>();
            for (int i = 0; i <= seg; i++)
            {
                float a = Mathf.PI * i / seg;   // 0 = right, pi = left
                float x = TunnelX + Mathf.Cos(a) * TunnelR, y = TunnelAxisY + Mathf.Sin(a) * TunnelR;
                v.Add(new Vector3(x, Mathf.Max(0f, y), GlassZ));
                v.Add(new Vector3(x, Mathf.Max(0f, y), TunnelEndZ));
            }
            int tubeCount = v.Count;
            for (int i = 0; i < seg; i++)
            {
                int a = i * 2, b = a + 2;
                t.AddRange(new[] { a, a + 1, b, b, a + 1, b + 1 });
            }
            int capCenter = v.Count;
            v.Add(new Vector3(TunnelX, TunnelAxisY, TunnelEndZ));
            for (int i = 0; i < seg; i++) t.AddRange(new[] { capCenter, i * 2 + 1, i * 2 + 3 });
            // the other side of every triangle
            int n = t.Count;
            for (int i = 0; i < n; i += 3) t.AddRange(new[] { t[i], t[i + 2], t[i + 1] });
            var m = new Mesh { name = "TunnelGlass" };
            m.SetVertices(v);
            m.SetTriangles(t, 0);
            m.RecalculateNormals();
            m.RecalculateBounds();
            return m;
        }

        // ------------------------------------------------------------------ pictures

        static void Posters(Transform g)
        {
            var specs = new[]
            {
                (z: -200.5f, side: 1f, seed: 1, w: 1.5f),
                (z: -197.5f, side: 1f, seed: 2, w: 1.1f),
                (z: -194.5f, side: 1f, seed: 3, w: 1.5f),
                (z: -199f, side: -1f, seed: 4, w: 1.3f),
                (z: -195.5f, side: -1f, seed: 5, w: 1.3f),
                (z: -191.5f, side: -1f, seed: 6, w: 1.6f),
            };
            foreach (var p in specs)
            {
                var tex = B.SaveTex(PosterTexture("SharkPicture" + p.seed, p.seed), "SharkPicture" + p.seed);
                var mat = new Material(Shader.Find("Universal Render Pipeline/Unlit")) { name = "SharkPicture" + p.seed };
                mat.SetTexture("_BaseMap", tex);
                mat.SetColor("_BaseColor", new Color(0.9f, 0.9f, 0.9f));
                mat = B.SaveAsset(mat, "SharkPicture" + p.seed + ".mat");
                var q = GameObject.CreatePrimitive(PrimitiveType.Quad);
                q.name = "SharkPicture";
                q.transform.SetParent(g, false);
                q.transform.position = new Vector3(p.side * (CorridorHalfW - 0.02f), 1.65f, p.z);
                q.transform.rotation = Quaternion.Euler(0f, p.side * 90f, 0f);   // faces into the corridor
                q.transform.localScale = new Vector3(p.w, p.w * 0.66f, 1f);
                q.GetComponent<MeshRenderer>().sharedMaterial = mat;
                Object.DestroyImmediate(q.GetComponent<Collider>());
                B.Box(g, "PictureFrame", q.transform.position + new Vector3(p.side * 0.011f, 0f, 0f), new Vector3(0.02f, p.w * 0.66f + 0.08f, p.w + 0.08f), frame, false);
            }
        }

        /// <summary>A calm, illustration-like picture of a shark in blue water (no text), different per seed.</summary>
        static Texture2D PosterTexture(string name, int seed)
        {
            const int w = 384, h = 256;
            var rnd = new System.Random(seed);
            var tex = new Texture2D(w, h, TextureFormat.RGBA32, false) { name = name };
            var px = new Color[w * h];
            Color top = Color.Lerp(new Color(0.25f, 0.62f, 0.80f), new Color(0.35f, 0.70f, 0.75f), (float)rnd.NextDouble());
            Color bottom = new Color(0.02f, 0.14f, 0.28f);
            float scale = 0.55f + (float)rnd.NextDouble() * 0.35f;       // how much of the picture the shark fills
            float cx = 0.5f + ((float)rnd.NextDouble() - 0.5f) * 0.2f, cy = 0.5f + ((float)rnd.NextDouble() - 0.5f) * 0.15f;
            bool flip = rnd.NextDouble() < 0.5;
            float tilt = ((float)rnd.NextDouble() - 0.5f) * 0.3f;
            for (int y = 0; y < h; y++)
                for (int x = 0; x < w; x++)
                {
                    float u = x / (float)w, v = y / (float)h;
                    Color c = Color.Lerp(bottom, top, Mathf.Pow(v, 0.8f));
                    // light rays from the surface
                    float ray = Mathf.Max(0f, Mathf.Sin((u * 9f + v * 2.5f + seed) * 1.3f)) * Mathf.Pow(v, 2f) * 0.12f;
                    c += new Color(ray, ray, ray);
                    // the shark, in body coordinates (s along the length from the nose, q up)
                    float sx = (u - cx) / scale * (w / (float)h), sy = (v - cy) / scale;
                    float rx = sx * Mathf.Cos(tilt) + sy * Mathf.Sin(tilt), ry = -sx * Mathf.Sin(tilt) + sy * Mathf.Cos(tilt);
                    if (flip) rx = -rx;
                    float s = 0.5f - rx;   // 0 at the nose (right), 1 at the tail
                    if (s >= 0f && s <= 1.15f)
                    {
                        float radius = 0.085f * Mathf.Pow(Mathf.Sin(Mathf.PI * Mathf.Pow(Mathf.Clamp01(s / 0.86f), 0.62f)), 0.9f);
                        bool inBody = s <= 0.86f && Mathf.Abs(ry + 0.01f) < radius * 1.1f;
                        bool dorsal = s > 0.36f && s < 0.6f && ry > 0f && ry < 0.085f + (s - 0.36f) * 0.55f && ry < (0.6f - s) * 1.3f + 0.07f;
                        bool tail = s > 0.84f && s < 1.12f && Mathf.Abs(ry) < (s - 0.84f) * 0.9f && (ry > 0f || ry > -(s - 0.84f) * 0.55f);
                        bool fin = s > 0.3f && s < 0.48f && ry < -0.04f && ry > -0.04f - (s - 0.3f) * 0.6f && ry > -0.13f;
                        if (inBody || dorsal || tail || fin)
                        {
                            float shade = inBody ? Mathf.Clamp01(0.5f + ry / Mathf.Max(radius, 0.01f) * 0.5f) : 0.9f;
                            Color body = Color.Lerp(new Color(0.85f, 0.86f, 0.86f), new Color(0.32f, 0.38f, 0.45f), shade);
                            c = Color.Lerp(c, body, 0.92f);
                            if (inBody && s > 0.07f && s < 0.09f && ry > 0.0f && ry < 0.02f) c = new Color(0.05f, 0.05f, 0.06f);   // eye
                        }
                    }
                    // a soft vignette, like a printed photograph
                    float vg = 1f - 0.35f * Mathf.Pow(Mathf.Max(Mathf.Abs(u - 0.5f), Mathf.Abs(v - 0.5f)) * 2f, 3f);
                    px[y * w + x] = c * vg;
                }
            tex.SetPixels(px);
            tex.Apply();
            return tex;
        }

        // ------------------------------------------------------------------ systems

        static void BuildSystems(WaterController water, WaterSurfaceTrigger trigger, UnderwaterEffectController underwater)
        {
            var managers = B.Group("Managers");
            var site = managers.gameObject.AddComponent<AquaphobiaSite>();
            site.slug = "squalophobia-sharks";
            site.displayName = "Squalophobia: sharks, from the aquarium to the open sea";
            site.venueTitle = "Sharks";
            site.waterName = "the sea";
            site.environmentId = "squalophobia";
            site.outdoor = true;
            site.stageSet = StageSet.Sharks;
            site.legsHang = false;
            site.hasSharks = true;
            site.waterLevelFromRim = 0f;
            site.spots = new[]
            {
                new AquaphobiaSite.Spot { spot = StageSpot.Pictures, position = new Vector3(0f, 0f, -197.5f), yaw = 90f },
                new AquaphobiaSite.Spot { spot = StageSpot.TankFar, position = new Vector3(0f, 0f, -182f), yaw = 0f },
                new AquaphobiaSite.Spot { spot = StageSpot.TankNear, position = new Vector3(2f, 0f, -177f), yaw = 0f },
                new AquaphobiaSite.Spot { spot = StageSpot.Tunnel, position = new Vector3(TunnelX, 0f, -167f), yaw = 0f },
                new AquaphobiaSite.Spot { spot = StageSpot.PoolEdge, position = new Vector3(-2f, 0f, -1.7f), yaw = 0f },
                new AquaphobiaSite.Spot { spot = StageSpot.StepsTop, position = new Vector3(2.5f, 0f, -0.9f), yaw = 0f },
            };
            site.floatRestPosition = new Vector3(3.6f, 0f, -1.2f);
            site.gazePoints = new[] { new Vector3(-1f, 0f, 3f), new Vector3(2f, 0f, 12f), new Vector3(-1.5f, 0f, 32f) };
            site.activityMin = new Vector2(-35f, 4f);
            site.activityMax = new Vector2(35f, 30f);
            site.catalogKeys = new[] { "waveHeight" };
            site.internalKeys = new[] { "waterMovement" };
            site.excludedKeys = new[] { "waterLevel", "hallEcho", "poolActivity", "distanceFromPool", "waterDepth", "deepWaterFloat", "submergedView" };

            var env = managers.gameObject.AddComponent<EnvironmentManager>();
            env.underwater = underwater;
            env.configuration = Config();

            var start = new Vector3(0f, 0.05f, -197.5f);
            var playerGo = (GameObject)PrefabUtility.InstantiatePrefab(AssetDatabase.LoadAssetAtPath<GameObject>(B.PlayerPrefabPath));
            playerGo.transform.SetParent(B.root, false);
            playerGo.transform.position = start;
            var player = playerGo.GetComponent<PlayerController>();
            trigger.player = player.transform;

            var anchor = new GameObject("Start_Corridor").transform;
            anchor.SetParent(B.Group("StartAnchors"), false);
            anchor.position = start;
            anchor.rotation = Quaternion.Euler(0f, 90f, 0f);
            env.startAnchors = Enumerable.Repeat(anchor, System.Enum.GetValues(typeof(StartLocation)).Length).ToArray();
            env.zones = new[]
            {
                new EnvironmentManager.AreaZone { name = "Aquarium corridor", center = new Vector3(0f, 1.6f, (CorridorZ0 + CorridorZ1) * 0.5f), size = new Vector3(4f, 3.2f, CorridorZ1 - CorridorZ0) },
                new EnvironmentManager.AreaZone { name = "Shark tunnel", center = new Vector3(TunnelX, 1.2f, (GlassZ + TunnelEndZ) * 0.5f), size = new Vector3(4f, 2.6f, TunnelEndZ - GlassZ) },
                new EnvironmentManager.AreaZone { name = "Aquarium hall", center = new Vector3(0f, 2.5f, (CorridorZ1 + HallZ1) * 0.5f), size = new Vector3(20f, 5f, HallZ1 - CorridorZ1) },
                new EnvironmentManager.AreaZone { name = "Boardwalk", center = new Vector3(0f, 1.2f, -7.25f), size = new Vector3(40f, 2f, 2.7f) },
                new EnvironmentManager.AreaZone { name = "Beach", center = new Vector3(0f, 1f, -2.95f), size = new Vector3(140f, 3f, 6.1f) },
            };
            env.water = water;
            env.waterTrigger = trigger;
            env.player = player;
            var sound = new GameObject("WaterSoundPosition").transform;
            sound.SetParent(B.root, false);
            sound.position = new Vector3(0f, 0f, 1f);
            env.waterAudioPosition = sound;
            env.dimmableLights = Object.FindObjectsByType<Light>(FindObjectsSortMode.None).Where(l => l.type == LightType.Point).ToArray();

            var feedback = managers.gameObject.AddComponent<FeedbackManager>();
            managers.gameObject.AddComponent<AquaphobiaAudioDirector>();
            var ui = B.Group("UI").gameObject.AddComponent<UIManager>();
            ui.player = player;
            ui.environment = env;
            ui.feedback = feedback;
            ui.water = water;
        }

        static ExposureConfiguration Config()
        {
            var c = AssetDatabase.LoadAssetAtPath<ExposureConfiguration>(ConfigPath);
            if (c == null)
            {
                c = ScriptableObject.CreateInstance<ExposureConfiguration>();
                AssetDatabase.CreateAsset(c, ConfigPath);
            }
            c.scenarioName = "Sharks: aquarium and sea";
            c.scenarioDescription = "From pictures of sharks to sharks behind aquarium glass, a glass tunnel through the tank, and a shark's fin far out at sea while wading in the shallows. Never any contact.";
            c.scenarioDurationMinutes = 15f;
            c.startLocation = StartLocation.Reception;
            c.waterLevelFromRim = 0f;
            c.allowWaterEntry = false;
            c.minDistanceFromWater = 0f;
            c.maxWadingDepth = 0.6f;
            c.allowSwimming = false;
            c.waterClarity = 0.8f;
            c.surfaceReflectivity = 0.5f;
            c.rippleStrength = 0.25f;
            c.underwaterVisibilityDistance = 18f;
            c.lightBrightness = 0.85f;
            c.immersionMode = CameraImmersionMode.SurfaceOnly;
            EditorUtility.SetDirty(c);
            return c;
        }
    }
}
