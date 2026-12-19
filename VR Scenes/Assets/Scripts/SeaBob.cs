using UnityEngine;

namespace Aquaphobia
{
    /// <summary>
    /// Makes a floating object (a buoy, a boat) ride the sea swell: it rises and falls with the visible surface and
    /// tilts with its slope. heightOffset is where the object sits relative to the water surface.
    /// </summary>
    public class SeaBob : MonoBehaviour
    {
        public float heightOffset;
        [Tooltip("Half the object's length, for how much it pitches and rolls on the waves.")]
        public float halfLength = 1f;

        WaterController water;
        Quaternion baseRotation;

        void Start()
        {
            water = WaterController.Instance != null ? WaterController.Instance : FindAnyObjectByType<WaterController>();
            baseRotation = transform.rotation;
        }

        void LateUpdate()
        {
            if (water == null) return;
            Vector3 p = transform.position;
            float h = water.SwellAt(p.x, p.z);
            p.y = water.SurfaceY + h + heightOffset;
            transform.position = p;
            Vector3 fwd = baseRotation * Vector3.forward, right = baseRotation * Vector3.right;
            float pitch = water.SwellAt(p.x + fwd.x * halfLength, p.z + fwd.z * halfLength) - water.SwellAt(p.x - fwd.x * halfLength, p.z - fwd.z * halfLength);
            float roll = water.SwellAt(p.x + right.x * halfLength, p.z + right.z * halfLength) - water.SwellAt(p.x - right.x * halfLength, p.z - right.z * halfLength);
            float l = Mathf.Max(0.2f, halfLength * 2f);
            transform.rotation = Quaternion.AngleAxis(-Mathf.Atan2(pitch, l) * Mathf.Rad2Deg, right)
                                 * Quaternion.AngleAxis(Mathf.Atan2(roll, l) * Mathf.Rad2Deg, fwd) * baseRotation;
        }
    }
}
