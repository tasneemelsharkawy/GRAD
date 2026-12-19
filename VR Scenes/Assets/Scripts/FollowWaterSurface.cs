using UnityEngine;

namespace Aquaphobia
{
    /// <summary>
    /// Keeps an object (the floating safety rope) at the current water surface height, so it moves when the
    /// therapist changes the water level. Put this in the Runtime scripts folder, not Editor.
    /// </summary>
    public class FollowWaterSurface : MonoBehaviour
    {
        WaterController water;

        void Start()
        {
            water = WaterController.Instance != null ? WaterController.Instance : FindAnyObjectByType<WaterController>();
        }

        void LateUpdate()
        {
            if (water == null)
            {
                water = WaterController.Instance;
                if (water == null) return;
            }

            Vector3 p = transform.position;
            if (!Mathf.Approximately(p.y, water.SurfaceY))
            {
                p.y = water.SurfaceY;
                transform.position = p;
            }
        }
    }
}