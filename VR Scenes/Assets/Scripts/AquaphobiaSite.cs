using System;
using UnityEngine;

namespace Aquaphobia
{
    /// <summary>
    /// Describes the place an aquaphobia scene is set in, for the scenes other than the indoor pool (the beach).
    /// The shared aquaphobia code (stages, MindScene adapter, float, gaze targets, atmosphere, look) asks this
    /// component where things are and what the settings are called. When a scene has no site, everything falls back
    /// to the indoor pool (AquaticCenter), so that scene needs no changes.
    ///
    /// The scene builder fills in the fields; nothing here has to be edited by hand.
    /// </summary>
    /// <summary>Which version of the exposure hierarchy a scene uses.</summary>
    public enum StageSet { Pool, Beach, DeepSea, Sharks }

    [DefaultExecutionOrder(-200)]
    [DisallowMultipleComponent]
    public class AquaphobiaSite : MonoBehaviour
    {
        [Serializable]
        public struct Spot
        {
            public StageSpot spot;
            public Vector3 position;
            public float yaw;
        }

        public static AquaphobiaSite Current { get; private set; }

        [Header("Identity")]
        [Tooltip("The backend catalog slug this scene implements.")]
        public string slug = "aquaphobia-sea";
        public string displayName = "Aquaphobia: beach and open sea";
        [Tooltip("Title on the patient's start screen.")]
        public string venueTitle = "The Beach";
        [Tooltip("Words used in messages to the patient: 'the sea', 'the pool', ...")]
        public string waterName = "the sea";
        [Tooltip("Open sky: skybox lighting, no hall echo, sea sounds instead of the indoor room tone.")]
        public bool outdoor = true;
        [Tooltip("The stage list: the pool's (deck, edge and steps), the beach's (waterline and wading) or the deep sea's (swim platform).")]
        public StageSet stageSet = StageSet.Beach;
        [Tooltip("Seated at the edge, the legs hang down over the water (pool, platform) instead of lying on the sand.")]
        public bool legsHang;

        [Tooltip("The MindScene environment id this scene reports (aquaphobia, thalassophobia, squalophobia).")]
        public string environmentId = "aquaphobia";
        [Tooltip("The scene has sharks (catalog settings sharkCount, sharkSize, sharkDistance).")]
        public bool hasSharks;

        [Header("Deep sea")]
        [Tooltip("The scene has an adjustable depth of the sea below (catalog setting seaDepth, metres).")]
        public bool hasSeaDepth;
        public float defaultSeaDepth = 12f;

        [Header("Water")]
        [Tooltip("Water surface relative to WaterController.rimY. The sea has no edge to lower the water from.")]
        public float waterLevelFromRim;

        [Header("Places")]
        public Spot[] spots = Array.Empty<Spot>();
        public Vector3 floatRestPosition;
        public Vector3 floatRestEuler;
        [Tooltip("near, middle, far: where the gaze targets float on the water.")]
        public Vector3[] gazePoints = Array.Empty<Vector3>();
        [Tooltip("Where other swimmers can be heard (x/z min and max). Kept away from the patient by the atmosphere.")]
        public Vector2 activityMin = new Vector2(-30f, 6f);
        public Vector2 activityMax = new Vector2(30f, 40f);

        [Header("Settings keys")]
        [Tooltip("Catalog key -> the aquaphobia setting it drives, e.g. distanceFromWater -> distanceFromPool.")]
        public string[] catalogKeys = { "distanceFromWater", "waveHeight", "beachActivity" };
        public string[] internalKeys = { "distanceFromPool", "waterMovement", "poolActivity" };
        [Tooltip("Pool settings this scene does not have (rejected if sent, not reported).")]
        public string[] excludedKeys = { "waterLevel", "hallEcho" };

        void Awake()
        {
            Current = this;
        }

        void OnDestroy()
        {
            if (Current == this) Current = null;
        }

        public bool TryGetSpot(StageSpot spot, out Vector3 position, out float yaw)
        {
            foreach (var s in spots)
            {
                if (s.spot != spot) continue;
                position = s.position;
                yaw = s.yaw;
                return true;
            }
            position = Vector3.zero;
            yaw = 0f;
            return false;
        }

        /// <summary>The aquaphobia setting a catalog key drives (the key itself when it is not renamed).</summary>
        public string ToInternal(string catalogKey)
        {
            int i = Array.IndexOf(catalogKeys, catalogKey);
            return i >= 0 && i < internalKeys.Length ? internalKeys[i] : catalogKey;
        }

        /// <summary>The catalog key an aquaphobia setting is reported as.</summary>
        public string ToCatalog(string internalKey)
        {
            int i = Array.IndexOf(internalKeys, internalKey);
            return i >= 0 && i < catalogKeys.Length ? catalogKeys[i] : internalKey;
        }

        public bool Excludes(string key) => Array.IndexOf(excludedKeys, key) >= 0;
        /// <summary>A pool key that this scene knows under another name (sending the pool name is an error).</summary>
        public bool IsRenamedAway(string key) => Array.IndexOf(internalKeys, key) >= 0 && Array.IndexOf(catalogKeys, key) < 0;

        /// <summary>Height of the ground under a point (sand, boardwalk, rocks), or fallback when nothing is there.</summary>
        public static float GroundY(Vector3 p, float fallback)
        {
            int mask = ~(1 << 2);
            // from just above the spot (spots are given at about floor height), so a roof above is never found
            var hits = Physics.RaycastAll(new Vector3(p.x, p.y + 1.2f, p.z), Vector3.down, 40f, mask, QueryTriggerInteraction.Ignore);
            float best = float.MaxValue, y = fallback;
            foreach (var h in hits)
            {
                if (h.collider is CharacterController) continue;
                if (h.distance < best) { best = h.distance; y = h.point.y; }
            }
            return y;
        }

        // ---------------------------------------------------------------- helpers for the shared code

        public static string WaterWord => Current != null ? Current.waterName : "the pool";
        public static bool IsOutdoor => Current != null && Current.outdoor;
        public static bool LegsOutstretched => Current != null && !Current.legsHang;
        public static bool HasSeaDepth => Current != null && Current.hasSeaDepth;
        public static bool HasSharks => Current != null && Current.hasSharks;
    }
}
