using System.Collections.Generic;
using UnityEngine;

namespace MindScene
{
    /// <summary>
    /// Which Unity scene implements which backend catalog slug (GRAD Backend/src/scenes/catalog.ts). When the
    /// therapist's session uses a scene that is not the one open, GradLink loads the right one from here (only before
    /// the exposure has started). Add a line when a new scene is added to the catalog and to the build.
    /// </summary>
    public static class SceneRegistry
    {
        static readonly Dictionary<string, string> Scenes = new Dictionary<string, string>
        {
            { "aquaphobia-poolside", "AquaticCenter" },
            { "aquaphobia-sea", "Beach" },
            { "thalassophobia-deep-sea", "DeepSea" },
            { "squalophobia-sharks", "Sharks" },
        };

        /// <summary>The Unity scene for a catalog slug, if it is part of this build.</summary>
        public static bool TryGetScene(string slug, out string sceneName)
        {
            sceneName = null;
            if (string.IsNullOrEmpty(slug) || !Scenes.TryGetValue(slug, out string name)) return false;
            if (!Application.CanStreamedLevelBeLoaded(name)) return false;
            sceneName = name;
            return true;
        }
    }
}
