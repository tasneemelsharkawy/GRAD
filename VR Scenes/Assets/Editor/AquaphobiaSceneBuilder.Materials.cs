
using System.Collections.Generic;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;

namespace Aquaphobia.EditorTools
{
    public static partial class AquaphobiaSceneBuilder
    {
        static class M
        {
            public static Material PoolTile, LaneLine, CopingStone, Water, Metal, WallTileAccent, Drain, Chrome;
            public static Material GlassTinted, DoorPanel, SignBlue, RopeWhite, FloatRed, PoolLightGlow;
            public static Material Wood, PotTerracotta, WoodDark, PlantGreen, White, RedPlastic;

            // Unity's built-in physics material type is PhysicMaterial.
            public static PhysicsMaterial PoolPhysics;
        }

        public const string ScenePath = "Assets/Aquaphobia/Scenes/AquaticCenter.unity";
        public const string ConfigFolder = "Assets/Aquaphobia/Configurations";
        const string WaterAlbedoPath = "Assets/Aquaphobia/Generated/PoolWater_Albedo_4K.png";
        const int IgnoreRaycastLayer = 2;

        static Vector2[] PoolProfile()
        {
            float poolLength = PoolMax.y - PoolMin.y;
            return new[]
            {
                new Vector2(PoolMin.y, -1.35f),
                new Vector2(PoolMin.y + poolLength * 0.4f, -1.35f),
                new Vector2(PoolMin.y + poolLength * 0.8f, -5f),
                new Vector2(PoolMax.y, -5f)
            };
        }

        static Transform sRoot;
        static readonly List<Light> sRoomLights = new List<Light>();
        static readonly List<Light> sPoolLights = new List<Light>();
        static Light sSun;

        [MenuItem("Aquaphobia/Build Aquatic Center Scene", priority = 0)]
        public static void BuildFromMenu()
        {
            if (!EditorUtility.DisplayDialog(
                "Build Aquatic Center",
                "This creates a new scene at\n" + ScenePath +
                "\nand regenerates Assets/AquaphobiaGenerated.\n\n" +
                "Your configuration assets in " + ConfigFolder +
                " are kept.\n\nThe currently open scene will be replaced.",
                "Build", "Cancel"))
                return;

            if (!EditorSceneManager.SaveCurrentModifiedScenesIfUserWantsTo())
                return;

            Build();
        }

        [MenuItem("Aquaphobia/Select Active Exposure Configuration", priority = 20)]
        public static void SelectActiveConfiguration()
        {
#if UNITY_2023_1_OR_NEWER
            var env = Object.FindAnyObjectByType<EnvironmentManager>();
#else
            var env = Object.FindObjectOfType<EnvironmentManager>();
#endif
            // In Play Mode env.configuration is the runtime copy (edits apply live but are not saved to the asset).
            if (Application.isPlaying && ExposureConfiguration.Active != null)
            {
                Selection.activeObject = ExposureConfiguration.Active;
            }
            else if (env != null && env.configuration != null)
            {
                Selection.activeObject = env.configuration;
                EditorGUIUtility.PingObject(env.configuration);
            }
            else
            {
                Debug.LogWarning("Aquaphobia: no EnvironmentManager with a configuration in the open scene.");
            }
        }

        public static void Build()
        {
            try
            {
                Progress("Checking project", 0.02f);

                if (Shader.Find("Aquaphobia/AquaWater") == null)
                {
                    EditorUtility.DisplayDialog(
                        "Aquatic Center",
                        "Shader 'Aquaphobia/AquaWater' was not found. Make sure AquaWater.shader is in the project and compiled without errors.",
                        "OK");
                    return;
                }

                PrepareProject();

                // WARNING: this resets the generated-assets folder.
                // Keep any manually-created assets outside Assets/AquaphobiaGenerated.
                BuilderAssets.ResetGenerated();

                EnsureFolders();
                BuilderAssets.EnsureFolder("Assets/Aquaphobia/Scenes");
                BuilderAssets.EnsureFolder(ConfigFolder);

                var scene = EditorSceneManager.NewScene(
                    NewSceneSetup.EmptyScene,
                    NewSceneMode.Single);

                sRoomLights.Clear();
                sPoolLights.Clear();
                sSun = null;

                sRoot = new GameObject("AquaticCenter").transform;

                Progress("Generating materials", 0.08f);
                CreateMaterials();

                Progress("Creating prefabs", 0.18f);
                CreatePrefabs();

                Progress("Building exterior and reception", 0.30f);
                BuildExterior(sRoot);
                BuildReception(sRoot);

                Progress("Building changing room corridor", 0.42f);
                BuildCorridor(sRoot);

                Progress("Building pool hall", 0.54f);
                BuildPoolHall(sRoot);

                Progress("Building pool and water", 0.68f);
                var pool = BuildPool(sRoot);

                BuildProps(sRoot);
                BuildBunting(sRoot);

                Progress("Lighting and post-processing", 0.80f);
                var env = BuildLightingAndVolumes();

                Progress("Player, managers and UI", 0.90f);
                BuildSystems(pool, env);

                Progress("Materials, equipment and plants", 0.94f);
                PoolUpgrade.Apply(sRoot);

                Progress("Saving", 0.97f);
                EditorSceneManager.SaveScene(scene, ScenePath);

                // the pool comes first; the other scenes stay in the build (this used to drop them)
                var scenes = new List<EditorBuildSettingsScene> { new EditorBuildSettingsScene(ScenePath, true) };
                foreach (var s in EditorBuildSettings.scenes)
                    if (s.path != ScenePath) scenes.Add(s);
                EditorBuildSettings.scenes = scenes.ToArray();

                AssetDatabase.SaveAssets();
                AssetDatabase.Refresh();

                Debug.Log(
                    "Aquaphobia: aquatic centre built and saved to " + ScenePath +
                    ". Press Play. Therapist settings: select an asset in " +
                    ConfigFolder + " and assign it to EnvironmentManager.");

                EditorUtility.DisplayDialog(
                    "Aquatic Center",
                    "Scene built:\n" + ScenePath +
                    "\n\nPress Play to try it.\nRun Aquaphobia > Validate Scene for a performance and consistency report.",
                    "OK");
            }
            finally
            {
                EditorUtility.ClearProgressBar();
            }
        }

        static void Progress(string text, float t)
        {
            EditorUtility.DisplayProgressBar("Aquatic Center", text, t);
        }

        // URP project settings
        static void PrepareProject()
        {
            if (PlayerSettings.colorSpace != ColorSpace.Linear)
            {
                PlayerSettings.colorSpace = ColorSpace.Linear;
                Debug.Log("Aquaphobia: colour space set to Linear.");
            }

            var rp = GraphicsSettings.currentRenderPipeline;

            if (rp == null)
            {
                Debug.LogWarning(
                    "Aquaphobia: no Scriptable Render Pipeline asset is active. " +
                    "Assign your URP asset in Project Settings > Graphics and Quality, then run the builder again.");
                return;
            }

            var so = new SerializedObject(rp);

            SetBool(so, "m_RequireDepthTexture", true);
            SetBool(so, "m_RequireOpaqueTexture", true);
            SetInt(so, "m_OpaqueDownsampling", 0);
            SetBool(so, "m_SupportsHDR", true);
            SetFloat(so, "m_ShadowDistance", 70f);
            SetInt(so, "m_MainLightShadowmapResolution", 2048);
            SetInt(so, "m_MSAA", 4);

            // Do not force m_RenderingMode to Forward+.
            // The serialized enum values can vary between URP versions.
            so.ApplyModifiedPropertiesWithoutUndo();
            EditorUtility.SetDirty(rp);
            AssetDatabase.SaveAssets();
        }

        static void SetBool(SerializedObject so, string name, bool value)
        {
            var p = so.FindProperty(name);

            if (p != null && p.propertyType == SerializedPropertyType.Boolean)
                p.boolValue = value;
            else
                Debug.LogWarning("Aquaphobia: URP asset has no bool property '" + name + "'.");
        }

        static void SetInt(SerializedObject so, string name, int value)
        {
            var p = so.FindProperty(name);

            if (p != null &&
                (p.propertyType == SerializedPropertyType.Integer ||
                 p.propertyType == SerializedPropertyType.Enum))
                p.intValue = value;
        }

        static void SetFloat(SerializedObject so, string name, float value)
        {
            var p = so.FindProperty(name);

            if (p != null && p.propertyType == SerializedPropertyType.Float)
                p.floatValue = value;
        }

        // General helpers
        static GameObject Box(
            Transform parent, string name, Vector3 center, Vector3 size,
            Material mat, bool collider = true, bool isStatic = true,
            bool castShadows = true)
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent, false);
            go.transform.localPosition = center;
            go.AddComponent<MeshFilter>().sharedMesh = BuilderAssets.Box(size);

            var mr = go.AddComponent<MeshRenderer>();
            mr.sharedMaterial = mat;

            if (!castShadows)
                mr.shadowCastingMode = ShadowCastingMode.Off;

            if (collider)
            {
                var bc = go.AddComponent<BoxCollider>();
                bc.center = Vector3.zero;
                bc.size = size;
            }

            go.isStatic = isStatic;
            return go;
        }

        static GameObject Prim(
            PrimitiveType type, Transform parent, string name, Vector3 pos,
            Vector3 scale, Material mat, bool collider = false,
            bool isStatic = true)
        {
            var go = GameObject.CreatePrimitive(type);
            go.name = name;
            go.transform.SetParent(parent, false);
            go.transform.localPosition = pos;
            go.transform.localScale = scale;
            go.GetComponent<MeshRenderer>().sharedMaterial = mat;

            if (!collider)
                Object.DestroyImmediate(go.GetComponent<Collider>());

            go.isStatic = isStatic;
            return go;
        }

        static GameObject Empty(
            Transform parent, string name, Vector3 pos, Vector3 euler)
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent, false);
            go.transform.localPosition = pos;
            go.transform.localEulerAngles = euler;
            return go;
        }

        static Font sFontCache;

        static Font BuiltinFont
        {
            get
            {
                if (sFontCache == null)
                    sFontCache = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");

                return sFontCache;
            }
        }

        static GameObject Text3D(
            Transform parent, string text, Vector3 pos, Vector3 euler,
            float characterSize, Color color,
            TextAnchor anchor = TextAnchor.MiddleCenter)
        {
            var go = new GameObject("Text");
            go.transform.SetParent(parent, false);
            go.transform.localPosition = pos;
            go.transform.localEulerAngles = euler;

            var tm = go.AddComponent<TextMesh>();
            tm.font = BuiltinFont;
            tm.text = text;
            tm.fontSize = 100;
            tm.characterSize = characterSize;
            tm.anchor = anchor;
            tm.alignment = anchor == TextAnchor.MiddleLeft
                ? TextAlignment.Left : TextAlignment.Center;
            tm.color = color;

            var mr = go.GetComponent<MeshRenderer>();
            mr.sharedMaterial = BuiltinFont.material;
            mr.shadowCastingMode = ShadowCastingMode.Off;
            mr.receiveShadows = false;

            return go;
        }

        static Light MakeLight(
            Transform parent, string name, LightType type, Vector3 pos,
            Vector3 euler, Color color, float intensity, float range,
            float spotAngle = 90f)
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent, false);
            go.transform.localPosition = pos;
            go.transform.localEulerAngles = euler;

            var l = go.AddComponent<Light>();
            l.type = type;
            l.color = color;
            l.intensity = intensity;
            l.range = range;

            if (type == LightType.Spot)
                l.spotAngle = spotAngle;

            l.shadows = LightShadows.None;
            return l;
        }

        static string PrefabPath(string name)
        {
            return BuilderAssets.Root + "/Prefabs/" + name + ".prefab";
        }

        static GameObject SavePrefab(GameObject go, string name)
        {
            PrefabUtility.SaveAsPrefabAssetAndConnect(
                go, PrefabPath(name), InteractionMode.AutomatedAction);
            return go;
        }

        static GameObject Spawn(
            string prefabName, Transform parent, Vector3 pos, float yaw)
        {
            var asset = AssetDatabase.LoadAssetAtPath<GameObject>(
                PrefabPath(prefabName));

            if (asset == null)
            {
                Debug.LogError("Aquaphobia: prefab not found: " + PrefabPath(prefabName));
                return null;
            }

            var inst = (GameObject)PrefabUtility.InstantiatePrefab(asset);

            if (inst == null)
            {
                Debug.LogError("Aquaphobia: failed to instantiate prefab: " + prefabName);
                return null;
            }

            inst.transform.SetParent(parent, false);
            inst.transform.localPosition = pos;
            inst.transform.localEulerAngles = new Vector3(0f, yaw, 0f);
            return inst;
        }

        static void WallZOpen(
            Transform p, string n, float z, float x0, float x1, float h,
            float o0, float o1, float oh, Material m)
        {
            Box(p, n + "_L",
                new Vector3((x0 + o0) * 0.5f, h * 0.5f, z),
                new Vector3(o0 - x0, h, WallT), m);

            Box(p, n + "_R",
                new Vector3((o1 + x1) * 0.5f, h * 0.5f, z),
                new Vector3(x1 - o1, h, WallT), m);

            Box(p, n + "_Lintel",
                new Vector3((o0 + o1) * 0.5f, (oh + h) * 0.5f, z),
                new Vector3(o1 - o0, h - oh, WallT), m);
        }

        static float FloorYAt(Vector2[] prof, float z)
        {
            if (z <= prof[0].x)
                return prof[0].y;

            for (int i = 1; i < prof.Length; i++)
            {
                if (z <= prof[i].x)
                {
                    float t = Mathf.InverseLerp(
                        prof[i - 1].x, prof[i].x, z);

                    return Mathf.Lerp(prof[i - 1].y, prof[i].y, t);
                }
            }

            return prof[prof.Length - 1].y;
        }

        // Exposure configuration presets
        static ExposureConfiguration MakeConfig(
            string file, string scenarioName, string description,
            System.Action<ExposureConfiguration> setup)
        {
            string path = ConfigFolder + "/" + file + ".asset";
            var existing = AssetDatabase.LoadAssetAtPath<ExposureConfiguration>(path);

            if (existing != null)
                return existing;

            var c = ScriptableObject.CreateInstance<ExposureConfiguration>();
            c.scenarioName = scenarioName;
            c.scenarioDescription = description;
            setup(c);
            AssetDatabase.CreateAsset(c, path);
            return c;
        }

        static ExposureConfiguration CreateConfigurations()
        {
            MakeConfig("Config_Poolside_Distant", "Poolside, at a distance",
                "Walk through the centre and view the pool from a set distance. No water entry.",
                c =>
                {
                    c.minDistanceFromWater = 4f;
                    c.allowWaterEntry = false;
                    c.startLocation = StartLocation.Reception;
                    c.scenarioDurationMinutes = 10f;
                });

            var reference = MakeConfig("Config_Reference_InWater", "Pool, shallow end",
                "Start standing in 1.2 m of clear water with the pool and entry steps in view.",
                c =>
                {
                    c.startLocation = StartLocation.ShallowWater;
                    c.waterLevelFromRim = -0.15f;
                    c.allowWaterEntry = true;
                    c.maxWadingDepth = 1.5f;
                    c.allowSwimming = false;
                    c.minDistanceFromWater = 0f;
                    c.waterClarity = 0.75f;
                    c.surfaceReflectivity = 0.3f;
                    c.rippleStrength = 0.15f;
                    c.underwaterVisibilityDistance = 18f;
                    c.immersionMode = CameraImmersionMode.AllowSubmergedView;
                });

            MakeConfig("Config_Poolside_Edge", "Poolside, up to the edge",
                "Free movement on the deck, including standing at the water's edge. No water entry.",
                c =>
                {
                    c.minDistanceFromWater = 0f;
                    c.allowWaterEntry = false;
                    c.startLocation = StartLocation.PoolEdge;
                    c.scenarioDurationMinutes = 10f;
                });

            MakeConfig("Config_Shallow_Wading", "Optional shallow wading",
                "The participant may open the pool steps and wade in up to a limited depth.",
                c =>
                {
                    c.allowWaterEntry = true;
                    // "up to 0.5 m": the second step stands at 0.53 m depth, so 0.55 lets the patient reach it
                    c.maxWadingDepth = 0.55f;
                    c.minDistanceFromWater = 0f;
                    c.waterLevelFromRim = -0.15f;
                    c.startLocation = StartLocation.PoolSteps;
                    c.scenarioDurationMinutes = 10f;
                });

            MakeConfig("Config_Optional_Underwater_View", "Optional underwater view",
                "Wading up to about chest depth. The participant may choose to lower the view below the surface (hold Ctrl or C).",
                c =>
                {
                    c.allowWaterEntry = true;
                    c.maxWadingDepth = 1.2f;
                    c.waterLevelFromRim = -0.1f;
                    c.immersionMode = CameraImmersionMode.AllowSubmergedView;
                    c.startLocation = StartLocation.PoolSteps;
                    c.scenarioDurationMinutes = 10f;
                });

            MakeConfig("Config_Low_Visibility", "Low-visibility water",
                "Murky, slightly rippled water seen from a distance. No water entry.",
                c =>
                {
                    c.waterClarity = 0.25f;
                    c.rippleStrength = 0.5f;
                    c.surfaceReflectivity = 0.3f;
                    c.minDistanceFromWater = 2f;
                    c.allowWaterEntry = false;
                    c.startLocation = StartLocation.PoolHallEntrance;
                });

            MakeConfig("Config_Silent_Poolside", "Poolside without sound",
                "Environmental sounds off, for people for whom water sounds are the difficult part.",
                c =>
                {
                    c.environmentalSoundsEnabled = false;
                    c.minDistanceFromWater = 3f;
                    c.allowWaterEntry = false;
                    c.startLocation = StartLocation.PoolHallEntrance;
                });

            MakeConfig("Config_Swimming", "Swimming",
                "Water entry through the steps, wading, and free swimming in the deep water. The participant decides when to dive.",
                c =>
                {
                    c.allowWaterEntry = true;
                    c.allowSwimming = true;
                    c.minDistanceFromWater = 0f;
                    c.waterLevelFromRim = -0.15f;
                    c.immersionMode = CameraImmersionMode.AllowSubmergedView;
                    c.startLocation = StartLocation.PoolSteps;
                    c.scenarioDurationMinutes = 10f;
                });

            AssetDatabase.SaveAssets();
            return reference;
        }
    }
}
