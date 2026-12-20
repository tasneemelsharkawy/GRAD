using System.Collections.Generic;
using UnityEngine;

namespace Aquaphobia.EditorTools
{
    /// <summary>
    /// Generated meshes for the things no free, realistic model was found for: palms, kelp, sea and dune grass, beach
    /// umbrellas, towels, the pool ladder, the diving board and sun loungers. Real dimensions in metres, pivot on the
    /// ground, one mesh per level of detail. Vertex colour: rgb = tint, a = sway weight (see Foliage.shader).
    /// </summary>
    internal static class PropMeshes
    {
        // ------------------------------------------------------------------ mesh building

        internal sealed class Builder
        {
            readonly List<Vector3> verts = new List<Vector3>();
            readonly List<Vector3> norms = new List<Vector3>();
            readonly List<Vector2> uvs = new List<Vector2>();
            readonly List<Color> colors = new List<Color>();
            readonly List<List<int>> subs = new List<List<int>> { new List<int>() };
            int sub;

            public int Count => verts.Count;

            public void Sub(int index)
            {
                while (subs.Count <= index) subs.Add(new List<int>());
                sub = index;
            }

            public int V(Vector3 p, Vector3 n, Vector2 uv, Color c)
            {
                verts.Add(p);
                norms.Add(n);
                uvs.Add(uv);
                colors.Add(c);
                return verts.Count - 1;
            }

            /// <summary>Adds a triangle, wound so that it faces the way its normals point.</summary>
            public void Tri(int a, int b, int c)
            {
                bool facing = Vector3.Dot(Vector3.Cross(verts[b] - verts[a], verts[c] - verts[a]), norms[a] + norms[b] + norms[c]) >= 0f;
                subs[sub].Add(a);
                subs[sub].Add(facing ? b : c);
                subs[sub].Add(facing ? c : b);
            }

            public void Quad(int a, int b, int c, int d)
            {
                Tri(a, b, c);
                Tri(a, c, d);
            }

            /// <summary>A tube along a path. radius(t) with t 0..1 along the path. UV: u around, v in metres / uvLength.</summary>
            public void Tube(IList<Vector3> path, System.Func<float, float> radius, int sides, Color color, float uvLength = 1f,
                             float uvAround = 1f, bool caps = true, System.Func<float, float> sway = null)
            {
                int n = path.Count;
                var lengths = new float[n];
                for (int i = 1; i < n; i++) lengths[i] = lengths[i - 1] + Vector3.Distance(path[i], path[i - 1]);
                float total = Mathf.Max(0.0001f, lengths[n - 1]);
                Vector3 side = Vector3.zero;
                int first = verts.Count;
                for (int i = 0; i < n; i++)
                {
                    Vector3 dir = (path[Mathf.Min(i + 1, n - 1)] - path[Mathf.Max(i - 1, 0)]).normalized;
                    // carry the frame along the path, so the tube does not twist
                    if (i == 0) side = Vector3.Cross(dir, Mathf.Abs(dir.y) > 0.9f ? Vector3.right : Vector3.up).normalized;
                    else side = Vector3.ProjectOnPlane(side, dir).normalized;
                    Vector3 up = Vector3.Cross(dir, side);
                    float t = lengths[i] / total, r = radius(t);
                    var c = color;
                    if (sway != null) c.a = sway(t);
                    for (int k = 0; k <= sides; k++)
                    {
                        float a = k / (float)sides * Mathf.PI * 2f;
                        Vector3 o = side * Mathf.Cos(a) + up * Mathf.Sin(a);
                        V(path[i] + o * r, o, new Vector2(k / (float)sides * uvAround, lengths[i] / uvLength), c);
                    }
                }
                for (int i = 0; i < n - 1; i++)
                    for (int k = 0; k < sides; k++)
                    {
                        int a = first + i * (sides + 1) + k, b = a + sides + 1;
                        Quad(a, a + 1, b + 1, b);
                    }
                if (!caps) return;
                foreach (bool end in new[] { false, true })
                {
                    Vector3 dir = end ? (path[n - 1] - path[n - 2]).normalized : (path[0] - path[1]).normalized;
                    int ring = first + (end ? (n - 1) * (sides + 1) : 0);
                    int c = V(end ? path[n - 1] : path[0], dir, Vector2.zero, colors[ring]), start = verts.Count;
                    for (int k = 0; k <= sides; k++) V(verts[ring + k], dir, Vector2.zero, colors[ring + k]);
                    for (int k = 0; k < sides; k++) Tri(c, start + k, start + k + 1);
                }
            }

            public void Box(Vector3 center, Vector3 size, Quaternion rot, Color c)
            {
                Vector3 h = size * 0.5f;
                foreach (var n in new[] { Vector3.up, Vector3.down, Vector3.left, Vector3.right, Vector3.forward, Vector3.back })
                {
                    Vector3 u = Mathf.Abs(n.y) > 0.5f ? Vector3.right : Vector3.Cross(Vector3.up, n);
                    Vector3 w = Vector3.Cross(n, u);
                    float hu = Mathf.Abs(Vector3.Dot(u, h)), hw = Mathf.Abs(Vector3.Dot(w, h)), hn = Mathf.Abs(Vector3.Dot(n, h));
                    int i = verts.Count;
                    foreach (var s in new[] { new Vector2(-1, -1), new Vector2(-1, 1), new Vector2(1, 1), new Vector2(1, -1) })
                        V(center + rot * (n * hn + u * (hu * s.x) + w * (hw * s.y)), rot * n,
                          new Vector2((s.x + 1f) * hu, (s.y + 1f) * hw), c);
                    Quad(i, i + 1, i + 2, i + 3);
                }
            }

            public Mesh ToMesh(string name, bool tangents = false)
            {
                var m = new Mesh { name = name };
                if (verts.Count > 65000) m.indexFormat = UnityEngine.Rendering.IndexFormat.UInt32;
                m.SetVertices(verts);
                m.SetNormals(norms);
                m.SetUVs(0, uvs);
                m.SetColors(colors);
                m.subMeshCount = subs.Count;
                for (int i = 0; i < subs.Count; i++) m.SetTriangles(subs[i], i);
                if (tangents) m.RecalculateTangents();
                m.RecalculateBounds();
                return m;
            }
        }

        static float R(System.Random r, float a, float b) => a + (float)r.NextDouble() * (b - a);

        /// <summary>The corners of a path rounded with the given radius (bent steel tube).</summary>
        static List<Vector3> Bend(IList<Vector3> corners, float radius, int steps)
        {
            var path = new List<Vector3> { corners[0] };
            for (int i = 1; i < corners.Count - 1; i++)
            {
                Vector3 p = corners[i], a = corners[i - 1] - p, b = corners[i + 1] - p;
                float r = Mathf.Min(radius, a.magnitude * 0.49f, b.magnitude * 0.49f);
                Vector3 p0 = p + a.normalized * r, p1 = p + b.normalized * r;
                for (int k = 0; k <= steps; k++)
                {
                    float t = k / (float)steps;
                    path.Add(Vector3.Lerp(Vector3.Lerp(p0, p, t), Vector3.Lerp(p, p1, t), t));
                }
            }
            path.Add(corners[corners.Count - 1]);
            return path;
        }

        // ------------------------------------------------------------------ palms

        /// <summary>
        /// A coconut palm: sub-mesh 0 = ringed, slightly leaning trunk, sub-mesh 1 = the crown of fronds. Level 0-2.
        /// trunkHeight 0 gives an areca-like bush of fronds from the ground (pots, undergrowth; one sub-mesh).
        /// </summary>
        internal static Mesh Palm(string name, int seed, float trunkHeight, float frondLength, int fronds, int level)
        {
            var rnd = new System.Random(seed);
            var b = new Builder();
            float lean = R(rnd, 0.5f, 1.1f) * trunkHeight / 7f;
            Vector3 top = Vector3.zero;
            if (trunkHeight > 0f)
            {
                int rings = level == 0 ? 22 : level == 1 ? 8 : 4, sides = level == 0 ? 10 : level == 1 ? 6 : 4;
                var path = new List<Vector3>();
                for (int i = 0; i <= rings; i++)
                {
                    float t = i / (float)rings;
                    path.Add(new Vector3(lean * t * t, trunkHeight * t - 0.15f * (1f - t), lean * 0.25f * Mathf.Sin(t * 3f)));
                }
                float s = trunkHeight / 7f;
                b.Tube(path, t => s * (0.115f + 0.10f * Mathf.Pow(1f - t, 5f) + 0.03f * (1f - t)
                                       + (level == 0 ? 0.008f * Mathf.Sin(t * rings * Mathf.PI) : 0f)
                                       + 0.05f * Mathf.SmoothStep(0f, 1f, (t - 0.93f) / 0.07f)), sides, Color.white, 1.3f, 1f, false);
                top = path[path.Count - 1];
                b.Sub(1);
            }
            int count = level == 0 ? fronds : level == 1 ? Mathf.CeilToInt(fronds * 0.75f) : Mathf.CeilToInt(fronds * 0.5f);
            int segs = level == 0 ? 9 : level == 1 ? 5 : 3;
            float wide = level == 0 ? 1f : level == 1 ? 1.15f : 1.5f;   // fewer, wider fronds keep the crown as full
            for (int i = 0; i < count; i++)
            {
                float age = i / (float)Mathf.Max(1, count - 1);   // 0 = young, upright; 1 = old, hanging
                float az = i * 2.39996f + R(rnd, -0.2f, 0.2f);
                float pitch = trunkHeight > 0f ? Mathf.Lerp(78f, -28f, Mathf.Pow(age, 0.85f)) : Mathf.Lerp(84f, 42f, age);
                pitch += R(rnd, -6f, 6f);
                float length = frondLength * (0.78f + 0.3f * Mathf.Sin(Mathf.PI * Mathf.Clamp01(age * 0.75f + 0.2f))) * R(rnd, 0.92f, 1.06f);
                float droop = trunkHeight > 0f ? Mathf.Lerp(62f, 48f, age) : R(rnd, 55f, 80f);
                Frond(b, top, az, pitch, droop, length, length * 0.22f * wide, segs, age, R(rnd, -0.25f, 0.25f));
            }
            return b.ToMesh(name, true);
        }

        // one frond: a strip folded along its spine (V-shaped), bending down towards the tip
        static void Frond(Builder b, Vector3 from, float azimuth, float pitch, float droop, float length, float halfWidth, int segs, float age, float roll)
        {
            Vector3 outDir = new Vector3(Mathf.Cos(azimuth), 0f, Mathf.Sin(azimuth)), side = Vector3.Cross(Vector3.up, outDir);
            Vector3 p = from;
            float step = length / segs, angle = pitch;
            int first = b.Count;
            for (int i = 0; i <= segs; i++)
            {
                float t = i / (float)segs;
                Vector3 dir = outDir * Mathf.Cos(angle * Mathf.Deg2Rad) + Vector3.up * Mathf.Sin(angle * Mathf.Deg2Rad);
                Vector3 up = outDir * -Mathf.Sin(angle * Mathf.Deg2Rad) + Vector3.up * Mathf.Cos(angle * Mathf.Deg2Rad);   // the upper side of the leaf
                Vector3 across = (side + up * roll * t).normalized;
                float fold = Mathf.Lerp(0.55f, 0.15f, t);     // the halves stand up from the spine near the base
                float shade = Mathf.Lerp(0.62f, 1.05f, Mathf.Clamp01(t * 1.6f)) * Mathf.Lerp(1.08f, 0.86f, age);
                var c = new Color(shade * Mathf.Lerp(1f, 1.08f, age), shade, shade * 0.95f, t * t * 0.8f);
                // normals lean outwards and up, so the crown is shaded as a whole and not leaf by leaf
                Vector3 n = (up + Vector3.up * 0.35f + outDir * 0.25f).normalized;
                b.V(p - across * halfWidth + up * halfWidth * fold, (n - across * 0.35f).normalized, new Vector2(0f, t), c);
                b.V(p, n, new Vector2(0.5f, t), c);
                b.V(p + across * halfWidth + up * halfWidth * fold, (n + across * 0.35f).normalized, new Vector2(1f, t), c);
                p += dir * step;
                angle -= droop / segs * (0.4f + 1.2f * t);
            }
            for (int i = 0; i < segs; i++)
            {
                int a = first + i * 3;
                b.Quad(a, a + 3, a + 4, a + 1);
                b.Quad(a + 1, a + 4, a + 5, a + 2);
            }
        }

        // ------------------------------------------------------------------ kelp and grasses

        /// <summary>A stand of giant kelp: strands with ruffled blades and small floats, up to `height` metres. Level 0-2.</summary>
        internal static Mesh Kelp(string name, int seed, float height, int strands, int level)
        {
            var rnd = new System.Random(seed);
            var b = new Builder();
            for (int s = 0; s < strands; s++)
            {
                float az = s * 2.4f + R(rnd, -0.4f, 0.4f), dist = s == 0 ? 0f : R(rnd, 0.15f, 0.55f);
                Vector3 root = new Vector3(Mathf.Cos(az) * dist, -0.05f, Mathf.Sin(az) * dist);
                float h = height * R(rnd, 0.6f, 1f), bendX = R(rnd, -0.5f, 0.5f), bendZ = R(rnd, -0.5f, 0.5f), twist = R(rnd, 0f, 6f);
                int blades = Mathf.Max(4, Mathf.RoundToInt(h / (level == 0 ? 0.2f : level == 1 ? 0.42f : 0.95f)));
                Vector3 At(float t) => root + new Vector3(bendX * t * t + 0.12f * Mathf.Sin(t * 5f + twist), h * t, bendZ * t * t + 0.12f * Mathf.Cos(t * 4f + twist));
                // the same point of the plant sways by the same amount whatever the strand's length
                float Sway(float t) => Mathf.Pow(t * h / height, 1.3f);
                if (level < 2)
                {
                    var path = new List<Vector3>();
                    int n = level == 0 ? 10 : 5;
                    for (int i = 0; i <= n; i++) path.Add(At(i / (float)n));
                    b.Tube(path, t => Mathf.Lerp(0.014f, 0.006f, t), 3, new Color(0.75f, 0.7f, 0.55f, 0f), 1f, 1f, false, Sway);
                }
                for (int i = 0; i < blades; i++)
                {
                    float t = (i + 0.6f) / blades;
                    float a = i * 2.2f + twist + R(rnd, -0.3f, 0.3f);
                    float len = Mathf.Lerp(0.5f, 0.36f, t) * R(rnd, 0.8f, 1.2f) * (level == 0 ? 1f : level == 1 ? 1.3f : 2.1f);
                    float half = len * R(rnd, 0.085f, 0.115f) * (level == 0 ? 1f : level == 1 ? 1.3f : 1.9f);
                    Blade(b, At(t), a, Mathf.Lerp(15f, 55f, t) + R(rnd, -12f, 12f), len, half, level == 0 ? 4 : level == 1 ? 2 : 1, Sway(t),
                          Mathf.Lerp(0.55f, 1.15f, t) * R(rnd, 0.88f, 1.1f), R(rnd, 25f, 70f), level == 0);
                }
            }
            return b.ToMesh(name);
        }

        // a kelp blade leaving the stem: gas float at its base, widest at a third, tapering, hanging over at the tip
        static void Blade(Builder b, Vector3 from, float azimuth, float pitch, float length, float half, int segs, float sway, float tint, float droop, bool bulb)
        {
            Vector3 o = new Vector3(Mathf.Cos(azimuth), 0f, Mathf.Sin(azimuth)), side = Vector3.Cross(Vector3.up, o);
            Vector3 p = from;
            float angle = pitch;
            int first = b.Count;
            for (int i = 0; i <= segs; i++)
            {
                float t = i / (float)segs;
                Vector3 dir = o * Mathf.Cos(angle * Mathf.Deg2Rad) + Vector3.up * Mathf.Sin(angle * Mathf.Deg2Rad);
                Vector3 up = o * -Mathf.Sin(angle * Mathf.Deg2Rad) + Vector3.up * Mathf.Cos(angle * Mathf.Deg2Rad);
                float w = half * (segs == 1 ? (i == 0 ? 0.75f : 0.55f) : Mathf.Pow(Mathf.Sin(Mathf.PI * Mathf.Clamp01(0.1f + t * 0.87f)), 0.75f));
                Vector3 ruffle = up * (Mathf.Sin(i * 2.6f + azimuth * 3f) * half * 0.35f);
                var c = new Color(tint, tint, tint * 0.95f, Mathf.Min(1f, sway + t * t * 0.08f));
                b.V(p - side * w + ruffle, (up - side * 0.25f).normalized, new Vector2(0f, t), c);
                b.V(p + side * w - ruffle, (up + side * 0.25f).normalized, new Vector2(1f, t), c);
                p += dir * (length / segs);
                angle -= droop / segs;
            }
            for (int i = 0; i < segs; i++)
            {
                int a = first + i * 2;
                b.Quad(a, a + 2, a + 3, a + 1);
            }
            if (!bulb) return;
            float r = half * 0.42f;
            var bc = new Color(tint * 1.25f, tint * 1.2f, tint * 0.8f, sway);
            Vector3 along = o * Mathf.Cos(pitch * Mathf.Deg2Rad) + Vector3.up * Mathf.Sin(pitch * Mathf.Deg2Rad), q = Vector3.Cross(along, side);
            int tip0 = b.V(from, -along, new Vector2(0.5f, 0f), bc), tip1 = b.V(from + along * r * 4f, along, new Vector2(0.5f, 0.1f), bc), ring = b.Count;
            for (int k = 0; k < 4; k++)
            {
                float a = k * Mathf.PI * 0.5f;
                Vector3 n = side * Mathf.Cos(a) + q * Mathf.Sin(a);
                b.V(from + along * r * 2.2f + n * r, n, new Vector2(0.5f, 0.05f), bc);
            }
            for (int k = 0; k < 4; k++)
            {
                b.Tri(tip0, ring + k, ring + (k + 1) % 4);
                b.Tri(tip1, ring + (k + 1) % 4, ring + k);
            }
        }

        /// <summary>One clump of grass added to a builder (sea grass: long, soft ribbons; dune grass: thin, stiff blades).</summary>
        internal static void GrassClump(Builder b, System.Random rnd, Vector3 at, int blades, float height, float halfWidth, float lean, float spread, int segs, Color root, Color tip)
        {
            for (int i = 0; i < blades; i++)
            {
                float az = R(rnd, 0f, Mathf.PI * 2f), h = height * R(rnd, 0.55f, 1f), l = lean * R(rnd, 0.4f, 1.3f);
                Vector3 o = new Vector3(Mathf.Cos(az), 0f, Mathf.Sin(az)), side = Vector3.Cross(Vector3.up, o);
                Vector3 p0 = at + o * R(rnd, 0f, spread);
                float tone = R(rnd, 0.85f, 1.15f);
                int first = b.Count;
                for (int s = 0; s <= segs; s++)
                {
                    float t = s / (float)segs;
                    Vector3 p = p0 + o * (l * h * t * t) + Vector3.up * (h * (t - 0.12f * l * t * t));
                    float w = halfWidth * (1f - t * t * 0.85f);
                    var c = Color.Lerp(root, tip, t) * tone;
                    c.a = t * t;
                    Vector3 n = (Vector3.up + o * 0.4f).normalized;   // lit like the ground it stands on
                    b.V(p - side * w, n, new Vector2(0f, t), c);
                    b.V(p + side * w, n, new Vector2(1f, t), c);
                }
                for (int s = 0; s < segs; s++)
                {
                    int a = first + s * 2;
                    b.Quad(a, a + 2, a + 3, a + 1);
                }
            }
        }

        /// <summary>A patch of sea grass about 1.2 m across. Level 0-1.</summary>
        internal static Mesh SeaGrass(string name, int seed, int level)
        {
            var rnd = new System.Random(seed);
            var b = new Builder();
            for (int i = 0; i < (level == 0 ? 7 : 4); i++)
            {
                float a = i * 2.4f, d = 0.5f * Mathf.Sqrt(i / 7f);
                GrassClump(b, rnd, new Vector3(Mathf.Cos(a) * d, -0.03f, Mathf.Sin(a) * d), level == 0 ? 9 : 5, 0.55f, level == 0 ? 0.008f : 0.015f, 0.35f, 0.16f,
                           level == 0 ? 4 : 2, new Color(0.20f, 0.30f, 0.12f), new Color(0.46f, 0.62f, 0.26f));
            }
            return b.ToMesh(name);
        }

        // ------------------------------------------------------------------ beach

        /// <summary>
        /// A beach umbrella: sub-mesh 0 = eight sewn cloth panels that sag between the ribs, with a scalloped valance;
        /// sub-mesh 1 = wooden pole and ribs. Canopy radius 1.35 m, 2.4 m high. Level 0-1.
        /// </summary>
        internal static Mesh Umbrella(string name, Color even, Color odd, int level)
        {
            var b = new Builder();
            const int panels = 8;
            const float radius = 1.35f, rim = 1.95f, peak = 2.38f;
            int nr = level == 0 ? 5 : 2, na = level == 0 ? 6 : 2;
            Vector3 P(float r, float a, float u)   // r 0..1 from the pole out, a = angle, u 0..1 across the panel
            {
                // cloth stretched between two ribs is straight, not round, and sags a little
                float half = Mathf.PI / panels, chord = Mathf.Cos(half) / Mathf.Cos((u - 0.5f) * 2f * half);
                float y = Mathf.Lerp(peak, rim, Mathf.Pow(r, 1.35f)) - 0.05f * Mathf.Sin(Mathf.PI * u) * r;
                return new Vector3(Mathf.Cos(a) * radius * r * chord, y, Mathf.Sin(a) * radius * r * chord);
            }
            const float da = Mathf.PI * 2f / panels;
            for (int p = 0; p < panels; p++)
            {
                Color c = p % 2 == 0 ? even : odd;
                c.a = 0f;
                float a0 = p * da;
                int first = b.Count;
                for (int i = 0; i <= nr; i++)
                    for (int k = 0; k <= na; k++)
                    {
                        float r = Mathf.Lerp(0.03f, 1f, i / (float)nr), u = k / (float)na, a = a0 + da * u;
                        Vector3 v = P(r, a, u), dr = P(r + 0.01f, a, u) - v, dt = P(r, a + da * 0.01f, u + 0.01f) - v;
                        Vector3 n = Vector3.Cross(dt, dr).normalized;
                        b.V(v, n.y < 0f ? -n : n, new Vector2(u, r * 1.5f), c);
                    }
                for (int i = 0; i < nr; i++)
                    for (int k = 0; k < na; k++)
                    {
                        int q = first + i * (na + 1) + k;
                        b.Quad(q, q + 1, q + na + 2, q + na + 1);
                    }
                // valance: hangs from the rim, cut in a scallop per panel, free to flutter
                first = b.Count;
                int nv = level == 0 ? 8 : 2;
                for (int k = 0; k <= nv; k++)
                {
                    float u = k / (float)nv, a = a0 + da * u;
                    Vector3 v = P(1f, a, u), n = new Vector3(Mathf.Cos(a), 0f, Mathf.Sin(a));
                    var low = c * 0.96f;
                    low.a = 0.35f;
                    b.V(v, n, new Vector2(u, 1.5f), c);
                    b.V(v + Vector3.down * (0.10f + 0.07f * Mathf.Sin(Mathf.PI * u)) + n * 0.015f, n, new Vector2(u, 1.65f), low);
                }
                for (int k = 0; k < nv; k++)
                {
                    int q = first + k * 2;
                    b.Quad(q, q + 2, q + 3, q + 1);
                }
            }
            b.Sub(1);
            b.Tube(new[] { new Vector3(0f, -0.35f, 0f), new Vector3(0f, 1.2f, 0f), new Vector3(0f, peak + 0.04f, 0f) }, t => 0.024f, level == 0 ? 10 : 5, Color.white, 0.6f, 0.15f);
            if (level == 0)
            {
                b.Tube(new[] { new Vector3(0f, peak, 0f), new Vector3(0f, peak + 0.05f, 0f), new Vector3(0f, peak + 0.09f, 0f) }, t => t < 0.3f ? 0.02f : t < 0.8f ? 0.032f : 0.008f, 8, Color.white);
                b.Tube(new[] { new Vector3(0f, rim - 0.12f, 0f), new Vector3(0f, rim + 0.02f, 0f) }, t => 0.04f, 10, Color.white);
                for (int p = 0; p < panels; p++)
                {
                    float a = p * da;
                    var rib = new List<Vector3>();
                    for (int i = 0; i <= 4; i++) rib.Add(P(Mathf.Lerp(0.04f, 0.995f, i / 4f), a, 0f) + Vector3.down * 0.014f);
                    b.Tube(rib, t => 0.008f, 4, Color.white, 0.6f, 0.1f, false);
                    b.Tube(new[] { new Vector3(0f, rim - 0.05f, 0f), P(0.52f, a, 0f) + Vector3.down * 0.02f }, t => 0.006f, 4, Color.white, 0.6f, 0.1f, false);
                }
            }
            return b.ToMesh(name, true);
        }

        /// <summary>A beach towel (0.95 x 1.8 m) lying on sand: shallow folds and a turned-up corner.</summary>
        internal static Mesh Towel(string name, int seed)
        {
            var b = new Builder();
            const int nx = 10, nz = 18;
            float Y(float u, float v)
            {
                float y = 0.012f + 0.022f * Mathf.PerlinNoise(u * 2.2f + seed, v * 3.4f) + 0.010f * Mathf.PerlinNoise(u * 7f, v * 11f + seed);
                return y + Mathf.Clamp01((u - 0.72f) / 0.28f) * Mathf.Clamp01((v - 0.84f) / 0.16f) * 0.05f;
            }
            Vector3 P(float u, float v) => new Vector3((u - 0.5f) * 0.95f + 0.02f * Mathf.Sin(v * 7f + seed), Y(u, v), (v - 0.5f) * 1.8f + 0.015f * Mathf.Sin(u * 5f + seed));
            for (int j = 0; j <= nz; j++)
                for (int i = 0; i <= nx; i++)
                {
                    float u = i / (float)nx, v = j / (float)nz;
                    Vector3 p = P(u, v);
                    b.V(p, Vector3.Cross(P(u, v + 0.01f) - p, P(u + 0.01f, v) - p).normalized, new Vector2(u, v), Color.white);
                }
            for (int j = 0; j < nz; j++)
                for (int i = 0; i < nx; i++)
                {
                    int a = j * (nx + 1) + i;
                    b.Quad(a, a + nx + 1, a + nx + 2, a + 1);
                }
            return b.ToMesh(name, true);
        }

        // ------------------------------------------------------------------ pool

        /// <summary>
        /// Stainless pool ladder. Origin: deck level at the pool's edge, +Z into the pool. Two bent grab rails from deck
        /// anchors over the edge down to 1.36 m, four treads with a rubber face (sub-mesh 1). Level 0-1.
        /// </summary>
        internal static Mesh PoolLadder(string name, int level)
        {
            var b = new Builder();
            int sides = level == 0 ? 10 : 5, steps = level == 0 ? 6 : 2;
            foreach (float x in new[] { -0.25f, 0.25f })
            {
                var path = Bend(new[]
                {
                    new Vector3(x, 0f, -0.62f), new Vector3(x, 0.82f, -0.52f), new Vector3(x, 0.80f, 0.13f), new Vector3(x, -1.30f, 0.13f), new Vector3(x, -1.36f, 0.02f)
                }, 0.26f, steps);
                b.Tube(path, t => 0.0215f, sides, Color.white);
                if (level > 0) continue;
                b.Tube(new[] { new Vector3(x, 0.002f, -0.62f), new Vector3(x, 0.03f, -0.617f) }, t => t < 0.5f ? 0.052f : 0.045f, 14, Color.white);   // flange on the deck
                b.Tube(new[] { new Vector3(x, -1.02f, 0.13f), new Vector3(x, -1.02f, 0.01f) }, t => 0.014f, 6, Color.white);   // wall stay
            }
            for (int k = 0; k < 4; k++)
            {
                float y = -0.30f - 0.29f * k;
                b.Sub(0);
                b.Box(new Vector3(0f, y, 0.13f), new Vector3(0.47f, 0.028f, 0.085f), Quaternion.identity, Color.white);
                b.Sub(1);
                b.Box(new Vector3(0f, y + 0.016f, 0.13f), new Vector3(0.43f, 0.006f, 0.065f), Quaternion.identity, Color.white);
            }
            return b.ToMesh(name, true);
        }

        /// <summary>A bent steel handrail from the deck (z -0.25) to 0.82 m down on the pool side (z 1.0). Level 0-1.</summary>
        internal static Mesh Handrail(string name, int level)
        {
            var b = new Builder();
            b.Tube(Bend(new[] { new Vector3(0f, 0f, -0.25f), new Vector3(0f, 0.95f, -0.25f), new Vector3(0f, 0.95f, 1f), new Vector3(0f, -0.82f, 1f) }, 0.2f, level == 0 ? 6 : 2),
                   t => 0.0215f, level == 0 ? 10 : 5, Color.white);
            b.Tube(new[] { new Vector3(0f, 0.002f, -0.25f), new Vector3(0f, 0.03f, -0.25f) }, t => t < 0.5f ? 0.052f : 0.045f, level == 0 ? 14 : 6, Color.white);
            return b.ToMesh(name, true);
        }

        /// <summary>
        /// A 1 m springboard. Origin on the deck under the board's rear end, the board points along +Z, 4.88 m long.
        /// Sub-mesh 0 = stainless stand, rails and steps, 1 = board, 2 = grit surface and treads. Level 0-1.
        /// </summary>
        internal static Mesh DivingBoard(string name, int level)
        {
            var b = new Builder();
            int sides = level == 0 ? 10 : 5, steps = level == 0 ? 5 : 2;
            const float top = 0.95f;
            foreach (float x in new[] { -0.28f, 0.28f })
            {
                float rx = x * 1.35f;
                // stand: two bent frames with a brace
                b.Tube(Bend(new[] { new Vector3(x, 0f, 0.05f), new Vector3(x, top - 0.09f, 0.05f), new Vector3(x, top - 0.09f, 1.95f), new Vector3(x, 0f, 2.25f) }, 0.14f, steps), t => 0.03f, sides, Color.white);
                b.Tube(new[] { new Vector3(x, 0.12f, 0.05f), new Vector3(x, top - 0.14f, 1.9f) }, t => 0.015f, sides, Color.white);
                // hand rails: up from behind the steps, along the board, down to the stand
                b.Tube(Bend(new[] { new Vector3(rx, 0f, -0.55f), new Vector3(rx, top + 0.92f, -0.12f), new Vector3(rx, top + 0.92f, 1.75f), new Vector3(rx, top - 0.09f, 1.85f) }, 0.2f, steps), t => 0.02f, sides, Color.white);
                b.Tube(new[] { new Vector3(rx, top + 0.46f, -0.335f), new Vector3(rx, top + 0.46f, 1.80f) }, t => 0.015f, sides, Color.white);
                b.Tube(new[] { new Vector3(rx, top - 0.09f, 1.85f), new Vector3(x, top - 0.09f, 1.85f) }, t => 0.02f, sides, Color.white);
                if (level == 0)
                    foreach (var p in new[] { new Vector3(x, 0f, 0.05f), new Vector3(x, 0f, 2.25f), new Vector3(rx, 0f, -0.55f) })
                        b.Box(p + Vector3.up * 0.008f, new Vector3(0.13f, 0.016f, 0.13f), Quaternion.identity, Color.white);
            }
            foreach (var p in new[] { new Vector3(0f, top - 0.09f, 0.06f), new Vector3(0f, top - 0.09f, 1.93f), new Vector3(0f, 0.35f, 0.05f) })
                b.Tube(new[] { p + Vector3.left * 0.28f, p + Vector3.right * 0.28f }, t => 0.022f, sides, Color.white);
            b.Tube(new[] { new Vector3(-0.27f, top - 0.058f, 1.55f), new Vector3(0.27f, top - 0.058f, 1.55f) }, t => 0.034f, sides + 2, Color.white);   // fulcrum roller
            for (int k = 0; k < 3; k++)   // steps up at the back
            {
                float y = 0.24f + k * 0.24f, z = Mathf.Lerp(-0.55f, -0.12f, y / (top + 0.92f));
                b.Sub(0);
                b.Box(new Vector3(0f, y, z), new Vector3(0.76f, 0.03f, 0.13f), Quaternion.identity, Color.white);
                b.Sub(2);
                b.Box(new Vector3(0f, y + 0.017f, z), new Vector3(0.6f, 0.006f, 0.1f), Quaternion.identity, Color.white);
            }
            // the board: 4.88 x 0.5 m, thinner towards the tip, which hangs a couple of centimetres
            int n = level == 0 ? 12 : 3;
            float Y(float z) => top - 0.00075f * z * z;
            for (int i = 0; i < n; i++)
            {
                float z0 = i / (float)n * 4.88f, z1 = (i + 1) / (float)n * 4.88f, y0 = Y(z0), y1 = Y(z1), zc = (z0 + z1) * 0.5f;
                float thick = Mathf.Lerp(0.045f, 0.028f, zc / 4.88f);
                var rot = Quaternion.Euler(Mathf.Atan2(y0 - y1, z1 - z0) * Mathf.Rad2Deg, 0f, 0f);
                b.Sub(1);
                b.Box(new Vector3(0f, (y0 + y1) * 0.5f, zc), new Vector3(0.5f, thick, (z1 - z0) * 1.002f), rot, Color.white);
                b.Sub(2);
                b.Box(new Vector3(0f, (y0 + y1) * 0.5f + thick * 0.5f + 0.0015f, zc), new Vector3(0.45f, 0.004f, (z1 - z0) * 1.002f), rot, Color.white);
            }
            return b.ToMesh(name, true);
        }

        /// <summary>
        /// A sun lounger, 1.9 m long, back raised, feet towards +Z, pivot on the ground at the middle.
        /// Sub-mesh 0 = aluminium frame, 1 = cushion. Level 0-1.
        /// </summary>
        internal static Mesh Lounger(string name, int level)
        {
            var b = new Builder();
            int sides = level == 0 ? 8 : 4;
            const float seat = 0.33f, hw = 0.33f, hinge = -0.28f, backAngle = 38f;
            Vector3 backTop = new Vector3(0f, seat + Mathf.Sin(backAngle * Mathf.Deg2Rad) * 0.72f, hinge - Mathf.Cos(backAngle * Mathf.Deg2Rad) * 0.72f);
            foreach (float x in new[] { -hw, hw })
            {
                b.Tube(new[] { new Vector3(x, seat, -0.92f), new Vector3(x, seat, 0.95f) }, t => 0.016f, sides, Color.white);
                foreach (float z in new[] { -0.72f, 0.72f })
                    b.Tube(new[] { new Vector3(x, seat, z), new Vector3(x * 1.02f, 0f, z + Mathf.Sign(z) * 0.06f) }, t => 0.015f, sides, Color.white);
                b.Tube(new[] { new Vector3(x * 0.96f, seat + 0.01f, hinge), new Vector3(x * 0.96f, backTop.y, backTop.z) }, t => 0.014f, sides, Color.white);
            }
            foreach (var p in new[] { new Vector3(0f, seat, 0.95f), new Vector3(0f, seat, -0.92f), backTop, new Vector3(0f, seat, hinge) })
                b.Tube(new[] { p + Vector3.left * hw, p + Vector3.right * hw }, t => 0.015f, sides, Color.white);
            b.Tube(new[] { new Vector3(0f, seat, -0.75f), Vector3.Lerp(new Vector3(0f, seat, hinge), backTop, 0.62f) }, t => 0.012f, sides, Color.white);

            // the cushion: one padded strip from the feet to the top of the back, with sewn cross seams and rounded sides
            b.Sub(1);
            var spine = Bend(new[] { new Vector3(0f, seat + 0.02f, 0.94f), new Vector3(0f, seat + 0.02f, hinge + 0.02f), backTop + new Vector3(0f, 0.02f, 0.01f) }, 0.12f, level == 0 ? 5 : 1);
            var line = new List<Vector3> { spine[0] };
            float fine = level == 0 ? 0.05f : 0.6f;
            for (int i = 1; i < spine.Count; i++)
            {
                int n = Mathf.Max(1, Mathf.RoundToInt(Vector3.Distance(spine[i], spine[i - 1]) / fine));
                for (int k = 1; k <= n; k++) line.Add(Vector3.Lerp(spine[i - 1], spine[i], k / (float)n));
            }
            int across = level == 0 ? 8 : 2, row = across + 1;
            float run = 0f;
            var pts = new Vector3[line.Count, row];
            var runs = new float[line.Count];
            for (int i = 0; i < line.Count; i++)
            {
                if (i > 0) run += Vector3.Distance(line[i], line[i - 1]);
                runs[i] = run;
                Vector3 dir = (line[Mathf.Min(i + 1, line.Count - 1)] - line[Mathf.Max(i - 1, 0)]).normalized, up = Vector3.Cross(dir, Vector3.right).normalized;
                if (up.y < 0f) up = -up;
                bool end = i == 0 || i == line.Count - 1;
                float thick = end ? 0f : 0.042f + (level == 0 ? 0.014f * Mathf.Sqrt(Mathf.Abs(Mathf.Sin(run / 0.31f * Mathf.PI))) : 0.008f);
                for (int k = 0; k <= across; k++)
                {
                    float u = k / (float)across * 2f - 1f;
                    pts[i, k] = line[i] + Vector3.right * (u * hw * 0.95f) + up * (thick * Mathf.Pow(1f - Mathf.Pow(Mathf.Abs(u), 6f), 0.5f));
                }
            }
            int start = b.Count;
            for (int i = 0; i < line.Count; i++)
                for (int k = 0; k <= across; k++)
                {
                    Vector3 along = pts[Mathf.Min(i + 1, line.Count - 1), k] - pts[Mathf.Max(i - 1, 0), k], over = pts[i, Mathf.Min(k + 1, across)] - pts[i, Mathf.Max(k - 1, 0)];
                    Vector3 n = Vector3.Cross(along, over).normalized;
                    b.V(pts[i, k], n.y < 0f ? -n : n, new Vector2(k / (float)across * 0.65f, runs[i]), Color.white);
                }
            for (int i = 0; i < line.Count - 1; i++)
                for (int k = 0; k < across; k++)
                {
                    int a = start + i * row + k;
                    b.Quad(a, a + 1, a + row + 1, a + row);
                }
            return b.ToMesh(name, true);
        }
    }
}
