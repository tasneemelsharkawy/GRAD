// Place in: Assets/Editor/AquaphobiaSceneBuilder.Pool.cs
// Pool basin, coping, steps and entry gate, safety rope, depth readouts and depth stripes, waterline band,
// pool ladder, drain grates, pool lights, water surface and the water trigger. Dimensions come from the
// layout constants in AquaphobiaSceneBuilder.Architecture.cs (metres, deck level = 0, PoolMin / PoolMax are (x, z)).
// The floor depth comes from PoolProfile() in Materials.cs. Architecture.cs builds the deck slabs around the pool opening.

using UnityEditor;
using UnityEngine;
using UnityEngine.Rendering;

namespace Aquaphobia.EditorTools
{
    public static partial class AquaphobiaSceneBuilder
    {
        // Underwater niche lights: set explicitly so the prefab's own values can't overexpose the water
        const float PoolLightIntensity = 3f;
        const float PoolLightRange = 6f;
        // Water surface height (metres, deck level = 0)
        const float PoolWaterY = -0.15f;

        /// <summary>What the rest of the build needs from the pool.</summary>
        sealed class PoolParts
        {
            public WaterController Water;
            public WaterSurfaceTrigger Trigger;
        }

        static PoolParts BuildPool(Transform root)
        {
            var g = Group("Pool", root);
            var profile = PoolProfile();
            float px0 = PoolMin.x, px1 = PoolMax.x, pz0 = PoolMin.y, pz1 = PoolMax.y;
            float w = px1 - px0, h = pz1 - pz0;
            float deepY = profile[profile.Length - 1].y;   // deepest floor height (negative, below the deck)
            const float stepsZ = 8f, stepsGapHalf = 1.5f;
            float stepsStartZ = stepsZ - stepsGapHalf;
            float stepsEndZ = stepsZ + stepsGapHalf;

            // ---- basin: floor follows the depth profile, side walls and the far end wall
            PoolMeshObject(g, "PoolFloor", BuilderAssets.PoolFloor(PoolMin, PoolMax, profile), M.PoolTile);
            float laneOffset = w * 0.11f;
            PoolVisualMeshObject(g, "PoolLaneWest", BuilderAssets.PoolLane(-laneOffset, 0.22f, profile, "PoolLaneWest"), M.LaneLine);
            PoolVisualMeshObject(g, "PoolLaneEast", BuilderAssets.PoolLane(laneOffset, 0.22f, profile, "PoolLaneEast"), M.LaneLine);
            PoolMeshObject(g, "PoolWallW", BuilderAssets.PoolSideWall(px0, true, 0f, profile, "PoolWallW", stepsStartZ, stepsEndZ), M.PoolTile);
            PoolMeshObject(g, "PoolWallE", BuilderAssets.PoolSideWall(px1, false, 0f, profile, "PoolWallE"), M.PoolTile);
            // far end wall: from the deepest floor up to deck level, just inside the opening
            Box(g, "PoolEndWall", new Vector3(0f, deepY * 0.5f, pz1 - 0.1f), new Vector3(w, -deepY, 0.2f), M.PoolTile);

            // ---- coping: raised lip around the pool, open at the steps
            const float cw = 0.3f;
            const float coY = 0.01f, coH = 0.04f;
            float copingStart = pz0 - cw, copingEnd = pz1 + cw;
            Box(g, "CopingWFront", new Vector3(px0 - cw * 0.5f, coY, (copingStart + stepsStartZ) * 0.5f),
                new Vector3(cw, coH, stepsStartZ - copingStart), M.CopingStone, false, true, false);
            Box(g, "CopingWBack", new Vector3(px0 - cw * 0.5f, coY, (stepsEndZ + copingEnd) * 0.5f),
                new Vector3(cw, coH, copingEnd - stepsEndZ), M.CopingStone, false, true, false);
            Box(g, "CopingE", new Vector3(px1 + cw * 0.5f, coY, (pz0 + pz1) * 0.5f), new Vector3(cw, coH, h + 2f * cw), M.CopingStone, false, true, false);
            Box(g, "CopingFar", new Vector3(0f, coY, pz1 + cw * 0.5f), new Vector3(w, coH, cw), M.CopingStone, false, true, false);
            Box(g, "CopingFront", new Vector3(0f, coY, pz0 - cw * 0.5f), new Vector3(w, coH, cw), M.CopingStone, false, true, false);

            // ---- steps (local origin = deck level at the pool edge, +Z into the pool) and the entry gate
            var steps = Spawn(PfSteps, g, new Vector3(px0, 0f, stepsZ), 90f);

            // ---- water: surface mesh and parameters for WaterController, reflection probe on the surface
            var waterGo = new GameObject("WaterSurface");
            waterGo.transform.SetParent(g, false);
            waterGo.transform.position = new Vector3((px0 + px1) * 0.5f, PoolWaterY, (pz0 + pz1) * 0.5f);
            waterGo.layer = IgnoreRaycastLayer;   // the floor raycast and the interaction ray both ignore it
            var waterMf = waterGo.AddComponent<MeshFilter>();
            waterMf.sharedMesh = WaterSurfaceMesh(w, h);
            var waterRenderer = waterGo.AddComponent<MeshRenderer>();
            waterRenderer.sharedMaterial = M.Water;
            waterRenderer.shadowCastingMode = ShadowCastingMode.Off;
            waterRenderer.receiveShadows = false;

            var probe = waterGo.AddComponent<ReflectionProbe>();
            probe.mode = ReflectionProbeMode.Realtime;
            probe.refreshMode = ReflectionProbeRefreshMode.ViaScripting;   // WaterController must call RenderProbe()
            probe.timeSlicingMode = ReflectionProbeTimeSlicingMode.AllFacesAtOnce;
            probe.resolution = 256;
            probe.size = new Vector3(w, 6f, h);

            var water = waterGo.AddComponent<WaterController>();
            water.poolMinXZ = PoolMin;
            water.poolMaxXZ = PoolMax;
            water.rimY = 0f;
            water.floorProfile = profile;
            water.surfaceRenderer = waterRenderer;
            water.reflectionProbe = probe;

            // blue water: these colours are what the surface shader uses (clarity blends them with a murky green)
            water.shallowColor = new Color(0.08f, 0.42f, 0.55f, 1f);
            water.deepColor = new Color(0.008f, 0.035f, 0.09f, 1f);
            water.undersideColor = new Color(0.03f, 0.18f, 0.26f, 1f);

            // stronger refraction so the floor and tiles wobble slightly under the surface
            M.Water.SetFloat("_RefractionStrength", 0.045f);

            // ---- water trigger: detects entry and opens the steps when the participant stands at the top of them.
            // The volume spans the whole water column over the pool (it was a default 1 m cube at the origin).
            var triggerGo = new GameObject("WaterVolume");
            triggerGo.transform.SetParent(g, false);
            triggerGo.transform.localPosition = new Vector3(
                (px0 + px1) * 0.5f, (PoolWaterY + deepY) * 0.5f, (pz0 + pz1) * 0.5f);
            var volume = triggerGo.AddComponent<BoxCollider>();
            volume.isTrigger = true;
            volume.size = new Vector3(w, PoolWaterY - deepY, h);
            var trigger = triggerGo.AddComponent<WaterSurfaceTrigger>();
            trigger.entryGateColliders = new[] { steps.transform.Find("EntryGate").GetComponent<Collider>() };
            trigger.stepsAnchor = steps.transform.Find("StepsAnchor");

            // ---- safety rope across the pool at the start of the deep section (follows the water surface)
            Spawn(PfRope, g, new Vector3(0f, 0f, h * 0.76f), 0f);

            // ---- lifeguard chair on the right deck, facing the pool
            Spawn(PfLifeguard, g, new Vector3(px1 + 2.5f, 0f, h * 0.8f), -90f);

            // ---- depth sign at the entry, readable from the deck
            Spawn(PfDepthSign, g, new Vector3(-4.5f, 0f, 2f), 0f);

            // ---- live depth readouts on posts at the left edge (each reads the current water level)
            foreach (float z in new[] { h * 0.3f, h * 0.57f, h * 0.87f })
            {
                Box(g, "DepthPost", new Vector3(px0 - 0.5f, 0.6f, z), new Vector3(0.05f, 1.2f, 0.05f), M.Metal, false, true, false);
                var reading = Text3D(g, "0.0 m", new Vector3(px0 - 0.5f, 1.3f, z), new Vector3(0f, 90f, 0f), 0.011f, Color.white);
                reading.AddComponent<DepthMarker>().worldZ = z;
            }

            // ---- depth stripes on both side walls at 1, 2 and 3 m: the depth is readable from the deck and under water
            PoolDepthStripes(g, profile, px0, px1, pz1, stepsStartZ, stepsEndZ);

            // ---- waterline band: a contrasting tile course just above the water, split around the entry steps
            Box(g, "WaterlineBandWFront", new Vector3(px0 + 0.012f, -0.1f, (pz0 + stepsStartZ) * 0.5f),
                new Vector3(0.02f, 0.12f, stepsStartZ - pz0), M.WallTileAccent, false, true, false);
            Box(g, "WaterlineBandWBack", new Vector3(px0 + 0.012f, -0.1f, (stepsEndZ + pz1) * 0.5f),
                new Vector3(0.02f, 0.12f, pz1 - stepsEndZ), M.WallTileAccent, false, true, false);
            Box(g, "WaterlineBandE", new Vector3(px1 - 0.012f, -0.1f, (pz0 + pz1) * 0.5f), new Vector3(0.02f, 0.12f, h), M.WallTileAccent, false, true, false);

            // ---- stainless ladder on the east wall in the shallow shelf, with treads down into the water
            PoolLadder(g, px1, -1f, 7f);

            // ---- drain grates, flush with the floor
            foreach (float z in new[] { 8f, 24f })
            {
                float y = PoolFloorY(profile, z);
                Box(g, "DrainGrate", new Vector3(0f, y + 0.012f, z), new Vector3(0.5f, 0.02f, 0.5f), M.Drain, false, true, false);
            }

            // ---- underwater niche lights in both side walls, pointing into the pool: one row on the shelf, one in the deep end
            foreach (float z in new[] { 10f, 18f, 26f })
            {
                PoolLightAt(g, new Vector3(px0 + 0.02f, -0.6f, z), 90f);
                PoolLightAt(g, new Vector3(px1 - 0.02f, -0.6f, z), -90f);
            }
            foreach (float z in new[] { 22f, 28f })
            {
                PoolLightAt(g, new Vector3(px0 + 0.02f, -2.6f, z), 90f);
                PoolLightAt(g, new Vector3(px1 - 0.02f, -2.6f, z), -90f);
            }

            // ---- underwater atmosphere: faint light shafts from the surface and slowly rising bubbles
            var shaftMat = BuilderAssets.Glass("LightShaft", new Color(0.85f, 0.97f, 1f, 0.08f), 0.3f);
            var shafts = Group("LightShafts", g);
            for (int i = 0; i < 6; i++)
            {
                float x = -w * 0.32f + i * w * 0.128f;
                float z = h * (0.3f + (i % 3) * 0.2f);
                var shaft = Empty(shafts, "LightShaft" + i, new Vector3(x, -0.2f, z), new Vector3(0f, 0f, 18f));
                Box(shaft.transform, "Beam", new Vector3(0f, -1.6f, 0f), new Vector3(0.7f, 3.2f, 0.05f), shaftMat, false, true, false);
            }

            var bubbleMat = PoolParticleMaterial();
            PoolBubbles(g, new Vector3((px0 + px1) * 0.5f, deepY * 0.5f, (pz0 + pz1) * 0.5f), w, h, bubbleMat);

            return new PoolParts { Water = water, Trigger = trigger };
        }

        // ------------------------------------------------------------------ helpers: water surface

        /// <summary>Flat quad, w x h metres, centred on its transform and facing up. Saved as an asset so the scene keeps it.</summary>
        static Mesh WaterSurfaceMesh(float w, float h)
        {
            float hw = w * 0.5f, hh = h * 0.5f;
            var mb = new MeshBuilder();
            mb.Quad(new Vector3(-hw, 0f, -hh), new Vector3(-hw, 0f, hh), new Vector3(hw, 0f, hh), new Vector3(hw, 0f, -hh), Vector3.up);
            return BuilderAssets.SaveMesh(mb.ToMesh("WaterSurface"), "WaterSurface");
        }

        // ------------------------------------------------------------------ helpers: depth, stripes, ladder

        /// <summary>Floor height of the pool profile at a given z (linear between profile points).</summary>
        static float PoolFloorY(Vector2[] profile, float z)
        {
            if (z <= profile[0].x) return profile[0].y;
            for (int i = 0; i < profile.Length - 1; i++)
            {
                Vector2 a = profile[i], b = profile[i + 1];
                if (z <= b.x) return Mathf.Lerp(a.y, b.y, Mathf.InverseLerp(a.x, b.x, z));
            }
            return profile[profile.Length - 1].y;
        }

        /// <summary>First z where the floor reaches the given depth (or NaN if it never does).</summary>
        static float FirstZBelowDepth(Vector2[] profile, float depth)
        {
            for (int i = 0; i < profile.Length - 1; i++)
            {
                Vector2 a = profile[i], b = profile[i + 1];
                if (a.y <= depth) return a.x;
                if (b.y <= depth) return Mathf.Lerp(a.x, b.x, Mathf.InverseLerp(a.y, b.y, depth));
            }
            return float.NaN;
        }

        /// <summary>
        /// Contrasting lines on both side walls at 1, 2 and 3 metres below the deck. Each line only runs where the
        /// floor is below it, so the lines mark exactly where the water is that deep.
        /// </summary>
        static void PoolDepthStripes(Transform g, Vector2[] profile, float px0, float px1, float pz1,
                                     float openingStartZ, float openingEndZ)
        {
            foreach (float depth in new[] { -1f, -2f, -3f })
            {
                float z0 = FirstZBelowDepth(profile, depth);
                if (float.IsNaN(z0)) continue;
                float endZ = pz1 - 0.2f;
                string m = ((int)(-depth)).ToString();
                AddDepthStripe(g, "DepthStripeW_" + m + "m_A", px0 + 0.012f, depth, z0, Mathf.Min(endZ, openingStartZ));
                AddDepthStripe(g, "DepthStripeW_" + m + "m_B", px0 + 0.012f, depth, Mathf.Max(z0, openingEndZ), endZ);
                AddDepthStripe(g, "DepthStripeE_" + m + "m", px1 - 0.012f, depth, z0, endZ);
            }
        }

        static void AddDepthStripe(Transform parent, string name, float x, float depth, float startZ, float endZ)
        {
            if (endZ <= startZ) return;
            Box(parent, name, new Vector3(x, depth, (startZ + endZ) * 0.5f),
                new Vector3(0.02f, 0.05f, endZ - startZ), M.LaneLine, false, true, false);
        }

        /// <summary>Stainless ladder on a side wall: two rails above the deck and four treads down into the water.</summary>
        static void PoolLadder(Transform g, float wallX, float inward, float z)
        {
            var root = Empty(g, "PoolLadder", new Vector3(wallX, 0f, z), Vector3.zero).transform;
            float x = wallX + inward * 0.22f;
            Box(root, "LadderRailA", new Vector3(x, -0.35f, z - 0.25f), new Vector3(0.04f, 1.4f, 0.04f), M.Chrome, false, true, false);
            Box(root, "LadderRailB", new Vector3(x, -0.35f, z + 0.25f), new Vector3(0.04f, 1.4f, 0.04f), M.Chrome, false, true, false);
            for (int k = 0; k < 4; k++)
                Box(root, "LadderTread" + k, new Vector3(x, -0.25f - 0.25f * k, z), new Vector3(0.05f, 0.03f, 0.5f), M.Chrome, false, true, false);
        }

        // ------------------------------------------------------------------ helpers: particles and lights

        static Material PoolParticleMaterial()
        {
            var shader = Shader.Find("Universal Render Pipeline/Particles/Unlit");
            if (shader == null) return null;
            var m = new Material(shader) { name = "PoolBubbles" };
            m.SetFloat("_Surface", 1f);
            m.SetFloat("_Blend", 0f);
            m.SetFloat("_SrcBlend", (float)UnityEngine.Rendering.BlendMode.SrcAlpha);
            m.SetFloat("_DstBlend", (float)UnityEngine.Rendering.BlendMode.OneMinusSrcAlpha);
            m.SetFloat("_ZWrite", 0f);
            m.EnableKeyword("_SURFACE_TYPE_TRANSPARENT");
            m.renderQueue = (int)UnityEngine.Rendering.RenderQueue.Transparent;
            AssetDatabase.CreateAsset(m, BuilderAssets.Root + "/Materials/PoolBubbles.mat");
            return m;
        }

        static void PoolBubbles(Transform parent, Vector3 center, float w, float h, Material mat)
        {
            var go = new GameObject("Bubbles");
            go.transform.SetParent(parent, false);
            go.transform.position = center;
            var ps = go.AddComponent<ParticleSystem>();
            var main = ps.main;
            main.loop = true;
            main.playOnAwake = true;
            main.startLifetime = new ParticleSystem.MinMaxCurve(2f, 4f);
            main.startSpeed = new ParticleSystem.MinMaxCurve(0.05f, 0.15f);
            main.startSize = new ParticleSystem.MinMaxCurve(0.01f, 0.03f);
            main.startColor = new Color(0.9f, 0.97f, 1f, 0.35f);
            main.gravityModifier = -0.05f;   // negative gravity: bubbles rise
            main.maxParticles = 250;
            main.simulationSpace = ParticleSystemSimulationSpace.World;
            var emission = ps.emission;
            emission.rateOverTime = 10f;
            var shape = ps.shape;
            shape.shapeType = ParticleSystemShapeType.Box;
            shape.scale = new Vector3(w, 2.6f, h);
            var r = go.GetComponent<ParticleSystemRenderer>();
            r.renderMode = ParticleSystemRenderMode.Billboard;
            if (mat != null) r.sharedMaterial = mat;
        }

        static GameObject PoolMeshObject(Transform parent, string name, Mesh mesh, Material mat)
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent, false);
            go.AddComponent<MeshFilter>().sharedMesh = mesh;
            go.AddComponent<MeshRenderer>().sharedMaterial = mat;
            var collider = go.AddComponent<MeshCollider>();
            collider.sharedMesh = mesh;
            collider.sharedMaterial = M.PoolPhysics;
            go.isStatic = true;
            return go;
        }

        static GameObject PoolVisualMeshObject(Transform parent, string name, Mesh mesh, Material mat)
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent, false);
            go.AddComponent<MeshFilter>().sharedMesh = mesh;
            go.AddComponent<MeshRenderer>().sharedMaterial = mat;
            go.GetComponent<MeshRenderer>().shadowCastingMode = ShadowCastingMode.Off;
            go.isStatic = true;
            return go;
        }

        static void PoolLightAt(Transform parent, Vector3 pos, float yaw)
        {
            var inst = Spawn(PfPoolLight, parent, pos, yaw);
            if (inst == null) return;

            var l = inst.GetComponentInChildren<Light>();
            if (l == null) return;

            // Set here rather than trusting the prefab, so the water can't be overexposed by stale values
            l.intensity = PoolLightIntensity;
            l.range = PoolLightRange;
            sPoolLights.Add(l);
        }
    }
}