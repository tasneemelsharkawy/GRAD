using UnityEngine;

namespace Aquaphobia
{
    /// <summary>
    /// A procedural shark (no model files): a streamlined body lofted from elliptical sections, with dorsal,
    /// pectoral, pelvic, anal and tail fins, darker on top and pale underneath. The body is 1 m long along +Z (nose
    /// at +Z); SharkDirector scales and moves it. Swimming is a side-to-side wave that grows toward the tail,
    /// applied to the mesh each frame (about 500 vertices), faster when the shark swims faster.
    /// </summary>
    [RequireComponent(typeof(MeshFilter), typeof(MeshRenderer))]
    public class SharkBody : MonoBehaviour
    {
        [Tooltip("Tail beats per second at cruising speed.")]
        public float beatRate = 0.9f;
        [Tooltip("Side-to-side tail movement (fraction of the body length).")]
        public float beatAmplitude = 0.07f;

        /// <summary>Set by SharkDirector: 1 = cruising, higher = faster beats.</summary>
        public float Effort { get; set; } = 1f;

        Mesh mesh;
        Vector3[] baseVerts, verts;
        float phase;
        static Texture2D skin;

        void Awake()
        {
            mesh = BuildMesh();
            baseVerts = mesh.vertices;
            verts = new Vector3[baseVerts.Length];
            GetComponent<MeshFilter>().sharedMesh = mesh;
            phase = Random.value * 6.3f;
        }

        void Update()
        {
            phase += Time.deltaTime * beatRate * Mathf.Lerp(1f, 2.2f, Mathf.Clamp01(Effort - 1f)) * Mathf.PI * 2f;
            for (int i = 0; i < baseVerts.Length; i++)
            {
                var v = baseVerts[i];
                float fromNose = 0.5f - v.z;                         // 0 at the nose, 1 at the tail
                float weight = fromNose * fromNose;
                v.x += Mathf.Sin(phase - fromNose * 4.2f) * beatAmplitude * weight;
                verts[i] = v;
            }
            mesh.vertices = verts;
        }

        /// <summary>Countershading: pale belly (v = 0) to a grey-blue back (v = 1).</summary>
        public static Texture2D Skin()
        {
            if (skin != null) return skin;
            skin = new Texture2D(4, 64, TextureFormat.RGBA32, false) { name = "SharkSkin", wrapMode = TextureWrapMode.Clamp };
            var belly = new Color(0.74f, 0.75f, 0.74f);
            var side = new Color(0.40f, 0.45f, 0.50f);
            var back = new Color(0.22f, 0.27f, 0.32f);
            for (int y = 0; y < 64; y++)
            {
                float v = y / 63f;
                Color c = v < 0.42f ? belly : v < 0.55f ? Color.Lerp(belly, side, (v - 0.42f) / 0.13f) : Color.Lerp(side, back, (v - 0.55f) / 0.45f);
                for (int x = 0; x < 4; x++) skin.SetPixel(x, y, c);
            }
            skin.Apply();
            return skin;
        }

        // ---------------------------------------------------------------- mesh

        static Mesh BuildMesh()
        {
            const int rings = 26, sides = 14;
            var v = new System.Collections.Generic.List<Vector3>();
            var uv = new System.Collections.Generic.List<Vector2>();
            var t = new System.Collections.Generic.List<int>();

            // body: z from +0.5 (nose) to -0.5 (tail base); radius peaks a third of the way back
            for (int r = 0; r <= rings; r++)
            {
                float s = r / (float)rings;                          // 0 nose .. 1 tail
                float z = 0.5f - s * 0.86f;                          // the tail fin carries on past the body
                float radius = 0.072f * Mathf.Pow(Mathf.Sin(Mathf.PI * Mathf.Pow(Mathf.Clamp01(s), 0.55f)), 1.05f) + 0.003f;   // slim, pointed snout
                if (s > 0.85f) radius = Mathf.Lerp(radius, 0.012f, (s - 0.85f) / 0.15f);
                float yShift = -0.012f * Mathf.Sin(Mathf.PI * s);    // the snout sits a little low
                for (int k = 0; k <= sides; k++)
                {
                    float a = k / (float)sides * Mathf.PI * 2f;      // 0 = belly
                    float x = Mathf.Sin(a) * radius;
                    float y = -Mathf.Cos(a) * radius * 1.12f;
                    if (y < 0f) y *= 0.82f;                          // flatter belly
                    v.Add(new Vector3(x, y + yShift, z));
                    uv.Add(new Vector2(s, 0.5f - 0.5f * Mathf.Cos(a)));
                }
            }
            for (int r = 0; r < rings; r++)
                for (int k = 0; k < sides; k++)
                {
                    int a = r * (sides + 1) + k, b = a + sides + 1;
                    t.AddRange(new[] { a, b, a + 1, a + 1, b, b + 1 });   // clockwise seen from outside
                }
            // close the snout
            int tip = v.Count;
            v.Add(new Vector3(0f, -0.006f, 0.52f));
            uv.Add(new Vector2(0f, 0.6f));
            for (int k = 0; k < sides; k++) t.AddRange(new[] { tip, k, k + 1 });

            // fins: (root front, root back, tip) in body space, double-sided, coloured like the back
            void Fin(Vector3 a, Vector3 b, Vector3 c, float shade)
            {
                int i = v.Count;
                for (int copy = 0; copy < 2; copy++)
                {
                    v.Add(a); v.Add(b); v.Add(c);
                    uv.Add(new Vector2(0.5f, shade)); uv.Add(new Vector2(0.5f, shade)); uv.Add(new Vector2(0.5f, shade));
                }
                t.AddRange(new[] { i, i + 1, i + 2, i + 3, i + 5, i + 4 });
            }
            Fin(new Vector3(0f, 0.072f, 0.12f), new Vector3(0f, 0.06f, -0.05f), new Vector3(0f, 0.23f, -0.09f), 0.95f);      // first dorsal: tall, swept back
            Fin(new Vector3(0f, 0.035f, -0.28f), new Vector3(0f, 0.03f, -0.33f), new Vector3(0f, 0.075f, -0.35f), 0.95f);    // second dorsal
            Fin(new Vector3(0.05f, -0.04f, 0.18f), new Vector3(0.045f, -0.05f, 0.05f), new Vector3(0.29f, -0.14f, -0.06f), 0.8f);   // pectoral R: long, wing-like
            Fin(new Vector3(-0.05f, -0.04f, 0.18f), new Vector3(-0.045f, -0.05f, 0.05f), new Vector3(-0.29f, -0.14f, -0.06f), 0.8f); // pectoral L
            Fin(new Vector3(0.03f, -0.05f, -0.16f), new Vector3(0.025f, -0.04f, -0.22f), new Vector3(0.07f, -0.09f, -0.24f), 0.7f);  // pelvic R
            Fin(new Vector3(-0.03f, -0.05f, -0.16f), new Vector3(-0.025f, -0.04f, -0.22f), new Vector3(-0.07f, -0.09f, -0.24f), 0.7f); // pelvic L
            Fin(new Vector3(0f, -0.03f, -0.27f), new Vector3(0f, -0.025f, -0.32f), new Vector3(0f, -0.07f, -0.33f), 0.7f);   // anal
            // tail: a tall upper lobe and a shorter lower lobe
            Fin(new Vector3(0f, 0.012f, -0.34f), new Vector3(0f, 0.0f, -0.40f), new Vector3(0f, 0.24f, -0.53f), 0.9f);   // tall crescent upper lobe
            Fin(new Vector3(0f, -0.005f, -0.35f), new Vector3(0f, 0.0f, -0.40f), new Vector3(0f, -0.15f, -0.47f), 0.85f);

            var m = new Mesh { name = "Shark" };
            m.SetVertices(v);
            m.SetUVs(0, uv);
            m.SetTriangles(t, 0);
            m.RecalculateNormals();
            m.RecalculateBounds();
            var bounds = m.bounds;
            bounds.Expand(0.2f);   // room for the tail beat
            m.bounds = bounds;
            m.MarkDynamic();
            return m;
        }
    }
}
