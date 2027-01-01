using System.Collections.Generic;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;

namespace Aquaphobia.EditorTools
{
    /// <summary>
    /// Bakes the open scene's lighting with Quest-friendly settings: the sun stays real-time for direct light and
    /// shadows (Mixed, baked indirect), and the bake adds the soft light that bounces between surfaces. Light probes
    /// are placed around the play areas so moving things (the patient, sharks, floats) get the same bounced light.
    /// Very large generated meshes (sand, seabed) take their light from the probes instead of lightmaps, which keeps
    /// the lightmaps small. Run it after building a scene, then save the scene.
    /// </summary>
    [InitializeOnLoad]
    public static class LightingBaker
    {
        static LightingBaker()
        {
            EditorApplication.playModeStateChanged += BlockPlayWhileBaking;
        }

        // Entering Play Mode while the GPU lightmapper is still baking can hang or crash the editor
        // (both use the graphics card heavily), so Play waits until the bake has finished.
        static void BlockPlayWhileBaking(PlayModeStateChange change)
        {
            if (change != PlayModeStateChange.ExitingEditMode || !Lightmapping.isRunning) return;
            EditorApplication.isPlaying = false;
            Debug.LogWarning("MindScene: the lighting is still baking (progress bar at the bottom right). Press Play when it has finished, or cancel the bake first.");
            EditorUtility.DisplayDialog("Lighting is still baking",
                "Wait for the bake to finish (progress bar at the bottom right of Unity), or cancel it, then press Play.", "OK");
        }

        [MenuItem("MindScene/Bake Lighting (open scene)")]
        public static void BakeFromMenu()
        {
            if (EditorApplication.isPlaying) { EditorUtility.DisplayDialog("Bake lighting", "Stop Play Mode first.", "OK"); return; }
            if (!EditorUtility.DisplayDialog("Bake lighting", "Bake the lighting of the open scene? It can take a few minutes. Don't press Play until it has finished.", "Bake", "Cancel")) return;
            Prepare();
            Lightmapping.BakeAsync();
        }

        /// <summary>Settings, light modes, static flags and probes; does not start the bake.</summary>
        public static void Prepare()
        {
            var settings = new LightingSettings { name = "MindSceneLighting" };
            settings.lightmapper = LightingSettings.Lightmapper.ProgressiveGPU;
            settings.realtimeGI = false;
            settings.bakedGI = true;
            settings.mixedBakeMode = MixedLightingMode.IndirectOnly;
            settings.lightmapResolution = 3f;          // texels per metre: soft bounce light needs little detail
            settings.lightmapMaxSize = 1024;
            settings.lightmapPadding = 2;
            settings.directSampleCount = 16;
            settings.indirectSampleCount = 128;
            settings.environmentSampleCount = 128;
            settings.maxBounces = 2;
            settings.ao = true;
            settings.aoMaxDistance = 1f;
            settings.lightmapCompression = LightmapCompression.NormalQuality;
            settings.filteringMode = LightingSettings.FilterMode.Auto;
            string scenePath = EditorSceneManager.GetActiveScene().path;
            string folder = System.IO.Path.GetDirectoryName(scenePath).Replace('\\', '/');
            string assetPath = $"{folder}/{System.IO.Path.GetFileNameWithoutExtension(scenePath)}_Lighting.lighting";
            AssetDatabase.DeleteAsset(assetPath);
            AssetDatabase.CreateAsset(settings, assetPath);
            Lightmapping.lightingSettings = settings;

            foreach (var light in Object.FindObjectsByType<Light>(FindObjectsSortMode.None))
            {
                // the sun and the room lights keep their real-time direct light; the bake adds their bounce
                light.lightmapBakeType = LightmapBakeType.Mixed;
            }

            foreach (var r in Object.FindObjectsByType<MeshRenderer>(FindObjectsSortMode.None))
            {
                var go = r.gameObject;
                var flags = GameObjectUtility.GetStaticEditorFlags(go);
                if (!go.isStatic && (flags & StaticEditorFlags.ContributeGI) == 0) continue;
                var mf = go.GetComponent<MeshFilter>();
                var mesh = mf != null ? mf.sharedMesh : null;
                bool hasLightmapUv = mesh != null && mesh.uv2 != null && mesh.uv2.Length > 0;
                bool huge = r.bounds.size.x > 120f || r.bounds.size.z > 120f;
                bool transparent = r.sharedMaterial != null && r.sharedMaterial.renderQueue >= 2450;
                if (transparent) { GameObjectUtility.SetStaticEditorFlags(go, flags & ~StaticEditorFlags.ContributeGI); continue; }
                if (!hasLightmapUv || huge)
                {
                    // no lightmap UVs (generated meshes) or kilometres of ground: lit by the probes instead
                    GameObjectUtility.SetStaticEditorFlags(go, flags | StaticEditorFlags.ContributeGI);
                    r.receiveGI = ReceiveGI.LightProbes;
                }
                else
                {
                    GameObjectUtility.SetStaticEditorFlags(go, flags | StaticEditorFlags.ContributeGI);
                    r.receiveGI = ReceiveGI.Lightmaps;
                    r.scaleInLightmap = Mathf.Clamp(20f / Mathf.Max(1f, r.bounds.size.magnitude), 0.1f, 1f);
                }
            }

            PlaceProbes();
            EditorSceneManager.MarkSceneDirty(EditorSceneManager.GetActiveScene());
        }

        /// <summary>A light-probe grid over every walkable area and the aquarium tank (AreaZones of the scene).</summary>
        static void PlaceProbes()
        {
            var old = GameObject.Find("MindSceneLightProbes");
            if (old != null) Object.DestroyImmediate(old);
            var env = Object.FindAnyObjectByType<EnvironmentManager>();
            var positions = new List<Vector3>();
            var areas = new List<Bounds>();
            if (env != null && env.zones != null)
                foreach (var z in env.zones) areas.Add(new Bounds(z.center, z.size));
            var sharks = Object.FindAnyObjectByType<SharkDirector>();
            if (sharks != null) { var b = new Bounds(); b.SetMinMax(sharks.tankMin, sharks.tankMax); areas.Add(b); }
            var water = Object.FindAnyObjectByType<WaterController>();
            if (water != null && !water.openOcean)
                areas.Add(new Bounds(new Vector3(0f, 0f, 12f), new Vector3(60f, 4f, 24f)));   // the wading area in front of the beach
            if (areas.Count == 0) return;
            foreach (var a in areas)
            {
                float step = Mathf.Clamp(Mathf.Max(a.size.x, a.size.z) / 8f, 1.5f, 6f);
                for (float x = a.min.x; x <= a.max.x + 0.01f; x += step)
                    for (float z = a.min.z; z <= a.max.z + 0.01f; z += step)
                        for (float y = a.min.y + 0.4f; y <= a.max.y + 0.01f; y += Mathf.Max(1.2f, a.size.y / 2f))
                            positions.Add(new Vector3(x, y, z));
            }
            var go = new GameObject("MindSceneLightProbes");
            var group = go.AddComponent<LightProbeGroup>();
            group.probePositions = positions.ToArray();
        }
    }
}
