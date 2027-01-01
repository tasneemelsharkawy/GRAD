using UnityEngine;
using UnityEngine.SceneManagement;

namespace Aquaphobia
{
    /// <summary>
    /// Adds the MindScene integration to any scene with an EnvironmentManager (AquaticCenter) at
    /// runtime, so the generated scenes do not need to be rebuilt and re-running the scene builder cannot lose it:
    /// AquaphobiaEnvironment (settings and session host), the exposure tracker, patient guide, float, edge seat,
    /// atmosphere, gaze targets, pairing panel, EmergencyExit, and XRPlayerRig on the player.
    /// </summary>
    public static class AquaphobiaMindSceneSetup
    {
        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        static void Init()
        {
            SceneManager.sceneLoaded -= OnSceneLoaded;
            SceneManager.sceneLoaded += OnSceneLoaded;
            Setup();
        }

        static void OnSceneLoaded(Scene scene, LoadSceneMode mode) => Setup();

        static void Setup()
        {
            var env = Object.FindAnyObjectByType<EnvironmentManager>();
            if (env == null) return;
            var go = env.gameObject;
            Ensure<AquaphobiaEnvironment>(go);
            Ensure<GazeTargets>(go);
            Ensure<ExposureTracker>(go);
            Ensure<PatientGuide>(go);
            Ensure<FloatAid>(go);
            Ensure<EdgeSeatExperience>(go);
            Ensure<AquaphobiaAtmosphere>(go);
            Ensure<AquaphobiaLook>(go);
            Ensure<TherapistPairingPanel>(go);
            Ensure<EmergencyExit>(go);
            var player = env.player != null ? env.player : Object.FindAnyObjectByType<PlayerController>();
            if (player != null) Ensure<XRPlayerRig>(player.gameObject);
        }

        static void Ensure<T>(GameObject go) where T : Component
        {
            if (go.GetComponent<T>() == null) go.AddComponent<T>();
        }
    }
}
