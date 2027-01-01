using System.Collections.Generic;
using System.IO;
using System.Reflection;
using Aquaphobia;
using NUnit.Framework;
using UnityEditor.SceneManagement;
using UnityEngine;

namespace MindScene.Tests
{
    /// <summary>
    /// What the website offers (scenes, settings, telemetry names), as exported by the backend into
    /// scene-contract.json. Never edit that file: change Backend/src/scenes and run "npm run contract:write" there.
    /// A backend test fails when the export is out of date.
    /// </summary>
    static class Contract
    {
        const string FilePath = "Assets/Editor/MindSceneTests/scene-contract.json";
        const string SceneFolder = "Assets/Aquaphobia/Scenes/";

        static Dictionary<string, object> file;
        static Dictionary<string, object> Content => file ?? (file = MiniJson.ParseObject(File.ReadAllText(FilePath)));

        public static IEnumerable<string> TelemetryTypes()
        {
            foreach (var t in MiniJson.Arr(Content, "telemetryTypes")) yield return (string)t;
        }

        /// <summary>The scenes a session can use. The unity name comes from the export, like SceneRegistry's.</summary>
        public static IEnumerable<string> SceneSlugs()
        {
            foreach (var s in MiniJson.Arr(Content, "scenes")) yield return MiniJson.Str((Dictionary<string, object>)s, "slug");
        }

        public static List<Dictionary<string, object>> Parameters(string slug)
        {
            var list = new List<Dictionary<string, object>>();
            foreach (var o in MiniJson.Arr(Content, "scenes"))
            {
                var s = (Dictionary<string, object>)o;
                if (MiniJson.Str(s, "slug") != slug) continue;
                foreach (var p in MiniJson.Arr(s, "parameters")) list.Add((Dictionary<string, object>)p);
            }
            return list;
        }

        /// <summary>
        /// Opens the real scene, so its own settings are tested, and returns its therapy environment. In edit mode
        /// Awake and Start don't run, so the site is made current here and nothing touches the configuration assets.
        /// </summary>
        public static AquaphobiaEnvironment Open(string slug)
        {
            Assert.IsTrue(SceneNames.TryGetValue(slug, out string scene), $"No Unity scene is known for \"{slug}\". Add it here and in SceneRegistry.");
            EditorSceneManager.OpenScene(SceneFolder + scene + ".unity", OpenSceneMode.Single);
            SetStatic(typeof(AquaphobiaSite), "Current", Object.FindAnyObjectByType<AquaphobiaSite>());
            ExposureConfiguration.Active = null;
            var env = Object.FindAnyObjectByType<AquaphobiaEnvironment>();
            // the component may be added at run time (AquaphobiaMindSceneSetup), then the scene has none yet
            if (env == null) env = new GameObject("Environment under test").AddComponent<AquaphobiaEnvironment>();
            Assert.AreEqual(slug, env.SceneSlug, "The open scene says it implements another catalog scene.");
            return env;
        }

        public static void Close()
        {
            SetStatic(typeof(AquaphobiaSite), "Current", null);
            // leaves the scene without saving it
            EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
        }

        static readonly Dictionary<string, string> SceneNames = new Dictionary<string, string>
        {
            { "aquaphobia-poolside", "AquaticCenter" },
            { "aquaphobia-sea", "Beach" },
            { "thalassophobia-deep-sea", "DeepSea" },
            { "squalophobia-sharks", "Sharks" },
        };

        static void SetStatic(System.Type type, string property, object value) =>
            type.GetProperty(property, BindingFlags.Public | BindingFlags.Static).GetSetMethod(true).Invoke(null, new[] { value });

        public static void Set(object target, string property, object value) =>
            target.GetType().GetProperty(property, BindingFlags.Public | BindingFlags.Instance).GetSetMethod(true).Invoke(target, new[] { value });

        public static Dictionary<string, object> Config(ITherapyEnvironment env)
        {
            var config = new Dictionary<string, object>();
            env.FillConfig(config);
            return config;
        }
    }
}
