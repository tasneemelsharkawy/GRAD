using System.Collections.Generic;
using System.Linq;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;

namespace Aquaphobia.EditorTools
{
    /// <summary>
    /// Generates the beach scene for aquaphobia (catalog slug "aquaphobia-sea"): a sandy bay between two rocky
    /// headlands, a boardwalk at the top of the beach, the open sea with a gentle swell, waves running up the sand,
    /// a lifeguard tower, umbrellas and a buoy line at standing depth. The shared aquaphobia systems (player,
    /// environment manager, UI, underwater look, MindScene adapter) are wired up exactly as in the pool scene; an
    /// AquaphobiaSite tells them where the stage spots, the float and the gaze targets are.
    ///
    /// Everything it creates lives in Assets/Aquaphobia/Beach and Assets/Aquaphobia/Scenes/Beach.unity; running it
    /// again replaces those, and nothing of the pool scene is touched. The beach's shape is BeachShape (runtime).
    /// </summary>
    public static class BeachSceneBuilder
    {
        public const string ScenePath = "Assets/Aquaphobia/Scenes/Beach.unity";
        internal static string Folder = "Assets/Aquaphobia/Beach";
        const string PlayerPrefab = "Assets/AquaphobiaGenerated/Prefabs/Player.prefab";
        const string ConfigPath = "Assets/Aquaphobia/Configurations/Config_Beach.asset";
        const int IgnoreRaycast = 2;

        internal static Transform root;
        internal const string PlayerPrefabPath = PlayerPrefab;
        internal static Material deckWood, sandDry, sandWet, rock, wood, woodDark, white, red, yellow, navy, metal, sea, swash, buoyOrange;

        [MenuItem("MindScene/Build Beach Scene (aquaphobia-sea)")]
        public static void BuildFromMenu()
        {
            if (EditorApplication.isPlaying)
            {
                EditorUtility.DisplayDialog("Beach scene", "Stop Play Mode first, then build the scene again.", "OK");
                return;
            }
            if (!EditorUtility.DisplayDialog("Beach scene", "This creates (or replaces) " + ScenePath +
                    " and the assets in " + Folder + ". The pool scene is not changed.", "Build", "Cancel")) return;
            if (!EditorSceneManager.SaveCurrentModifiedScenesIfUserWantsTo()) return;
            Build();
        }

        public static void Build()
        {
            Folder = "Assets/Aquaphobia/Beach";
            BuilderAssets.EnsureFolder(Folder);
            BuilderAssets.EnsureFolder("Assets/Aquaphobia/Scenes");
            var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
            root = new GameObject("Beach").transform;

            CreateMaterials();
            var sun = BuildSkyAndSun();
            BuildSand();
            var water = BuildSea(out var trigger);
            BuildSwash();
            BuildBoardwalk();
            BuildProps();
            var underwater = BuildVolumes();
            BuildSystems(water, trigger, underwater);

            RenderSettings.sun = sun;
            EditorSceneManager.SaveScene(scene, ScenePath);

            // keep the pool scene first; add the beach once
            var list = EditorBuildSettings.scenes.ToList();
            if (!list.Any(s => s.path == ScenePath)) list.Add(new EditorBuildSettingsScene(ScenePath, true));
            EditorBuildSettings.scenes = list.ToArray();
            AssetDatabase.SaveAssets();
            Debug.Log("MindScene: beach scene built at " + ScenePath);
        }

        // ------------------------------------------------------------------ materials and textures

        internal static void CreateMaterials()
        {
            var sandTex = SaveTex(NoiseTexture("SandAlbedo", 512, new Color(0.86f, 0.78f, 0.62f), new Color(0.74f, 0.66f, 0.50f), 0.9f, 3), "SandAlbedo");
            var sandNormal = SaveTex(SandRippleNormal("SandRipples", 256), "SandRipples");
            var rockTex = SaveTex(NoiseTexture("RockAlbedo", 512, new Color(0.47f, 0.44f, 0.40f), new Color(0.30f, 0.29f, 0.28f), 0.35f, 5), "RockAlbedo");
            var foamTex = SaveTex(NoiseTexture("FoamNoise", 256, Color.white, Color.black, 0.12f, 4), "FoamNoise");
            var plankTex = SaveTex(PlankTexture("Planks", 256), "Planks");

            sandDry = Lit("SandDry", Color.white, 0.12f, sandTex, sandNormal, 0.35f, new Vector2(0.5f, 0.5f));
            sandWet = Lit("SandWet", new Color(0.78f, 0.72f, 0.63f), 0.55f, sandTex, sandNormal, 0.25f, new Vector2(0.5f, 0.5f));
            rock = Lit("Rock", Color.white, 0.18f, rockTex, null, 0f, new Vector2(0.08f, 0.08f));
            wood = Lit("BoardwalkWood", new Color(0.80f, 0.70f, 0.58f), 0.22f, plankTex, null, 0f, new Vector2(1f, 1f));
            deckWood = Lit("DeckPlanks", new Color(0.80f, 0.70f, 0.58f), 0.22f, plankTex, null, 0f, new Vector2(20f, 4.2f));
            woodDark = Lit("WoodDark", new Color(0.50f, 0.42f, 0.34f), 0.2f);
            white = Lit("PaintWhite", new Color(0.92f, 0.92f, 0.90f), 0.45f);
            red = Lit("PaintRed", new Color(0.78f, 0.13f, 0.10f), 0.5f);
            yellow = Lit("FabricYellow", new Color(0.95f, 0.76f, 0.20f), 0.2f);
            navy = Lit("FabricNavy", new Color(0.12f, 0.20f, 0.38f), 0.2f);
            metal = Lit("Metal", new Color(0.7f, 0.72f, 0.74f), 0.7f, null, null, 0f, Vector2.one, 0.8f);
            buoyOrange = Lit("BuoyOrange", new Color(1f, 0.45f, 0.08f), 0.55f);

            // photo-scanned CC0 materials (Poly Haven) where they are present; the generated ones above otherwise
            sandDry = PolyHavenAssets.Pbr("aerial_beach_01", "SandDryScan", new Color(1f, 0.92f, 0.78f), new Vector2(0.2f, 0.2f)) ?? sandDry;
            sandWet = PolyHavenAssets.Pbr("aerial_beach_01", "SandWetScan", new Color(0.78f, 0.72f, 0.62f), new Vector2(0.2f, 0.2f), false, 0.45f) ?? sandWet;
            rock = PolyHavenAssets.Pbr("rock_face_03", "RockScan", Color.white, new Vector2(0.12f, 0.12f)) ?? rock;
            wood = PolyHavenAssets.Pbr("weathered_planks", "BoardwalkScan", new Color(1.45f, 1.46f, 1.44f), new Vector2(1f, 1f)) ?? wood;
            deckWood = PolyHavenAssets.Pbr("weathered_planks", "DeckPlanksScan", new Color(1.45f, 1.46f, 1.44f), new Vector2(12f, 2.5f)) ?? deckWood;

            var waterShader = Shader.Find("Aquaphobia/AquaWater");
            sea = new Material(waterShader) { name = "Sea" };
            sea.SetColor("_ShallowColor", new Color(0.14f, 0.52f, 0.52f));
            sea.SetColor("_DeepColor", new Color(0.012f, 0.10f, 0.19f));
            sea.SetColor("_UnderColor", new Color(0.05f, 0.24f, 0.30f));
            sea.SetFloat("_RefractionStrength", 0.04f);
            sea.SetFloat("_NormalTiling", 1.4f);
            sea.SetFloat("_WaveSpeed", 0.6f);
            sea.SetFloat("_CausticScale", 2.8f);
            sea.SetFloat("_AlbedoStrength", 0f);
            sea = SaveAsset(sea, "Sea.mat");

            swash = new Material(Shader.Find("Aquaphobia/Swash")) { name = "Swash" };
            swash.SetTexture("_FoamTex", foamTex);
            swash = SaveAsset(swash, "Swash.mat");
        }

        internal static Material Lit(string name, Color color, float smooth, Texture2D tex = null, Texture2D normal = null,
                            float normalScale = 0f, Vector2 tiling = default, float metallic = 0f)
        {
            var mat = new Material(Shader.Find("Universal Render Pipeline/Lit")) { name = name };
            mat.SetColor("_BaseColor", color);
            mat.SetFloat("_Smoothness", smooth);
            mat.SetFloat("_Metallic", metallic);
            if (tiling == default) tiling = Vector2.one;
            if (tex != null) { mat.SetTexture("_BaseMap", tex); mat.SetTextureScale("_BaseMap", tiling); }
            if (normal != null)
            {
                mat.SetTexture("_BumpMap", normal);
                mat.SetFloat("_BumpScale", normalScale);
                mat.EnableKeyword("_NORMALMAP");
            }
            return SaveAsset(mat, name + ".mat");
        }

        internal static T SaveAsset<T>(T obj, string file) where T : Object
        {
            string path = Folder + "/" + file;
            AssetDatabase.DeleteAsset(path);
            AssetDatabase.CreateAsset(obj, path);
            return obj;
        }

        internal static Texture2D SaveTex(Texture2D tex, string name)
        {
            string path = Folder + "/" + name + ".png";
            System.IO.File.WriteAllBytes(path, tex.EncodeToPNG());
            Object.DestroyImmediate(tex);
            AssetDatabase.ImportAsset(path);
            var imp = (TextureImporter)AssetImporter.GetAtPath(path);
            bool isNormal = name.Contains("Ripples");
            imp.textureType = isNormal ? TextureImporterType.NormalMap : TextureImporterType.Default;
            imp.wrapMode = TextureWrapMode.Repeat;
            imp.anisoLevel = 4;
            imp.mipmapEnabled = true;
            imp.SaveAndReimport();
            return AssetDatabase.LoadAssetAtPath<Texture2D>(path);
        }

        /// <summary>Tileable value noise of a few octaves between two colours; 'grain' adds per-pixel speckle.</summary>
        internal static Texture2D NoiseTexture(string name, int size, Color a, Color b, float grain, int octaves)
        {
            var tex = new Texture2D(size, size, TextureFormat.RGBA32, false) { name = name };
            var rnd = new System.Random(name.GetHashCode());
            var px = new Color[size * size];
            for (int y = 0; y < size; y++)
                for (int x = 0; x < size; x++)
                {
                    float v = 0f, amp = 0.5f, total = 0f;
                    for (int o = 0; o < octaves; o++)
                    {
                        int cells = 4 << o;
                        v += TileNoise(x / (float)size * cells, y / (float)size * cells, cells, o * 17 + name.Length) * amp;
                        total += amp;
                        amp *= 0.5f;
                    }
                    v /= total;
                    v += ((float)rnd.NextDouble() - 0.5f) * grain;
                    px[y * size + x] = Color.Lerp(b, a, Mathf.Clamp01(v));
                }
            tex.SetPixels(px);
            tex.Apply();
            return tex;
        }

        internal static float TileNoise(float x, float y, int period, int seed)
        {
            int x0 = Mathf.FloorToInt(x), y0 = Mathf.FloorToInt(y);
            float fx = x - x0, fy = y - y0;
            fx = fx * fx * (3f - 2f * fx);
            fy = fy * fy * (3f - 2f * fy);
            float h(int i, int j)
            {
                i = ((i % period) + period) % period;
                j = ((j % period) + period) % period;
                unchecked
                {
                    int n = i * 374761393 + j * 668265263 + seed * 982451653;
                    n = (n ^ (n >> 13)) * 1274126177;
                    return ((n ^ (n >> 16)) & 0xffff) / 65535f;
                }
            }
            return Mathf.Lerp(Mathf.Lerp(h(x0, y0), h(x0 + 1, y0), fx), Mathf.Lerp(h(x0, y0 + 1), h(x0 + 1, y0 + 1), fx), fy);
        }

        /// <summary>Wind ripples in the sand: wavy parallel ridges, as a tileable normal map.</summary>
        internal static Texture2D SandRippleNormal(string name, int size)
        {
            var heights = new float[size * size];
            for (int y = 0; y < size; y++)
                for (int x = 0; x < size; x++)
                {
                    float u = x / (float)size, v = y / (float)size;
                    float warp = TileNoise(u * 4f, v * 4f, 4, 3) * 1.4f;
                    float ridge = Mathf.Sin((v * 9f + warp) * Mathf.PI * 2f);
                    heights[y * size + x] = ridge * 0.6f + TileNoise(u * 32f, v * 32f, 32, 9) * 0.4f;
                }
            var tex = new Texture2D(size, size, TextureFormat.RGBA32, false, true) { name = name };
            var px = new Color[size * size];
            for (int y = 0; y < size; y++)
                for (int x = 0; x < size; x++)
                {
                    float hl = heights[y * size + (x + size - 1) % size], hr = heights[y * size + (x + 1) % size];
                    float hd = heights[((y + size - 1) % size) * size + x], hu = heights[((y + 1) % size) * size + x];
                    var n = new Vector3((hl - hr) * 2f, (hd - hu) * 2f, 1f).normalized;
                    px[y * size + x] = new Color(n.x * 0.5f + 0.5f, n.y * 0.5f + 0.5f, n.z * 0.5f + 0.5f, 1f);
                }
            tex.SetPixels(px);
            tex.Apply();
            return tex;
        }

        internal static Texture2D PlankTexture(string name, int size)
        {
            var tex = new Texture2D(size, size, TextureFormat.RGBA32, false) { name = name };
            var px = new Color[size * size];
            const int planks = 4;
            for (int y = 0; y < size; y++)
                for (int x = 0; x < size; x++)
                {
                    int plank = y * planks / size;
                    float inPlank = (y * planks % size) / (float)size;
                    float gap = inPlank < 0.06f ? 0.35f : 1f;
                    float grain = 0.93f + 0.07f * Mathf.Sin(x * 0.55f + plank * 7f + TileNoise(x / 32f, y / 64f, size / 32, plank) * 2f)
                                  + (TileNoise(x / 4f, y / 4f, size / 4, plank + 3) - 0.5f) * 0.06f;
                    float tone = 0.9f + 0.1f * TileNoise(plank * 3.1f, 0.5f, 64, 5);
                    float v = gap * grain * tone;
                    px[y * size + x] = new Color(v, v, v, 1f);
                }
            tex.SetPixels(px);
            tex.Apply();
            return tex;
        }

        // ------------------------------------------------------------------ sky and sun

        internal static Light BuildSkyAndSun()
        {
            var sky = new Material(Shader.Find("Skybox/Procedural")) { name = "BeachSky" };
            sky.SetFloat("_SunSize", 0.035f);
            sky.SetFloat("_SunSizeConvergence", 6f);
            sky.SetFloat("_AtmosphereThickness", 0.85f);
            sky.SetColor("_SkyTint", new Color(0.46f, 0.56f, 0.70f));
            sky.SetColor("_GroundColor", new Color(0.36f, 0.42f, 0.48f));
            sky.SetFloat("_Exposure", 1.25f);
            sky = SaveAsset(sky, "BeachSky.mat");
            RenderSettings.skybox = sky;
            RenderSettings.ambientMode = AmbientMode.Trilight;
            RenderSettings.ambientSkyColor = new Color(0.60f, 0.70f, 0.84f);
            RenderSettings.ambientEquatorColor = new Color(0.62f, 0.64f, 0.64f);
            RenderSettings.ambientGroundColor = new Color(0.46f, 0.41f, 0.33f);
            RenderSettings.ambientLight = new Color(0.62f, 0.66f, 0.70f);
            RenderSettings.fog = true;
            RenderSettings.fogMode = FogMode.Exponential;
            RenderSettings.fogColor = new Color(0.74f, 0.82f, 0.90f);
            RenderSettings.fogDensity = 0.0022f;
            RenderSettings.defaultReflectionMode = DefaultReflectionMode.Skybox;

            var go = new GameObject("Sun");
            go.transform.SetParent(root, false);
            // late morning sun, behind the patient's left shoulder, so the sea is lit and not a glare
            go.transform.rotation = Quaternion.Euler(42f, 35f, 0f);
            var sun = go.AddComponent<Light>();
            sun.type = LightType.Directional;
            sun.color = new Color(1f, 0.95f, 0.86f);
            sun.intensity = 1.35f;
            sun.shadows = LightShadows.Soft;
            sun.shadowStrength = 0.85f;

            // the photographed sky (HDRI) where present: skybox and reflections; ambient colours taken from it
            var hdri = PolyHavenAssets.Sky(go.transform, out Color skyAvg, out Color horizonAvg);
            if (hdri != null)
            {
                RenderSettings.skybox = hdri;
                float k = 0.62f / Mathf.Max(0.05f, skyAvg.maxColorComponent);   // keep the ambient brightness the scenes were tuned for
                RenderSettings.ambientSkyColor = skyAvg * k;
                RenderSettings.ambientEquatorColor = Color.Lerp(horizonAvg * (0.64f / Mathf.Max(0.05f, horizonAvg.maxColorComponent)), new Color(0.62f, 0.64f, 0.64f), 0.4f);
                RenderSettings.fogColor = Color.Lerp(horizonAvg * (0.86f / Mathf.Max(0.05f, horizonAvg.maxColorComponent)), new Color(0.74f, 0.82f, 0.90f), 0.3f);
            }
            return sun;
        }

        // ------------------------------------------------------------------ sand, seabed and headlands

        /// <summary>One material for dry and wet sand, with the textures of the dry one.</summary>
        static Material BeachSand()
        {
            var m = new Material(Shader.Find("Aquaphobia/BeachSand")) { name = "BeachSand" };
            foreach (var map in new[] { "_BaseMap", "_BumpMap", "_OcclusionMap" }) m.SetTexture(map, sandDry.GetTexture(map));
            m.SetTextureScale("_BaseMap", sandDry.GetTextureScale("_BaseMap"));
            m.SetFloat("_BumpScale", sandDry.GetFloat("_BumpScale"));
            m.SetColor("_BaseColor", sandDry.GetColor("_BaseColor"));
            m.SetColor("_WetColor", sandWet.GetColor("_BaseColor"));
            return SaveAsset(m, "BeachSand.mat");
        }

        internal static void BuildSand()
        {
            // rows: fine across the beach and the wading area, coarser out to sea; columns: fine in the middle
            var zs = new List<float>();
            for (float z = -45f; z < 40f; z += 0.5f) zs.Add(z);
            for (int i = 0; i <= 40; i++) { float t = i / 40f; zs.Add(Mathf.Lerp(40f, 520f, t * t)); }
            var xs = new List<float>();
            const int half = 70;
            for (int i = -half; i <= half; i++) { float u = i / (float)half; xs.Add(Mathf.Sign(u) * u * u * 230f + u * 20f); }

            int nx = xs.Count, nz = zs.Count;
            var verts = new Vector3[nx * nz];
            var uvs = new Vector2[nx * nz];
            for (int j = 0; j < nz; j++)
                for (int i = 0; i < nx; i++)
                {
                    float x = xs[i], z = zs[j];
                    verts[j * nx + i] = new Vector3(x, BeachShape.HeightAt(x, z), z);
                    uvs[j * nx + i] = new Vector2(x, z);
                }
            // wetness in the vertex colour: the sand darkens smoothly over the last metres above the waterline,
            // along a slightly uneven edge (it used to change material from one grid square to the next)
            var wetness = new Color[verts.Length];
            for (int k = 0; k < verts.Length; k++)
            {
                float above = verts[k].z - BeachShape.ShoreOffset(verts[k].x) + (Mathf.PerlinNoise(verts[k].x * 0.35f + 50f, verts[k].z * 0.35f + 50f) - 0.5f) * 1.1f;
                wetness[k] = new Color(1f, 1f, 1f, Mathf.InverseLerp(-3.4f, -1.6f, above));
            }
            var ground = new List<int>();
            var stone = new List<int>();
            for (int j = 0; j < nz - 1; j++)
                for (int i = 0; i < nx - 1; i++)
                {
                    int a = j * nx + i, b = a + nx;
                    float cx = (xs[i] + xs[i + 1]) * 0.5f, cz = (zs[j] + zs[j + 1]) * 0.5f;
                    var target = BeachShape.IsRock(cx, cz) ? stone : ground;
                    target.AddRange(new[] { a, b, b + 1, a, b + 1, a + 1 });
                }
            var mesh = new Mesh { name = "BeachGround", indexFormat = IndexFormat.UInt32 };
            mesh.vertices = verts;
            mesh.uv = uvs;
            mesh.colors = wetness;
            mesh.subMeshCount = 2;
            mesh.SetTriangles(ground, 0);
            mesh.SetTriangles(stone, 1);
            mesh.RecalculateNormals();
            mesh.RecalculateTangents();
            mesh.RecalculateBounds();
            mesh = SaveAsset(mesh, "BeachGround.asset");

            var go = new GameObject("Sand");
            go.transform.SetParent(root, false);
            go.isStatic = true;
            go.AddComponent<MeshFilter>().sharedMesh = mesh;
            var mr = go.AddComponent<MeshRenderer>();
            mr.sharedMaterials = new[] { BeachSand(), rock };
            go.AddComponent<MeshCollider>().sharedMesh = mesh;

            // boulders at the foot of the headlands and a small reef of rocks off to the left
            var rnd = new System.Random(7);
            for (int i = 0; i < 46; i++)
            {
                float side = i % 2 == 0 ? -1f : 1f;
                float x = side * (BeachShape.HeadlandX - 6f + (float)rnd.NextDouble() * 14f);
                float z = -6f + (float)rnd.NextDouble() * 70f;
                float s = 0.8f + (float)rnd.NextDouble() * 3.2f;
                Boulder(x, z, s, rnd);
            }
            BuildReefs();
            for (int i = 0; i < 9; i++)
                Boulder(-34f + (float)rnd.NextDouble() * 6f, 30f + (float)rnd.NextDouble() * 8f, 0.9f + (float)rnd.NextDouble() * 1.6f, rnd);
        }

        /// <summary>Small coral reefs and sea grass past the drop-off, in the part of the bay a swimmer sees.</summary>
        static void BuildReefs()
        {
            var g = Group("Reefs");
            var rnd = new System.Random(23);
            foreach (var r in new[] { new Vector3(-8f, 29f, 2.3f), new Vector3(7f, 33f, 2.6f), new Vector3(19f, 28.5f, 2.2f), new Vector3(-21f, 35f, 2.6f), new Vector3(-31f, 34f, 2.4f), new Vector3(1f, 42f, 2.6f) })
                Scenery.Reef(g, new Vector2(r.x, r.y), r.z, 9, BeachShape.HeightAt, rnd);
            for (int i = 0; i < 34; i++)
            {
                float x = -30f + (float)rnd.NextDouble() * 60f, z = 24f + BeachShape.ShoreOffset(x) + (float)rnd.NextDouble() * 20f;
                Scenery.SeaGrass(g, new Vector3(x, BeachShape.HeightAt(x, z), z), 0.7f + (float)rnd.NextDouble() * 0.6f, (float)rnd.NextDouble() * 360f, i);
            }
        }

        internal static void Boulder(float x, float z, float size, System.Random rnd)
        {
            // a scanned rock model where present (two shapes, alternating)
            string model = rnd.NextDouble() < 0.5 ? "namaqualand_boulder_02" : "rock_09";
            var scanned = PolyHavenAssets.Rock(model, root, new Vector3(x, BeachShape.HeightAt(x, z), z),
                new Vector3(0f, (float)rnd.NextDouble() * 360f, 0f), size * 1.3f, true);
            if (scanned != null) { scanned.name = "Boulder"; return; }

            var go = GameObject.CreatePrimitive(PrimitiveType.Sphere);
            go.name = "Boulder";
            go.transform.SetParent(root, false);
            float y = BeachShape.HeightAt(x, z);
            go.transform.position = new Vector3(x, y + size * 0.15f, z);
            go.transform.rotation = Quaternion.Euler((float)rnd.NextDouble() * 360f, (float)rnd.NextDouble() * 360f, (float)rnd.NextDouble() * 360f);
            go.transform.localScale = new Vector3(size * (1f + (float)rnd.NextDouble() * 0.6f), size * (0.55f + (float)rnd.NextDouble() * 0.3f), size);
            go.GetComponent<MeshRenderer>().sharedMaterial = rock;
            go.isStatic = true;
        }

        // ------------------------------------------------------------------ the sea

        internal static WaterController BuildSea(out WaterSurfaceTrigger trigger)
        {
            var go = new GameObject("Sea");
            go.transform.SetParent(root, false);
            go.layer = IgnoreRaycast;
            go.AddComponent<MeshFilter>();
            var mr = go.AddComponent<MeshRenderer>();
            mr.sharedMaterial = sea;
            mr.shadowCastingMode = ShadowCastingMode.Off;
            mr.receiveShadows = false;

            // reflection probe near the beach (the sea object itself sits far out at the middle of the water)
            var probeGo = new GameObject("SeaReflectionProbe");
            probeGo.transform.SetParent(root, false);
            probeGo.transform.position = new Vector3(0f, 1.6f, 8f);
            var probe = probeGo.AddComponent<ReflectionProbe>();
            probe.mode = ReflectionProbeMode.Realtime;
            probe.refreshMode = ReflectionProbeRefreshMode.ViaScripting;
            probe.timeSlicingMode = ReflectionProbeTimeSlicingMode.AllFacesAtOnce;
            probe.resolution = 256;
            probe.hdr = true;
            probe.size = new Vector3(3000f, 800f, 3000f);
            probe.boxProjection = false;

            var water = go.AddComponent<WaterController>();
            water.poolMinXZ = new Vector2(-420f, 0f);
            water.poolMaxXZ = new Vector2(420f, 1300f);
            water.rimY = 0f;
            water.floorProfile = (Vector2[])BeachShape.SeaFloor.Clone();
            water.surfaceRenderer = mr;
            water.reflectionProbe = probe;
            water.shallowColor = new Color(0.14f, 0.52f, 0.52f);
            water.deepColor = new Color(0.012f, 0.10f, 0.19f);
            water.undersideColor = new Color(0.05f, 0.24f, 0.30f);
            water.surfaceGridCells = 180;
            water.swellAtFullMovement = 0.7f;
            water.swellLength = 16f;
            water.shoreFoam = 0.85f;
            water.breakerAtFullMovement = 0.6f;   // waves breaking on the beach
            water.curvedShore = true;             // the waterline follows BeachShape.ShoreOffset

            var tgo = new GameObject("SeaVolume");
            tgo.transform.SetParent(root, false);
            tgo.AddComponent<BoxCollider>().isTrigger = true;
            trigger = tgo.AddComponent<WaterSurfaceTrigger>();
            trigger.feetOffset = 0f;
            trigger.entryGateColliders = new Collider[0];
            trigger.stepsAnchor = null;
            return water;
        }

        internal static void BuildSwash()
        {
            var go = new GameObject("WaveRunUp");
            go.transform.SetParent(root, false);
            go.layer = IgnoreRaycast;
            go.AddComponent<MeshFilter>();
            go.AddComponent<MeshRenderer>().sharedMaterial = swash;
            go.AddComponent<BeachSwash>();
        }

        // ------------------------------------------------------------------ boardwalk and beach furniture

        internal static void BuildBoardwalk()
        {
            var g = Group("Boardwalk");
            float front = BeachShape.BoardwalkFrontZ, back = BeachShape.BoardwalkBackZ, top = BeachShape.BoardwalkTopY;
            // deck along the top of the beach, its front edge level with the sand (no step down)
            Box(g, "Deck", new Vector3(0f, top - 0.06f, (front + back) * 0.5f), new Vector3(40f, 0.12f, Mathf.Abs(front - back)), deckWood);
            for (float x = -19.5f; x <= 19.5f; x += 2.5f)
                foreach (float z in new[] { front + 0.1f, back - 0.1f })
                    Box(g, "Post", new Vector3(x, top - 0.45f, z), new Vector3(0.12f, 0.8f, 0.12f), woodDark, false);
            // a low rail at the back only (the front is open to the beach)
            for (float x = -19.5f; x <= 19.5f; x += 2.5f)
                Box(g, "RailPost", new Vector3(x, top + 0.45f, back + 0.05f), new Vector3(0.09f, 0.9f, 0.09f), woodDark);
            Box(g, "Rail", new Vector3(0f, top + 0.9f, back + 0.05f), new Vector3(39.2f, 0.07f, 0.12f), woodDark);
            // benches facing the sea
            foreach (float x in new[] { -9f, 9f })
            {
                if (PolyHavenAssets.Prop("painted_wooden_bench", g, new Vector3(x, top, back + 0.6f), 0f) != null) continue;
                Box(g, "BenchSeat", new Vector3(x, top + 0.45f, back + 0.6f), new Vector3(1.8f, 0.06f, 0.45f), wood);
                Box(g, "BenchBack", new Vector3(x, top + 0.75f, back + 0.4f), new Vector3(1.8f, 0.4f, 0.05f), wood);
                Box(g, "BenchLegL", new Vector3(x - 0.8f, top + 0.22f, back + 0.6f), new Vector3(0.06f, 0.45f, 0.4f), woodDark);
                Box(g, "BenchLegR", new Vector3(x + 0.8f, top + 0.22f, back + 0.6f), new Vector3(0.06f, 0.45f, 0.4f), woodDark);
            }
            // a path through the dunes behind
            float pathEndZ = back - 8f, pathEndY = BeachShape.HeightAt(0f, pathEndZ) + 0.05f;
            float rise = pathEndY - top, run = Mathf.Abs(pathEndZ - back);
            Box(g, "DunePath", new Vector3(0f, (top + pathEndY) * 0.5f - 0.05f, (back + pathEndZ) * 0.5f),
                new Vector3(2.2f, 0.1f, Mathf.Sqrt(rise * rise + run * run)), wood, true, 0f, Mathf.Atan2(rise, run) * Mathf.Rad2Deg);
        }

        internal static void BuildProps()
        {
            var g = Group("BeachProps");
            var rnd = new System.Random(19);

            // lifeguard tower on the sand, to the right
            var tower = Group("LifeguardTower", g);
            Vector3 tp = new Vector3(11f, BeachShape.HeightAt(11f, -3f), -3f);
            foreach (var o in new[] { new Vector2(-0.8f, -0.8f), new Vector2(0.8f, -0.8f), new Vector2(-0.8f, 0.8f), new Vector2(0.8f, 0.8f) })
                Box(tower, "Leg", tp + new Vector3(o.x, 1.1f, o.y), new Vector3(0.12f, 2.2f, 0.12f), white);
            Box(tower, "Platform", tp + new Vector3(0f, 2.25f, 0f), new Vector3(2f, 0.12f, 2f), white);
            Box(tower, "Hut", tp + new Vector3(0f, 2.95f, -0.2f), new Vector3(1.6f, 1.3f, 1.4f), red);
            Box(tower, "Roof", tp + new Vector3(0f, 3.68f, -0.1f), new Vector3(2.1f, 0.12f, 2f), white);
            for (int k = 0; k < 7; k++)   // ladder at the back
                Box(tower, "Rung", tp + new Vector3(0f, 0.3f + k * 0.3f, -1.0f), new Vector3(0.6f, 0.04f, 0.05f), white, false);
            // a real lifebuoy on the front of the hut (or a simple ring)
            if (PolyHavenAssets.Prop("lifebuoy", tower, tp + new Vector3(0f, 2.55f, 0.56f), 0f) == null)
            {
            var ring = GameObject.CreatePrimitive(PrimitiveType.Cylinder);
            ring.name = "LifeRing";
            ring.transform.SetParent(tower, false);
            ring.transform.position = tp + new Vector3(0f, 2.9f, 0.52f);
            ring.transform.rotation = Quaternion.Euler(90f, 0f, 0f);
            ring.transform.localScale = new Vector3(0.6f, 0.04f, 0.6f);
            ring.GetComponent<MeshRenderer>().sharedMaterial = buoyOrange;
            Object.DestroyImmediate(ring.GetComponent<Collider>());
            }
            Flag(g, new Vector3(13.2f, BeachShape.HeightAt(13.2f, -2.2f), -2.2f), yellow);   // calm sea: yellow-red lifeguard flag
            Flag(g, new Vector3(-13.2f, BeachShape.HeightAt(-13.2f, -2.2f), -2.2f), red);

            // umbrellas and towels spread over the dry sand (never on the stage spots in the middle)
            var spots = new[] { new Vector2(-17f, -3.6f), new Vector2(-24f, -4.2f), new Vector2(-30f, -3.2f), new Vector2(18f, -4.4f), new Vector2(25f, -3.4f), new Vector2(33f, -4.0f) };
            for (int i = 0; i < spots.Length; i++)
            {
                var s = spots[i];
                Scenery.Umbrella(g, new Vector3(s.x, BeachShape.HeightAt(s.x, s.y), s.y), i, (float)rnd.NextDouble() * 14f - 7f, (float)rnd.NextDouble() * 360f);
                Scenery.Towel(g, new Vector2(s.x + 0.6f, s.y + 1.1f), (float)rnd.NextDouble() * 30f - 15f, i, BeachShape.HeightAt);
                // a plastic chair under every other umbrella, facing the sea; a bucket by the first
                if (i % 2 == 1)
                {
                    float cx = s.x - 1.0f, cz = s.y + 0.3f;
                    PolyHavenAssets.Prop("plastic_monobloc_chair_01", g, new Vector3(cx, BeachShape.HeightAt(cx, cz), cz),
                        (float)rnd.NextDouble() * 30f - 15f);
                }
                if (i == 0)
                    PolyHavenAssets.Prop("wooden_bucket_01", g, new Vector3(s.x - 0.9f, BeachShape.HeightAt(s.x - 0.9f, s.y + 1.6f), s.y + 1.6f), 40f);
            }

            // shells on the wet sand, a few clumps of ice plant on the dunes (kept few: they are detailed scans)
            foreach (var p in new[] { new Vector2(-9f, -1.8f), new Vector2(-5.5f, -2.6f), new Vector2(6f, -2.1f), new Vector2(10.5f, -1.6f), new Vector2(15f, -2.4f) })
                PolyHavenAssets.Prop("lambis_shell", g, new Vector3(p.x, BeachShape.HeightAt(p.x, p.y) - 0.02f, p.y), p.x * 37f % 360f);
            foreach (var p in new[] { new Vector2(-16f, -12.5f), new Vector2(4f, -13.5f), new Vector2(21f, -12f) })
                PolyHavenAssets.Prop("crystalline_iceplant", g, new Vector3(p.x, BeachShape.HeightAt(p.x, p.y) - 0.03f, p.y), p.x * 53f % 360f);
            // navigation buoys far out, beyond the swimming area
            foreach (var p in new[] { new Vector2(-48f, 70f), new Vector2(52f, 85f) })
            {
                var nav = PolyHavenAssets.Prop("ocean_buoy", g, new Vector3(p.x, -0.6f, p.y), p.x * 11f % 360f);
                if (nav != null) { nav.isStatic = false; foreach (var t in nav.GetComponentsInChildren<Transform>()) t.gameObject.isStatic = false; var bob = nav.AddComponent<SeaBob>(); bob.halfLength = 0.8f; bob.heightOffset = nav.transform.position.y; }
            }

            // buoy line at standing depth: past it the seabed drops away
            for (float x = -40f; x <= 40f; x += 4f)
            {
                var b = GameObject.CreatePrimitive(PrimitiveType.Sphere);
                b.name = "Buoy";
                b.transform.SetParent(g, false);
                b.transform.localScale = Vector3.one * 0.38f;
                b.transform.position = new Vector3(x, 0.08f, 19.5f + BeachShape.ShoreOffset(x));   // follows the drop-off along the bay
                b.GetComponent<MeshRenderer>().sharedMaterial = Mathf.RoundToInt(x / 4f) % 2 == 0 ? buoyOrange : white;
                Object.DestroyImmediate(b.GetComponent<Collider>());
                b.AddComponent<SeaBob>().halfLength = 0.2f;
            }

            // dune grass along the dunes, palms leaning out over the beach beside and behind the boardwalk
            Scenery.DuneGrass(g, BeachShape.HeightAt, rnd, 620, 62f, -9.4f, -22f, 1.7f);
            var palms = new[]
            {
                new Vector3(-23f, -6.6f, 6.4f), new Vector3(-26.5f, -9.5f, 7.6f), new Vector3(-38f, -6.9f, 7.0f), new Vector3(-47f, -9.2f, 8.0f), new Vector3(-57f, -7.5f, 6.6f),
                new Vector3(22.5f, -7.2f, 7.2f), new Vector3(29f, -9.0f, 6.2f), new Vector3(40f, -6.6f, 7.8f), new Vector3(43f, -9.4f, 6.6f), new Vector3(55f, -7.8f, 7.4f),
                new Vector3(-14f, -13.5f, 7.4f), new Vector3(-6.5f, -17f, 6.4f), new Vector3(8f, -14.5f, 7.8f), new Vector3(16f, -17f, 6.8f),
            };
            for (int i = 0; i < palms.Length; i++)
            {
                var p = palms[i];
                Scenery.Palm(g, new Vector3(p.x, BeachShape.HeightAt(p.x, p.y), p.y), p.z, (float)rnd.NextDouble() * 80f - 40f, i);
                if (i % 2 == 1) continue;
                float bx = p.x + 1.3f, bz = p.y - 1.2f;
                Scenery.PalmBush(g, new Vector3(bx, BeachShape.HeightAt(bx, bz) - 0.04f, bz), 1.1f + (float)rnd.NextDouble() * 0.6f, p.x * 31f);
            }

            // a sailing boat and a fishing boat far out
            Boat(g, new Vector3(-60f, 0f, 260f), 25f, true);
            Boat(g, new Vector3(90f, 0f, 420f), -60f, false);
        }

        internal static void Flag(Transform g, Vector3 at, Material cloth)
        {
            Box(g, "FlagPole", at + new Vector3(0f, 2.2f, 0f), new Vector3(0.06f, 4.4f, 0.06f), metal);
            Box(g, "Flag", at + new Vector3(0.45f, 4.05f, 0f), new Vector3(0.9f, 0.6f, 0.02f), cloth, false);
        }

        internal static void Boat(Transform g, Vector3 at, float yaw, bool sail)
        {
            var b = Group(sail ? "SailingBoat" : "FishingBoat", g);
            b.position = at;
            b.rotation = Quaternion.Euler(0f, yaw, 0f);
            void Part(string name, Vector3 local, Vector3 size, Material m)
            {
                var p = Box(b, name, at, size, m, false);
                p.transform.localPosition = local;
                p.transform.localRotation = Quaternion.identity;
                p.isStatic = false;   // the boat rides the swell
            }
            Part("Hull", new Vector3(0f, 0.3f, 0f), new Vector3(2.2f, 0.9f, 7f), white);
            if (sail)
            {
                Part("Mast", new Vector3(0f, 4.5f, 0.6f), new Vector3(0.12f, 8.5f, 0.12f), metal);
                Part("Sail", new Vector3(0f, 4.6f, -1f), new Vector3(0.03f, 7.2f, 3.2f), white);
            }
            else
                Part("Cabin", new Vector3(0f, 1.3f, -1f), new Vector3(1.8f, 1.2f, 2.2f), navy);
            var bob = b.gameObject.AddComponent<SeaBob>();
            bob.halfLength = 3.5f;
        }

        // ------------------------------------------------------------------ post-processing

        internal static UnderwaterEffectController BuildVolumes()
        {
            var post = Group("PostProcessing");
            var above = Group("AboveWaterVolume", post).gameObject.AddComponent<Volume>();
            above.isGlobal = true;
            above.priority = 0f;
            above.sharedProfile = Profile("Profile_BeachAbove", false);
            var under = Group("UnderwaterVolume", post).gameObject.AddComponent<Volume>();
            under.isGlobal = true;
            under.priority = 1f;
            under.weight = 0f;
            under.sharedProfile = Profile("Profile_BeachUnderwater", true);
            var uw = Group("UnderwaterEffects", post).gameObject.AddComponent<UnderwaterEffectController>();
            uw.aboveWaterVolume = above;
            uw.underwaterVolume = under;
            uw.underwaterLights = new Light[0];
            uw.clearWaterFog = new Color(0.10f, 0.50f, 0.56f);
            uw.murkyWaterFog = new Color(0.07f, 0.19f, 0.18f);
            return uw;
        }

        internal static VolumeProfile Profile(string name, bool underwater)
        {
            var profile = ScriptableObject.CreateInstance<VolumeProfile>();
            profile = SaveAsset(profile, name + ".asset");
            var tone = profile.Add<Tonemapping>(true);
            tone.mode.Override(TonemappingMode.ACES);
            var colour = profile.Add<ColorAdjustments>(true);
            colour.postExposure.Override(underwater ? 1.2f : 0.1f);   // shallow, sunlit water is bright
            colour.saturation.Override(underwater ? -10f : 6f);
            colour.colorFilter.Override(underwater ? new Color(0.80f, 0.96f, 1f) : Color.white);
            var vignette = profile.Add<Vignette>(true);
            vignette.intensity.Override(underwater ? 0.25f : 0.12f);
            foreach (var c in profile.components) AssetDatabase.AddObjectToAsset(c, profile);
            EditorUtility.SetDirty(profile);
            return profile;
        }

        // ------------------------------------------------------------------ systems

        internal static void BuildSystems(WaterController water, WaterSurfaceTrigger trigger, UnderwaterEffectController underwater)
        {
            var managers = Group("Managers");
            // the site comes first: the shared systems read it in Awake/Start
            var site = managers.gameObject.AddComponent<AquaphobiaSite>();
            site.slug = "aquaphobia-sea";
            site.displayName = "Aquaphobia: beach and open sea";
            site.venueTitle = "The Beach";
            site.waterName = "the sea";
            site.outdoor = true;
            site.stageSet = StageSet.Beach;
            site.legsHang = false;
            site.waterLevelFromRim = 0f;
            site.spots = new[]
            {
                new AquaphobiaSite.Spot { spot = StageSpot.HallFar, position = new Vector3(-2f, 0f, -7.2f), yaw = 0f },
                new AquaphobiaSite.Spot { spot = StageSpot.HallNear, position = new Vector3(-2f, 0f, -3.4f), yaw = 0f },
                new AquaphobiaSite.Spot { spot = StageSpot.PoolEdge, position = new Vector3(-2f, 0f, -1.7f), yaw = 0f },
                new AquaphobiaSite.Spot { spot = StageSpot.EdgeSeat, position = new Vector3(0.5f, 0f, -1.75f), yaw = 0f },
                new AquaphobiaSite.Spot { spot = StageSpot.StepsTop, position = new Vector3(2.5f, 0f, -0.9f), yaw = 0f },
            };
            site.floatRestPosition = new Vector3(3.6f, 0f, -1.2f);
            site.floatRestEuler = new Vector3(0f, 10f, 0f);
            site.gazePoints = new[] { new Vector3(-1f, 0f, 3f), new Vector3(2f, 0f, 12f), new Vector3(-1.5f, 0f, 32f) };
            site.activityMin = new Vector2(-35f, 4f);
            site.activityMax = new Vector2(35f, 40f);

            var env = managers.gameObject.AddComponent<EnvironmentManager>();
            env.underwater = underwater;
            env.configuration = BeachConfig();

            var playerGo = (GameObject)PrefabUtility.InstantiatePrefab(AssetDatabase.LoadAssetAtPath<GameObject>(PlayerPrefab));
            playerGo.transform.SetParent(root, false);
            playerGo.transform.position = new Vector3(-2f, BeachShape.BoardwalkTopY + 0.05f, -7.2f);
            var player = playerGo.GetComponent<PlayerController>();
            trigger.player = player.transform;

            var anchors = Group("StartAnchors");
            var start = new GameObject("Start_Boardwalk").transform;
            start.SetParent(anchors, false);
            start.position = new Vector3(-2f, BeachShape.BoardwalkTopY + 0.05f, -7.2f);
            // one anchor per StartLocation value (every start is the boardwalk; the stage decides the spot)
            env.startAnchors = Enumerable.Repeat(start, System.Enum.GetValues(typeof(StartLocation)).Length).ToArray();
            env.zones = new[]
            {
                new EnvironmentManager.AreaZone { name = "Boardwalk", center = new Vector3(0f, 1.2f, -7.25f), size = new Vector3(40f, 2f, 2.7f) },
                new EnvironmentManager.AreaZone { name = "Dunes", center = new Vector3(0f, 2f, -16f), size = new Vector3(140f, 6f, 13f) },
                new EnvironmentManager.AreaZone { name = "Beach", center = new Vector3(0f, 1f, -2.95f), size = new Vector3(140f, 3f, 6.1f) },
            };
            env.water = water;
            env.waterTrigger = trigger;
            env.player = player;
            var lapping = new GameObject("WaterSoundPosition").transform;
            lapping.SetParent(root, false);
            lapping.position = new Vector3(0f, 0f, 1f);
            env.waterAudioPosition = lapping;
            env.dimmableLights = new Light[0];

            var feedback = managers.gameObject.AddComponent<FeedbackManager>();
            managers.gameObject.AddComponent<AquaphobiaAudioDirector>();
            var ui = Group("UI").gameObject.AddComponent<UIManager>();
            ui.player = player;
            ui.environment = env;
            ui.feedback = feedback;
            ui.water = water;
        }

        internal static ExposureConfiguration BeachConfig()
        {
            var c = AssetDatabase.LoadAssetAtPath<ExposureConfiguration>(ConfigPath);
            if (c == null)
            {
                c = ScriptableObject.CreateInstance<ExposureConfiguration>();
                AssetDatabase.CreateAsset(c, ConfigPath);
            }
            c.scenarioName = "Beach and open sea";
            c.scenarioDescription = "A calm sandy bay. From watching the sea on the boardwalk to the waterline, wading, and deep water with a float.";
            c.scenarioDurationMinutes = 15f;
            c.startLocation = StartLocation.Reception;
            c.waterLevelFromRim = 0f;
            c.allowWaterEntry = false;
            c.minDistanceFromWater = 4.5f;
            c.maxWadingDepth = 0.6f;
            c.allowSwimming = false;
            c.waterClarity = 0.8f;
            c.surfaceReflectivity = 0.5f;
            c.rippleStrength = 0.3f;
            c.underwaterVisibilityDistance = 18f;
            c.lightBrightness = 0.85f;
            c.immersionMode = CameraImmersionMode.SurfaceOnly;
            EditorUtility.SetDirty(c);
            return c;
        }

        // ------------------------------------------------------------------ helpers

        internal static Transform Group(string name, Transform parent = null)
        {
            var t = new GameObject(name).transform;
            t.SetParent(parent != null ? parent : root, false);
            return t;
        }

        internal static GameObject Box(Transform parent, string name, Vector3 pos, Vector3 size, Material mat, bool collider = true, float yaw = 0f, float pitch = 0f)
        {
            var go = GameObject.CreatePrimitive(PrimitiveType.Cube);
            go.name = name;
            go.transform.SetParent(parent, false);
            go.transform.position = pos;
            go.transform.localScale = size;
            go.transform.rotation = Quaternion.Euler(pitch, yaw, 0f);
            go.GetComponent<MeshRenderer>().sharedMaterial = mat;
            if (!collider) Object.DestroyImmediate(go.GetComponent<Collider>());
            go.isStatic = true;
            return go;
        }
    }
}
