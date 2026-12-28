using UnityEngine;

namespace MindWell
{
    /// <summary>
    /// Creates the app-wide MindWell services once, before the first scene loads: the command router and the
    /// link to the MindWell website, GradLink (both survive scene changes). Scene-specific adapters register themselves with the router.
    /// </summary>
    public static class MindWellBootstrap
    {
        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.BeforeSceneLoad)]
        static void CreateServices()
        {
            if (SessionCommandRouter.Instance != null) return;
            LocalRecords.DeleteOld(Application.persistentDataPath, System.DateTime.UtcNow);
            var go = new GameObject("MindWell Services");
            go.AddComponent<SessionCommandRouter>();
            go.AddComponent<GradLink>();
            ScreenFader.Ensure().transform.SetParent(go.transform, false);
        }
    }
}
