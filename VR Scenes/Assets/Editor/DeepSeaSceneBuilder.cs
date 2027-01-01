using System.Linq;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;
using B = Aquaphobia.EditorTools.BeachSceneBuilder;

namespace Aquaphobia.EditorTools
{
    /// <summary>
    /// Generates the thalassophobia scene (catalog slug "thalassophobia-deep-sea"): a wooden swim platform moored
    /// far out at sea, open water to the horizon on every side and the seabed far below at the depth the therapist
    /// sets. Railings close three sides; the front edge is open, with swim steps down to a landing 1.2 m deep and
    /// deep water past it. Uses the shared aquaphobia systems and stage machinery with the deep-sea stage list.
    ///
    /// Everything it creates lives in Assets/Aquaphobia/DeepSea and Assets/Aquaphobia/Scenes/DeepSea.unity.
    /// </summary>
    public static class DeepSeaSceneBuilder
    {
        public const string ScenePath = "Assets/Aquaphobia/Scenes/DeepSea.unity";
        const string ConfigPath = "Assets/Aquaphobia/Configurations/Config_DeepSea.asset";
        const float DeckTop = 0.35f;     // deck height above the water
        const float DefaultDepth = 12f;
        const int IgnoreRaycast = 2;

        [MenuItem("MindScene/Build Deep Sea Scene (thalassophobia-deep-sea)")]
        public static void BuildFromMenu()
        {
            if (EditorApplication.isPlaying)
            {
                EditorUtility.DisplayDialog("Deep sea scene", "Stop Play Mode first, then build the scene again.", "OK");
                return;
            }
            if (!EditorUtility.DisplayDialog("Deep sea scene", "This creates (or replaces) " + ScenePath +
                    " and the assets in Assets/Aquaphobia/DeepSea. Other scenes are not changed.", "Build", "Cancel")) return;
            if (!EditorSceneManager.SaveCurrentModifiedScenesIfUserWantsTo()) return;
            Build();
        }

        public static void Build()
        {
            B.Folder = "Assets/Aquaphobia/DeepSea";
            BuilderAssets.EnsureFolder(B.Folder);
            var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
            B.root = new GameObject("DeepSea").transform;

            B.CreateMaterials();
            var sun = B.BuildSkyAndSun();
            RenderSettings.fogColor = new Color(0.70f, 0.79f, 0.88f);
            var deck = B.Lit("PlatformDeck", new Color(0.72f, 0.62f, 0.50f), 0.25f,
                AssetDatabase.LoadAssetAtPath<Texture2D>(B.Folder + "/Planks.png"), null, 0f, new Vector2(10f, 15f));
            var pontoon = B.Lit("Pontoon", new Color(0.82f, 0.84f, 0.86f), 0.35f);
            var chain = B.Lit("Chain", new Color(0.18f, 0.18f, 0.19f), 0.4f, null, null, 0f, Vector2.one, 0.7f);
            var seabedMat = B.Lit("Seabed", new Color(0.62f, 0.58f, 0.50f), 0.2f,
                AssetDatabase.LoadAssetAtPath<Texture2D>(B.Folder + "/SandAlbedo.png"),
                AssetDatabase.LoadAssetAtPath<Texture2D>(B.Folder + "/SandRipples.png"), 0.4f, new Vector2(0.25f, 0.25f));
            // photo-scanned CC0 materials (Poly Haven) where present
            deck = PolyHavenAssets.Pbr("weathered_planks", "PlatformDeckScan", new Color(1.55f, 1.62f, 1.66f), new Vector2(5f, 4.5f)) ?? deck;
            seabedMat = PolyHavenAssets.Pbr("aerial_beach_01", "SeabedScan", new Color(0.95f, 0.9f, 0.8f), new Vector2(0.15f, 0.15f)) ?? seabedMat;

            var parts = BuildPlatform(deck, pontoon);
            var water = BuildSea(parts.gate, parts.anchor, out var trigger);
            BuildSeabed(seabedMat, chain);
            BuildProps(pontoon);
            var underwater = B.BuildVolumes();
            // open-ocean blue: the deep stays unseen (short visibility) but reads as blue water, not as a black void
            underwater.clearWaterFog = new Color(0.07f, 0.42f, 0.62f);
            underwater.murkyWaterFog = new Color(0.06f, 0.22f, 0.28f);
            // water this deep swallows red light: near things turn blue-green too, not only distant ones
            if (underwater.underwaterVolume.sharedProfile.TryGet(out UnityEngine.Rendering.Universal.ColorAdjustments grade))
            {
                grade.colorFilter.Override(new Color(0.62f, 0.90f, 1f));
                grade.postExposure.Override(1.0f);
                EditorUtility.SetDirty(grade);
            }
            if (underwater.underwaterVolume.sharedProfile.TryGet(out UnityEngine.Rendering.Universal.Vignette edge))
            {
                edge.intensity.Override(0.28f);
                EditorUtility.SetDirty(edge);
            }
            BuildSystems(water, trigger, underwater);

            RenderSettings.sun = sun;
            EditorSceneManager.SaveScene(scene, ScenePath);
            var list = EditorBuildSettings.scenes.ToList();
            if (!list.Any(s => s.path == ScenePath)) list.Add(new EditorBuildSettingsScene(ScenePath, true));
            EditorBuildSettings.scenes = list.ToArray();
            AssetDatabase.SaveAssets();
            Debug.Log("MindScene: deep sea scene built at " + ScenePath);
        }

        // ------------------------------------------------------------------ platform

        struct PlatformParts { public Collider gate; public Transform anchor; }

        static PlatformParts BuildPlatform(Material deck, Material pontoon)
        {
            var g = B.Group("SwimPlatform");
            // deck: x -5..5, z -9..0, top at DeckTop; the front (+Z) edge is open
            B.Box(g, "Deck", new Vector3(0f, DeckTop - 0.1f, -4.5f), new Vector3(10f, 0.2f, 9f), deck);
            B.Box(g, "DeckEdgeTrim", new Vector3(0f, DeckTop - 0.12f, -0.03f), new Vector3(10f, 0.24f, 0.08f), B.woodDark, false);
            // pontoons under the deck, half in the water
            foreach (float x in new[] { -3.8f, 0f, 3.8f })
            {
                var p = B.Box(g, "Pontoon", new Vector3(x, -0.15f, -4.5f), new Vector3(1.6f, 0.6f, 8.6f), pontoon, false);
                p.isStatic = true;
            }
            // railings on the left, right and back
            void Rail(Vector3 from, Vector3 to)
            {
                Vector3 mid = (from + to) * 0.5f, d = to - from;
                float len = d.magnitude;
                var bar = B.Box(g, "Rail", mid + Vector3.up * (DeckTop + 1.0f), new Vector3(0.06f, 0.06f, len), B.metal, false);
                bar.transform.rotation = Quaternion.LookRotation(d.normalized);
                var mid2 = B.Box(g, "RailMid", mid + Vector3.up * (DeckTop + 0.55f), new Vector3(0.04f, 0.04f, len), B.metal, false);
                mid2.transform.rotation = bar.transform.rotation;
                for (float t = 0f; t <= 1.001f; t += 1f / Mathf.Max(1, Mathf.RoundToInt(len / 1.5f)))
                    B.Box(g, "RailPost", Vector3.Lerp(from, to, t) + Vector3.up * (DeckTop + 0.5f), new Vector3(0.06f, 1.0f, 0.06f), B.metal, false);
                // one invisible wall per side so nobody can step off over the railing
                var wall = B.Box(g, "RailBarrier", mid + Vector3.up * (DeckTop + 0.75f), new Vector3(0.1f, 1.5f, len), B.metal);
                wall.transform.rotation = bar.transform.rotation;
                wall.GetComponent<MeshRenderer>().enabled = false;
                wall.layer = IgnoreRaycast;
            }
            Rail(new Vector3(-4.95f, 0f, -0.1f), new Vector3(-4.95f, 0f, -8.95f));
            Rail(new Vector3(4.95f, 0f, -0.1f), new Vector3(4.95f, 0f, -8.95f));
            Rail(new Vector3(-4.95f, 0f, -8.95f), new Vector3(4.95f, 0f, -8.95f));
            // a real lifebuoy on the right-hand railing, facing the deck
            PolyHavenAssets.Prop("lifebuoy", g, new Vector3(4.88f, DeckTop + 0.42f, -5f), -90f);

            // the open front edge: an invisible barrier except at the steps (it also stops a floating patient from
            // drifting under the deck; they come back by the steps)
            foreach (var (x0, x1) in new[] { (-5f, -0.85f), (0.85f, 5f) })
            {
                var b = B.Box(g, "EdgeBarrier", new Vector3((x0 + x1) * 0.5f, 0.1f, 0.05f), new Vector3(x1 - x0, 2.6f, 0.1f), B.metal);
                b.GetComponent<MeshRenderer>().enabled = false;
                b.layer = IgnoreRaycast;
            }

            // swim steps down from the front edge: treads 0.25, 0.55 and 0.9 m deep, then a landing at 1.2 m
            var steps = B.Group("SwimSteps", g);
            float[] tops = { 0.05f, -0.25f, -0.55f, -0.9f };
            for (int i = 0; i < tops.Length; i++)
                B.Box(steps, "Tread", new Vector3(0f, tops[i] - 0.05f, 0.275f + i * 0.55f), new Vector3(1.6f, 0.1f, 0.55f), B.wood);
            B.Box(steps, "Landing", new Vector3(0f, -1.25f, 3.2f), new Vector3(2.4f, 0.1f, 2f), B.wood);
            foreach (float x in new[] { -0.85f, 0.85f })
            {
                B.Box(steps, "Stringer", new Vector3(x, -0.45f, 1.1f), new Vector3(0.06f, 0.25f, 2.4f), B.woodDark, false)
                    .transform.rotation = Quaternion.Euler(Mathf.Atan2(1.2f, 2.2f) * Mathf.Rad2Deg, 0f, 0f);
                // handrails from the deck down to the landing
                var rail = B.Box(steps, "Handrail", new Vector3(x, 0.35f, 1.1f), new Vector3(0.05f, 0.05f, 2.6f), B.metal, false);
                rail.transform.rotation = Quaternion.Euler(Mathf.Atan2(1.25f, 2.2f) * Mathf.Rad2Deg, 0f, 0f);
                B.Box(steps, "HandrailPost", new Vector3(x, DeckTop + 0.45f, 0.02f), new Vector3(0.05f, 0.9f, 0.05f), B.metal, false);
            }
            // the landing hangs from the steps on two short frames
            foreach (float x in new[] { -1.15f, 1.15f })
                B.Box(steps, "LandingFrame", new Vector3(x, -1.05f, 3.2f), new Vector3(0.08f, 0.4f, 2f), B.metal, false);

            // the gate across the top of the steps (opens when the patient stands there, if entry is allowed)
            var gate = B.Box(g, "EntryGate", new Vector3(0f, DeckTop + 1f, 0.02f), new Vector3(1.7f, 2f, 0.1f), B.metal);
            gate.GetComponent<MeshRenderer>().enabled = false;
            gate.layer = IgnoreRaycast;
            var anchor = new GameObject("StepsAnchor").transform;
            anchor.SetParent(g, false);
            anchor.position = new Vector3(0f, DeckTop, -0.45f);
            return new PlatformParts { gate = gate.GetComponent<Collider>(), anchor = anchor };
        }

        // ------------------------------------------------------------------ sea and seabed

        static WaterController BuildSea(Collider gate, Transform stepsAnchor, out WaterSurfaceTrigger trigger)
        {
            var go = new GameObject("Sea");
            go.transform.SetParent(B.root, false);
            go.layer = IgnoreRaycast;
            go.AddComponent<MeshFilter>();
            var mr = go.AddComponent<MeshRenderer>();
            mr.sharedMaterial = B.sea;
            mr.shadowCastingMode = ShadowCastingMode.Off;
            mr.receiveShadows = false;

            var probeGo = new GameObject("SeaReflectionProbe");
            probeGo.transform.SetParent(B.root, false);
            probeGo.transform.position = new Vector3(0f, 1.6f, 4f);
            var probe = probeGo.AddComponent<ReflectionProbe>();
            probe.mode = ReflectionProbeMode.Realtime;
            probe.refreshMode = ReflectionProbeRefreshMode.ViaScripting;
            probe.timeSlicingMode = ReflectionProbeTimeSlicingMode.AllFacesAtOnce;
            probe.resolution = 256;
            probe.hdr = true;
            probe.size = new Vector3(3000f, 800f, 3000f);

            // the water the systems reason about: everything in front of the platform's open edge (z > 0)
            var water = go.AddComponent<WaterController>();
            water.poolMinXZ = new Vector2(-1500f, 0f);
            water.poolMaxXZ = new Vector2(1500f, 1500f);
            water.rimY = DeckTop;
            water.floorProfile = new[] { new Vector2(0f, -DefaultDepth), new Vector2(1500f, -DefaultDepth) };
            water.surfaceRenderer = mr;
            water.reflectionProbe = probe;
            water.shallowColor = new Color(0.08f, 0.40f, 0.50f);
            water.deepColor = new Color(0.010f, 0.11f, 0.22f);
            water.undersideColor = new Color(0.08f, 0.32f, 0.42f);
            water.surfaceGridCells = 250;
            water.swellAtFullMovement = 0.8f;
            water.swellLength = 22f;
            water.openOcean = true;
            water.shoreFoam = 0f;

            // the sea behind and beside the platform: only for looks
            var back = new GameObject("SeaAroundPlatform");
            back.transform.SetParent(B.root, false);
            back.layer = IgnoreRaycast;
            back.AddComponent<MeshFilter>();
            back.AddComponent<MeshRenderer>().sharedMaterial = B.sea;
            var shared = back.AddComponent<SharedWaterSurface>();
            shared.min = new Vector2(-1500f, -1500f);
            shared.max = new Vector2(1500f, 0f);

            var tgo = new GameObject("SeaVolume");
            tgo.transform.SetParent(B.root, false);
            tgo.AddComponent<BoxCollider>().isTrigger = true;
            trigger = tgo.AddComponent<WaterSurfaceTrigger>();
            trigger.feetOffset = 0f;
            trigger.entryGateColliders = new[] { gate };
            trigger.stepsAnchor = stepsAnchor;
            return water;
        }

        /// <summary>The sand relative to the sea depth: never above 0 (PerlinNoise can slightly leave 0-1).</summary>
        static float SeabedHeight(float x, float z)
            => -1.6f * Mathf.Clamp01(Mathf.PerlinNoise(x * 0.02f + 5f, z * 0.02f)) - 0.45f * Mathf.Clamp01(Mathf.PerlinNoise(x * 0.12f, z * 0.12f)) - 0.05f;

        static void BuildSeabed(Material sand, Material chainMat)
        {
            var seabed = new GameObject("Seabed").transform;
            seabed.SetParent(B.root, false);
            seabed.position = new Vector3(0f, -DefaultDepth, 0f);

            // rolling sand to the horizon (finest around the platform), with a few rock outcrops. Its highest points are
            // at the stated depth and the hollows below it: when it rolled above and below that depth, a diver at the
            // bottom was level with the sand, partly under it, and saw the sheet edge-on as a pale line across the view.
            const int n = 161;
            const float half = 1600f;
            var verts = new Vector3[n * n];
            var uvs = new Vector2[n * n];
            float Spread(int k) { float u = k / (float)(n - 1) * 2f - 1f; return Mathf.Sign(u) * (u * u * (half - 60f) + Mathf.Abs(u) * 60f); }
            for (int j = 0; j < n; j++)
                for (int i = 0; i < n; i++)
                {
                    float x = Spread(i), z = Spread(j);
                    float y = SeabedHeight(x, z);
                    verts[j * n + i] = new Vector3(x, y, z);
                    uvs[j * n + i] = new Vector2(x, z);
                }
            var tris = new int[(n - 1) * (n - 1) * 6];
            int t = 0;
            for (int j = 0; j < n - 1; j++)
                for (int i = 0; i < n - 1; i++)
                {
                    int a = j * n + i, b = a + n;
                    tris[t++] = a; tris[t++] = b; tris[t++] = b + 1; tris[t++] = a; tris[t++] = b + 1; tris[t++] = a + 1;
                }
            var mesh = new Mesh { name = "Seabed", indexFormat = IndexFormat.UInt32 };
            mesh.vertices = verts;
            mesh.uv = uvs;
            mesh.triangles = tris;
            mesh.RecalculateNormals();
            mesh.RecalculateTangents();
            mesh.RecalculateBounds();
            mesh = B.SaveAsset(mesh, "Seabed.asset");
            // a fixed skirt just inside the water's edge, from just above the surface to below the deepest floor:
            // seen from under the water at any depth, no level ray escapes to the sky between surface and floor
            var skirt = new GameObject("SeabedSkirt").transform;
            skirt.SetParent(B.root, false);
            const float edge = 1490f, top = 1.5f, bottom = -75f;   // just above the swell: hazed out from the deck
            float h = top - bottom, cy = (top + bottom) * 0.5f;
            B.Box(skirt, "SkirtN", new Vector3(0f, cy, edge), new Vector3(edge * 2f, h, 1f), sand, false);
            B.Box(skirt, "SkirtS", new Vector3(0f, cy, -edge), new Vector3(edge * 2f, h, 1f), sand, false);
            B.Box(skirt, "SkirtE", new Vector3(edge, cy, 0f), new Vector3(1f, h, edge * 2f), sand, false);
            B.Box(skirt, "SkirtW", new Vector3(-edge, cy, 0f), new Vector3(1f, h, edge * 2f), sand, false);
            foreach (Transform w in skirt) w.GetComponent<MeshRenderer>().shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off;

            var ground = new GameObject("SeabedSand");
            ground.transform.SetParent(seabed, false);
            ground.AddComponent<MeshFilter>().sharedMesh = mesh;
            ground.AddComponent<MeshRenderer>().sharedMaterial = sand;
            ground.AddComponent<MeshCollider>().sharedMesh = mesh;

            // life on the seabed, where a diver can get to it (the rest is hidden by the water): rocks, small coral reefs
            // and stands of kelp, with open sand between them and nothing right under the swim steps
            var rnd = new System.Random(31);
            float Ground(float x, float z) => seabed.position.y + SeabedHeight(x, z);
            for (int i = 0; i < 22; i++)
            {
                float x = -42f + (float)rnd.NextDouble() * 84f, z = -14f + (float)rnd.NextDouble() * 70f;
                float size = (1f + (float)rnd.NextDouble() * 3.4f) * 1.3f;
                if (Mathf.Abs(x) < 4f && z > 0f && z < 10f) continue;
                var scanned = PolyHavenAssets.Rock(i % 2 == 0 ? "namaqualand_boulder_02" : "rock_09", seabed,
                    new Vector3(x, Ground(x, z), z), new Vector3(0f, (float)rnd.NextDouble() * 360f, 0f), size, false);
                if (scanned != null) scanned.name = "SeabedRock";
            }
            foreach (var r in new[] { new Vector3(5f, 15f, 2.6f), new Vector3(-7f, 21f, 3.0f), new Vector3(13f, 27f, 2.4f), new Vector3(-16f, 33f, 2.8f), new Vector3(3f, 38f, 2.6f), new Vector3(-14f, 8f, 2.2f) })
                Scenery.Reef(seabed, new Vector2(r.x, r.y), r.z, 9, Ground, rnd, true, 1.25f);
            foreach (var k in new[] { new Vector3(-2.5f, 28f, 2.4f), new Vector3(10f, 19f, 2.0f), new Vector3(-13f, 15f, 2.6f), new Vector3(19f, 34f, 2.6f), new Vector3(-24f, 25f, 2.4f) })
                Scenery.KelpStand(seabed, new Vector2(k.x, k.y), k.z, 6, 5f, Ground, rnd);
            for (int i = 0; i < 26; i++)
            {
                float x = -22f + (float)rnd.NextDouble() * 44f, z = 4f + (float)rnd.NextDouble() * 38f;
                Scenery.SeaGrass(seabed, new Vector3(x, Ground(x, z), z), 0.7f + (float)rnd.NextDouble() * 0.6f, (float)rnd.NextDouble() * 360f, i);
            }

            // the platform's anchor chain, hanging from its front-right corner down to the seabed
            var chain = new GameObject("AnchorChain").transform;
            chain.SetParent(B.root, false);
            chain.position = new Vector3(4.4f, -0.4f, -0.4f);
            var link = GameObject.CreatePrimitive(PrimitiveType.Cylinder);
            link.name = "ChainLine";
            link.transform.SetParent(chain, false);
            link.transform.localPosition = new Vector3(0f, -0.5f, 0f);
            link.transform.localScale = new Vector3(0.07f, 0.5f, 0.07f);
            link.GetComponent<MeshRenderer>().sharedMaterial = chainMat;
            Object.DestroyImmediate(link.GetComponent<Collider>());
            var block = GameObject.CreatePrimitive(PrimitiveType.Cube);
            block.name = "AnchorBlock";
            block.transform.SetParent(seabed, false);
            block.transform.localPosition = new Vector3(4.4f, SeabedHeight(4.4f, -0.4f) + 0.25f, -0.4f);
            block.transform.localScale = new Vector3(1f, 0.6f, 1f);
            block.GetComponent<MeshRenderer>().sharedMaterial = B.rock;
            Object.DestroyImmediate(block.GetComponent<Collider>());

            var floor = B.root.gameObject.AddComponent<DeepSeaFloor>();
            floor.seabed = seabed;
            floor.anchorChain = chain;
        }

        static void BuildProps(Material pontoon)
        {
            var g = B.Group("Props");
            // dive flag on the platform (the lifebuoy hangs on the railing, see BuildPlatform)
            B.Box(g, "FlagPole", new Vector3(-4.6f, DeckTop + 1.6f, -8.6f), new Vector3(0.06f, 3.2f, 0.06f), B.metal, false);
            B.Box(g, "DiveFlag", new Vector3(-4.15f, DeckTop + 2.9f, -8.6f), new Vector3(0.9f, 0.6f, 0.02f), B.red, false);
            B.Box(g, "DiveFlagStripe", new Vector3(-4.15f, DeckTop + 2.9f, -8.61f), new Vector3(0.95f, 0.1f, 0.025f), B.white, false)
                .transform.rotation = Quaternion.Euler(0f, 0f, 33f);
            // a bench at the back, facing the open edge
            if (PolyHavenAssets.Prop("painted_wooden_bench", g, new Vector3(0f, DeckTop, -8.2f), 0f, true) == null)
            {
                B.Box(g, "BenchSeat", new Vector3(0f, DeckTop + 0.45f, -8.2f), new Vector3(2f, 0.06f, 0.45f), B.wood);
                B.Box(g, "BenchBack", new Vector3(0f, DeckTop + 0.75f, -8.42f), new Vector3(2f, 0.4f, 0.05f), B.wood);
            }
            // the boat that brought the patient, moored beside the platform, and ships far away
            B.Boat(g, new Vector3(-8.5f, 0f, -5f), 5f, false);
            B.Boat(g, new Vector3(-300f, 0f, 700f), 70f, true);
            B.Boat(g, new Vector3(500f, 0f, 1100f), -20f, false);
            // a mooring buoy out in front
            var buoy = GameObject.CreatePrimitive(PrimitiveType.Sphere);
            buoy.name = "MooringBuoy";
            buoy.transform.SetParent(g, false);
            buoy.transform.position = new Vector3(6f, 0.1f, 22f);
            buoy.transform.localScale = Vector3.one * 0.7f;
            buoy.GetComponent<MeshRenderer>().sharedMaterial = B.buoyOrange;
            Object.DestroyImmediate(buoy.GetComponent<Collider>());
            buoy.AddComponent<SeaBob>().halfLength = 0.35f;
        }

        // ------------------------------------------------------------------ systems

        static void BuildSystems(WaterController water, WaterSurfaceTrigger trigger, UnderwaterEffectController underwater)
        {
            var managers = B.Group("Managers");
            var site = managers.gameObject.AddComponent<AquaphobiaSite>();
            site.slug = "thalassophobia-deep-sea";
            site.displayName = "Thalassophobia: deep open sea";
            site.venueTitle = "Open Sea";
            site.waterName = "the sea";
            site.outdoor = true;
            site.stageSet = StageSet.DeepSea;
            site.legsHang = true;
            site.hasSeaDepth = true;
            site.defaultSeaDepth = DefaultDepth;
            site.waterLevelFromRim = -DeckTop;
            site.spots = new[]
            {
                new AquaphobiaSite.Spot { spot = StageSpot.HallFar, position = new Vector3(0f, DeckTop, -6.5f), yaw = 0f },
                new AquaphobiaSite.Spot { spot = StageSpot.HallNear, position = new Vector3(-1.5f, DeckTop, -2.6f), yaw = 0f },
                new AquaphobiaSite.Spot { spot = StageSpot.PoolEdge, position = new Vector3(-2.5f, DeckTop, -0.45f), yaw = 0f },
                new AquaphobiaSite.Spot { spot = StageSpot.EdgeSeat, position = new Vector3(-2.5f, DeckTop, -0.4f), yaw = 0f },
                new AquaphobiaSite.Spot { spot = StageSpot.StepsTop, position = new Vector3(0f, DeckTop, -0.45f), yaw = 0f },
            };
            site.floatRestPosition = new Vector3(1.6f, DeckTop, -0.7f);
            site.floatRestEuler = new Vector3(0f, 0f, 0f);
            site.gazePoints = new[] { new Vector3(-1f, 0f, 3.5f), new Vector3(2f, 0f, 11f), new Vector3(-2f, 0f, 26f) };
            site.activityMin = new Vector2(-30f, 8f);
            site.activityMax = new Vector2(30f, 40f);
            site.catalogKeys = new[] { "distanceFromEdge", "waveHeight" };
            site.internalKeys = new[] { "distanceFromPool", "waterMovement" };
            site.excludedKeys = new[] { "waterLevel", "hallEcho", "poolActivity" };

            var env = managers.gameObject.AddComponent<EnvironmentManager>();
            env.underwater = underwater;
            env.configuration = Config();

            var playerGo = (GameObject)PrefabUtility.InstantiatePrefab(AssetDatabase.LoadAssetAtPath<GameObject>(B.PlayerPrefabPath));
            playerGo.transform.SetParent(B.root, false);
            playerGo.transform.position = new Vector3(0f, DeckTop + 0.05f, -6.5f);
            var player = playerGo.GetComponent<PlayerController>();
            trigger.player = player.transform;

            var start = new GameObject("Start_Platform").transform;
            start.SetParent(B.Group("StartAnchors"), false);
            start.position = new Vector3(0f, DeckTop + 0.05f, -6.5f);
            env.startAnchors = Enumerable.Repeat(start, System.Enum.GetValues(typeof(StartLocation)).Length).ToArray();
            env.zones = new[]
            {
                new EnvironmentManager.AreaZone { name = "Swim steps", center = new Vector3(0f, -0.4f, 2.2f), size = new Vector3(2.6f, 3f, 4.4f) },
                new EnvironmentManager.AreaZone { name = "Platform", center = new Vector3(0f, DeckTop + 1f, -4.5f), size = new Vector3(10f, 2.5f, 9f) },
            };
            env.water = water;
            env.waterTrigger = trigger;
            env.player = player;
            var sound = new GameObject("WaterSoundPosition").transform;
            sound.SetParent(B.root, false);
            sound.position = new Vector3(0f, 0f, 1.5f);
            env.waterAudioPosition = sound;
            env.dimmableLights = new Light[0];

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
            c.scenarioName = "Deep open sea";
            c.scenarioDescription = "A swim platform far out at sea, deep water all around. From watching the open sea to the edge, the swim steps, and floating over the deep water.";
            c.scenarioDurationMinutes = 15f;
            c.startLocation = StartLocation.Reception;
            c.waterLevelFromRim = -DeckTop;
            c.allowWaterEntry = false;
            c.minDistanceFromWater = 4.5f;
            c.maxWadingDepth = 0.6f;
            c.allowSwimming = false;
            c.waterClarity = 0.75f;
            c.surfaceReflectivity = 0.5f;
            c.rippleStrength = 0.3f;
            c.underwaterVisibilityDistance = 9f;   // the seabed fades into blue darkness
            c.lightBrightness = 0.85f;
            c.immersionMode = CameraImmersionMode.SurfaceOnly;
            EditorUtility.SetDirty(c);
            return c;
        }
    }
}
