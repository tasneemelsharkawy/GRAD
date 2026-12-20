using UnityEngine;

namespace Aquaphobia
{
    /// <summary>
    /// The end of each wave running up the wet sand and sliding back (the swash), along the beach in front of the
    /// patient. A thin sheet that follows the sand (BeachShape) is rebuilt every frame: it rushes up, slows,
    /// thins out and drains back after every breaking wave (WaterController.BreakerArrival: same timing as the
    /// waves in the water shader, so each wave that breaks runs up the sand; bigger waves run further). How far it runs up follows the wave-height setting, but it
    /// always stops short of the dry sand, so stages 1-3 stay dry. At stage 4 (seated at the waterline) it runs over
    /// the patient's feet. Purely visual: it does not count as being in the water.
    /// </summary>
    [RequireComponent(typeof(MeshFilter), typeof(MeshRenderer))]
    public class BeachSwash : MonoBehaviour
    {
        [Tooltip("Half the length of beach covered, centred on x = 0.")]
        public float halfWidth = 60f;
        public int segments = 96;
        public int rows = 10;
        [Tooltip("How far up the sand (metres from the shoreline) the swash runs at the calmest and the liveliest setting.")]
        public float minRunUp = 0.9f;
        public float maxRunUp = 1.8f;
        [Tooltip("Where the sheet starts, metres out in the water (hidden under the surface there).")]
        public float seaEdge = 1.2f;

        Mesh mesh;
        Vector3[] verts;
        Color[] colors;
        float phase, period = 7f, runUp = 1.2f, nextRunUp = 1.2f;
        float seed;

        void Start()
        {
            seed = Random.value * 100f;
            int n = (segments + 1) * (rows + 1);
            verts = new Vector3[n];
            colors = new Color[n];
            var uvs = new Vector2[n];
            for (int r = 0; r <= rows; r++)
                for (int i = 0; i <= segments; i++)
                    uvs[r * (segments + 1) + i] = new Vector2(i / (float)segments, r / (float)rows);
            var tris = new int[segments * rows * 6];
            int t = 0;
            for (int r = 0; r < rows; r++)
                for (int i = 0; i < segments; i++)
                {
                    int a = r * (segments + 1) + i, b = a + segments + 1;
                    tris[t++] = a; tris[t++] = a + 1; tris[t++] = b + 1;
                    tris[t++] = a; tris[t++] = b + 1; tris[t++] = b;
                }
            mesh = new Mesh { name = "Swash" };
            mesh.MarkDynamic();
            mesh.vertices = verts;
            mesh.uv = uvs;
            mesh.colors = colors;
            mesh.triangles = tris;
            float bayOut = 9f * Mathf.Pow(Mathf.Min(1.3f, halfWidth / BeachShape.HeadlandX), 2f) + 4f;   // most the shoreline curves out (ShoreOffset)
            mesh.bounds = new Bounds(new Vector3(0f, 0.3f, bayOut * 0.5f - 1f), new Vector3(halfWidth * 2f + 2f, 2f, 6f + bayOut));
            GetComponent<MeshFilter>().sharedMesh = mesh;
            transform.SetPositionAndRotation(Vector3.zero, Quaternion.identity);
            transform.localScale = Vector3.one;
            var mr = GetComponent<MeshRenderer>();
            mr.shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off;
            mr.receiveShadows = false;
            PickNextWave();
        }

        void PickNextWave()
        {
            var cfg = ExposureConfiguration.Active;
            float movement = cfg != null ? cfg.rippleStrength : 0.3f;
            period = Random.Range(6f, 9f);
            nextRunUp = Mathf.Lerp(minRunUp, maxRunUp, movement) * Random.Range(0.8f, 1.1f);
        }

        // 0 - 0.3: rushes up and slows; 0.3 - 0.45: stands; 0.45 - 1: drains back and thins out
        static void Shape(float phase, out float reach, out float thickness)
        {
            if (phase < 0.3f) { float k = phase / 0.3f; reach = 1f - (1f - k) * (1f - k); thickness = 1f; }
            else if (phase < 0.45f) { reach = 1f; thickness = 1f - (phase - 0.3f) * 1.2f; }
            else { float k = (phase - 0.45f) / 0.55f; reach = 1f - k * k * (3f - 2f * k); thickness = Mathf.Lerp(0.82f, 0f, k); }
        }

        void LateUpdate()
        {
            if (mesh == null) return;
            phase += Time.deltaTime / period;
            if (phase >= 1f) { phase -= 1f; runUp = nextRunUp; PickNextWave(); }

            Shape(phase, out float reach, out float thickness);

            float time = Time.time;
            var water = WaterController.Instance;
            bool synced = water != null && water.HasBreakers;
            float movement = ExposureConfiguration.Active != null ? ExposureConfiguration.Active.rippleStrength : 0.3f;
            for (int i = 0; i <= segments; i++)
            {
                float x = -halfWidth + 2f * halfWidth * i / segments;
                float runUp = this.runUp;
                if (synced)
                {
                    // this column's wave: when its crest reached the shoreline and how big it was
                    water.BreakerArrival(x, out float ph, out float size);
                    runUp = Mathf.Min(maxRunUp, Mathf.Lerp(minRunUp, maxRunUp, movement) * size);
                    Shape(ph, out reach, out thickness);
                }
                // a ragged front edge that changes from wave to wave
                float wobble = (Mathf.PerlinNoise(x * 0.07f + seed, Mathf.Floor(time / 7f) * 3.1f) - 0.5f) * 0.9f
                               + Mathf.Sin(x * 0.35f + seed) * 0.12f;
                float frontZ = Mathf.Lerp(seaEdge, -(runUp + wobble), reach);
                float fade = 1f - Mathf.SmoothStep(0.75f, 1f, Mathf.Abs(x) / halfWidth);   // soft ends of the sheet
                float shore = BeachShape.ShoreOffset(x);   // the waterline curves along the bay
                for (int r = 0; r <= rows; r++)
                {
                    float v = r / (float)rows;
                    float z = shore + Mathf.Lerp(frontZ, seaEdge, v);
                    int k = r * (segments + 1) + i;
                    verts[k] = new Vector3(x, BeachShape.HeightAt(x, z) + 0.012f + v * 0.01f, z);
                    colors[k] = new Color(1f, 1f, 1f, thickness * fade);
                }
            }
            mesh.vertices = verts;
            mesh.colors = colors;
        }
    }
}
