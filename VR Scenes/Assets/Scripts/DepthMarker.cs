using UnityEngine;

namespace Aquaphobia
{
    /// <summary>
    /// Pool-edge depth sign that always shows the real depth at its position for the CURRENT water level.
    /// Keeps signage consistent with the water when the therapist changes the level.
    /// </summary>
    [RequireComponent(typeof(TextMesh))]
    public class DepthMarker : MonoBehaviour
    {
        [Tooltip("World Z along the pool at which depth is measured.")]
        public float worldZ = 8f;

        TextMesh text;
        WaterController water;

        void OnEnable()
        {
            text = GetComponent<TextMesh>();
            water = WaterController.Instance;
            if (water != null) water.LevelChanged += Refresh;
            Refresh();
        }

        void OnDisable()
        {
            if (water != null) water.LevelChanged -= Refresh;
        }

        void Refresh()
        {
            if (water == null) water = WaterController.Instance;
            if (water == null || text == null) return;
            float depth = water.SurfaceY - water.GetFloorProfileY(worldZ);
            text.text = $"{depth:0.0} m";
        }
    }
}
