using UnityEngine;

namespace MindScene
{
    /// <summary>
    /// Creates the app-wide MindScene services once, before the first scene loads: the command router and the
    /// link to the MindScene website, GradLink (both survive scene changes). Scene-specific adapters register themselves with the router.
    /// </summary>
    public static class MindSceneBootstrap
    {
        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.BeforeSceneLoad)]
        static void CreateServices()
        {
            if (SessionCommandRouter.Instance != null) return;
            LocalRecords.DeleteOld(Application.persistentDataPath, System.DateTime.UtcNow);
            var go = new GameObject("MindScene Services");
            go.AddComponent<SessionCommandRouter>();
            go.AddComponent<GradLink>();
            ScreenFader.Ensure().transform.SetParent(go.transform, false);
        }
    }
}
