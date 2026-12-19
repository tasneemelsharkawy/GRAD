using UnityEngine;

namespace Aquaphobia
{
    /// <summary>
    /// The seabed of the deep-sea scene, at the depth the therapist sets (seaDepth). The seabed object (sand,
    /// rocks) moves slowly to the new depth, never jumps, and the water's floor profile follows it, so floating and
    /// diving limits match what is seen. The platform's anchor chain is stretched to reach it.
    /// </summary>
    public class DeepSeaFloor : MonoBehaviour
    {
        [Tooltip("The seabed (sand and rocks). Its local origin is at the seabed's surface.")]
        public Transform seabed;
        [Tooltip("Optional anchor chain: a pivot at the platform with the chain hanging along -Y, 1 m long at scale 1.")]
        public Transform anchorChain;
        [Tooltip("Metres per second the seabed moves when the depth setting changes.")]
        public float changeSpeed = 2f;

        AquaphobiaEnvironment env;
        WaterController water;
        float depth = -1f;

        void Start()
        {
            env = AquaphobiaEnvironment.Instance;
            water = WaterController.Instance;
        }

        void Update()
        {
            if (env == null) env = AquaphobiaEnvironment.Instance;
            if (water == null) water = WaterController.Instance;
            if (env == null || water == null) return;
            float target = Mathf.Clamp(env.Settings.seaDepth, 6f, 60f);
            if (depth < 0f) depth = target;
            if (Mathf.Approximately(depth, target) && seabed != null && Mathf.Abs(seabed.position.y - (water.SurfaceY - depth)) < 0.001f) return;
            depth = Mathf.MoveTowards(depth, target, changeSpeed * Time.deltaTime);
            float y = water.SurfaceY - depth;
            if (seabed != null) seabed.position = new Vector3(seabed.position.x, y, seabed.position.z);
            var profile = water.floorProfile;
            for (int i = 0; i < profile.Length; i++) profile[i].y = y;
            if (anchorChain != null)
            {
                float length = Mathf.Max(0.5f, anchorChain.position.y - y);
                anchorChain.localScale = new Vector3(1f, length, 1f);
            }
        }
    }
}
