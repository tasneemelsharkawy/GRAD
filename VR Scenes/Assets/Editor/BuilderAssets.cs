using System.Collections.Generic;
using System.IO;
using UnityEditor;
using UnityEngine;
using UnityEngine.Rendering;

namespace Aquaphobia.EditorTools
{
    /// <summary>Procedural mesh helper with metric (1 UV unit = 1 metre) planar UVs.</summary>
    public class MeshBuilder
    {
        readonly List<Vector3> verts = new List<Vector3>();
        readonly List<Vector3> norms = new List<Vector3>();
        readonly List<Vector2> uvs = new List<Vector2>();
        readonly List<int> tris = new List<int>();

        /// <summary>Adds a quad (a,b,c,d in loop order). Winding is chosen automatically to face 'normal'.</summary>
        public void Quad(Vector3 a, Vector3 b, Vector3 c, Vector3 d, Vector3 normal)
        {
            int i = verts.Count;
            verts.Add(a); verts.Add(b); verts.Add(c); verts.Add(d);
            for (int k = 0; k < 4; k++) norms.Add(normal);
            Vector3 an = new Vector3(Mathf.Abs(normal.x), Mathf.Abs(normal.y), Mathf.Abs(normal.z));
            foreach (var v in new[] { a, b, c, d })
            {
                if (an.y >= an.x && an.y >= an.z) uvs.Add(new Vector2(v.x, v.z));
                else if (an.x >= an.z) uvs.Add(new Vector2(v.z, v.y));
                else uvs.Add(new Vector2(v.x, v.y));
            }
            bool facing = Vector3.Dot(Vector3.Cross(b - a, c - a), normal) >= 0f;
            if (facing) { tris.Add(i); tris.Add(i + 1); tris.Add(i + 2); tris.Add(i); tris.Add(i + 2); tris.Add(i + 3); }
            else { tris.Add(i); tris.Add(i + 2); tris.Add(i + 1); tris.Add(i); tris.Add(i + 3); tris.Add(i + 2); }
        }

        public Mesh ToMesh(string name)
        {
            var m = new Mesh { name = name };
            m.SetVertices(verts);
            m.SetNormals(norms);
            m.SetUVs(0, uvs);
            m.SetTriangles(tris, 0);
            m.RecalculateBounds();
            m.RecalculateTangents();
            return m;
        }
    }

    public static class BuilderAssets
    {
        public const string Root = "Assets/AquaphobiaGenerated";
        static readonly Dictionary<string, Mesh> meshCache = new Dictionary<string, Mesh>();

        public static void EnsureFolder(string path)
        {
            if (AssetDatabase.IsValidFolder(path)) return;
            string parent = Path.GetDirectoryName(path).Replace('\\', '/');
            EnsureFolder(parent);
            AssetDatabase.CreateFolder(parent, Path.GetFileName(path));
        }

        public static void ResetGenerated()
        {
            meshCache.Clear();
            if (AssetDatabase.IsValidFolder(Root)) AssetDatabase.DeleteAsset(Root);
            EnsureFolder(Root);
            EnsureFolder(Root + "/Meshes");
            EnsureFolder(Root + "/Textures");
            EnsureFolder(Root + "/Materials");
            EnsureFolder(Root + "/Prefabs");
            EnsureFolder(Root + "/Profiles");
        }

        // ------------------------------------------------------------------ meshes

        public static Mesh SaveMesh(Mesh mesh, string name)
        {
            string path = $"{Root}/Meshes/{name.Replace('.', '_')}.asset";
            AssetDatabase.CreateAsset(mesh, path);
            return mesh;
        }

        public static Mesh Box(Vector3 size)
        {
            string key = $"Box_{size.x:0.###}_{size.y:0.###}_{size.z:0.###}";
            if (meshCache.TryGetValue(key, out var cached) && cached != null) return cached;

            var mb = new MeshBuilder();
            Vector3 h = size * 0.5f;
            mb.Quad(new Vector3(h.x, -h.y, -h.z), new Vector3(h.x, h.y, -h.z), new Vector3(h.x, h.y, h.z), new Vector3(h.x, -h.y, h.z), Vector3.right);
            mb.Quad(new Vector3(-h.x, -h.y, -h.z), new Vector3(-h.x, h.y, -h.z), new Vector3(-h.x, h.y, h.z), new Vector3(-h.x, -h.y, h.z), Vector3.left);
            mb.Quad(new Vector3(-h.x, h.y, -h.z), new Vector3(-h.x, h.y, h.z), new Vector3(h.x, h.y, h.z), new Vector3(h.x, h.y, -h.z), Vector3.up);
            mb.Quad(new Vector3(-h.x, -h.y, -h.z), new Vector3(-h.x, -h.y, h.z), new Vector3(h.x, -h.y, h.z), new Vector3(h.x, -h.y, -h.z), Vector3.down);
            mb.Quad(new Vector3(-h.x, -h.y, h.z), new Vector3(-h.x, h.y, h.z), new Vector3(h.x, h.y, h.z), new Vector3(h.x, -h.y, h.z), Vector3.forward);
            mb.Quad(new Vector3(-h.x, -h.y, -h.z), new Vector3(-h.x, h.y, -h.z), new Vector3(h.x, h.y, -h.z), new Vector3(h.x, -h.y, -h.z), Vector3.back);
            var mesh = SaveMesh(mb.ToMesh(key), key);
            meshCache[key] = mesh;
            return mesh;
        }

        /// <summary>Pool floor (following the depth profile) as a mesh. Profile x = world Z, y = floor Y.</summary>
        public static Mesh PoolFloor(Vector2 minXZ, Vector2 maxXZ, Vector2[] profile)
        {
            var mb = new MeshBuilder();
            for (int i = 0; i < profile.Length - 1; i++)
            {
                var a = new Vector3(minXZ.x, profile[i].y, profile[i].x);
                var b = new Vector3(maxXZ.x, profile[i].y, profile[i].x);
                var c = new Vector3(minXZ.x, profile[i + 1].y, profile[i + 1].x);
                var d = new Vector3(maxXZ.x, profile[i + 1].y, profile[i + 1].x);
                mb.Quad(a, c, d, b, Vector3.up);
            }
            return SaveMesh(mb.ToMesh("PoolFloor"), "PoolFloor");
        }

        public static Mesh PoolLane(float centerX, float width, Vector2[] profile, string name)
        {
            var mb = new MeshBuilder();
            float left = centerX - width * 0.5f;
            float right = centerX + width * 0.5f;
            for (int i = 0; i < profile.Length - 1; i++)
            {
                Vector2 a = profile[i], b = profile[i + 1];
                const float surfaceOffset = 0.012f;
                mb.Quad(
                    new Vector3(left, a.y + surfaceOffset, a.x),
                    new Vector3(left, b.y + surfaceOffset, b.x),
                    new Vector3(right, b.y + surfaceOffset, b.x),
                    new Vector3(right, a.y + surfaceOffset, a.x),
                    Vector3.up);
            }
            return SaveMesh(mb.ToMesh(name), name);
        }

        /// <summary>Side wall of the pool following the profile, facing into the pool.</summary>
        public static Mesh PoolSideWall(float x, bool facesPlusX, float rimY, Vector2[] profile, string name)
        {
            return PoolSideWall(x, facesPlusX, rimY, profile, name, float.NaN, float.NaN);
        }

        public static Mesh PoolSideWall(float x, bool facesPlusX, float rimY, Vector2[] profile, string name,
                                        float openingStartZ, float openingEndZ)
        {
            var mb = new MeshBuilder();
            Vector3 n = facesPlusX ? Vector3.right : Vector3.left;
            for (int i = 0; i < profile.Length - 1; i++)
            {
                Vector2 a = profile[i], b = profile[i + 1];
                if (float.IsNaN(openingStartZ) || b.x <= openingStartZ || a.x >= openingEndZ)
                {
                    AddPoolWallSegment(mb, x, rimY, a, b, n);
                    continue;
                }

                if (a.x < openingStartZ)
                {
                    float t = Mathf.InverseLerp(a.x, b.x, openingStartZ);
                    AddPoolWallSegment(mb, x, rimY, a, Vector2.Lerp(a, b, t), n);
                }
                if (b.x > openingEndZ)
                {
                    float t = Mathf.InverseLerp(a.x, b.x, openingEndZ);
                    AddPoolWallSegment(mb, x, rimY, Vector2.Lerp(a, b, t), b, n);
                }
            }
            return SaveMesh(mb.ToMesh(name), name);
        }

        static void AddPoolWallSegment(MeshBuilder mb, float x, float rimY, Vector2 a, Vector2 b, Vector3 normal)
        {
            var bl = new Vector3(x, a.y, a.x);
            var br = new Vector3(x, b.y, b.x);
            var tr = new Vector3(x, rimY, b.x);
            var tl = new Vector3(x, rimY, a.x);
            mb.Quad(bl, tl, tr, br, normal);
        }

        // ------------------------------------------------------------------ textures

        static float Hash(int x, int y)
        {
            float v = Mathf.Sin(x * 12.9898f + y * 78.233f) * 43758.5453f;
            return v - Mathf.Floor(v);
        }

        // Periodic (tileable) value noise built from sines with integer cycle counts.
        static float PNoise(float u, float v)
        {
            float a = Mathf.Sin(2f * Mathf.PI * (3f * u + 2f * v) + 1.3f);
            float b = Mathf.Sin(2f * Mathf.PI * (5f * u - 4f * v) + 0.4f);
            float c = Mathf.Sin(2f * Mathf.PI * (9f * u + 7f * v) + 2.2f);
            return 0.5f + 0.5f * (0.5f * a + 0.3f * b + 0.2f * c);
        }

        public static Texture2D GenerateTile(string name, int res, int tiles, Color a, Color b, Color grout, float groutFrac,
                                             float variation, bool laneStripe, out Texture2D normalMap)
        {
            var col = new Color[res * res];
            var height = new float[res * res];
            float cell = res / (float)tiles;
            for (int y = 0; y < res; y++)
            {
                for (int x = 0; x < res; x++)
                {
                    float fx = (x % cell) / cell, fy = (y % cell) / cell;
                    int cx = Mathf.FloorToInt(x / cell), cy = Mathf.FloorToInt(y / cell);
                    float edge = Mathf.Min(Mathf.Min(fx, 1f - fx), Mathf.Min(fy, 1f - fy));
                    float g = groutFrac > 0f ? Mathf.Clamp01((groutFrac - edge) / (groutFrac * 0.6f)) : 0f;
                    g = Mathf.SmoothStep(0f, 1f, g);
                    float rnd = Hash(cx, cy);
                    float dirt = PNoise(x / (float)res, y / (float)res);
                    Color tile = Color.Lerp(a, b, rnd * variation) * (0.93f + 0.07f * dirt);
                    tile.a = 1f;
                    Color c = Color.Lerp(tile, grout, g);
                    if (laneStripe)
                    {
                        float u = x / (float)res;
                        if (Mathf.Abs(u - 0.5f) < 0.035f) c = Color.Lerp(c, new Color(0.03f, 0.09f, 0.14f, 1f), 0.9f);
                    }
                    col[y * res + x] = c;
                    height[y * res + x] = 1f - g;
                }
            }
            normalMap = MakeNormal(name + "_N", height, res, 3f);
            return SaveTexture(name, col, res, false);
        }

        public static Texture2D GenerateNoise(string name, int res, Color a, Color b, float streakX, out Texture2D normalMap)
        {
            var col = new Color[res * res];
            var height = new float[res * res];
            for (int y = 0; y < res; y++)
            {
                for (int x = 0; x < res; x++)
                {
                    float u = x / (float)res, v = y / (float)res;
                    float n = PNoise(u * Mathf.Max(1f, streakX), v);
                    col[y * res + x] = Color.Lerp(a, b, n);
                    height[y * res + x] = n;
                }
            }
            normalMap = MakeNormal(name + "_N", height, res, 1.2f);
            return SaveTexture(name, col, res, false);
        }

        static Texture2D MakeNormal(string name, float[] h, int res, float strength)
        {
            var col = new Color[res * res];
            for (int y = 0; y < res; y++)
            {
                for (int x = 0; x < res; x++)
                {
                    float hl = h[y * res + (x + res - 1) % res];
                    float hr = h[y * res + (x + 1) % res];
                    float hd = h[((y + res - 1) % res) * res + x];
                    float hu = h[((y + 1) % res) * res + x];
                    Vector3 n = new Vector3((hl - hr) * strength, (hd - hu) * strength, 1f).normalized;
                    col[y * res + x] = new Color(n.x * 0.5f + 0.5f, n.y * 0.5f + 0.5f, n.z * 0.5f + 0.5f, 1f);
                }
            }
            var tex = SaveTexture(name, col, res, true);
            return tex;
        }

        static Texture2D SaveTexture(string name, Color[] pixels, int res, bool normal)
        {
            var t = new Texture2D(res, res, TextureFormat.RGBA32, false, normal);
            t.SetPixels(pixels);
            t.Apply();
            string path = $"{Root}/Textures/{name}.png";
            File.WriteAllBytes(path, t.EncodeToPNG());
            Object.DestroyImmediate(t);
            AssetDatabase.ImportAsset(path, ImportAssetOptions.ForceUpdate);
            var imp = (TextureImporter)AssetImporter.GetAtPath(path);
            if (normal) imp.textureType = TextureImporterType.NormalMap;
            imp.wrapMode = TextureWrapMode.Repeat;
            imp.anisoLevel = 8;
            imp.SaveAndReimport();
            return AssetDatabase.LoadAssetAtPath<Texture2D>(path);
        }

        // ------------------------------------------------------------------ materials

        public static Material Lit(string name, Color color, Texture2D albedo = null, Texture2D normal = null,
                                   float smoothness = 0.4f, float metallic = 0f, Vector2? tiling = null, Color? emission = null)
        {
            var m = new Material(Shader.Find("Universal Render Pipeline/Lit")) { name = name };
            m.SetColor("_BaseColor", color);
            if (albedo != null)
            {
                m.SetTexture("_BaseMap", albedo);
                Vector2 t = tiling ?? Vector2.one;
                m.SetTextureScale("_BaseMap", t);
                if (normal != null)
                {
                    m.SetTexture("_BumpMap", normal);
                    m.SetTextureScale("_BumpMap", t);
                    m.SetFloat("_BumpScale", 1f);
                    m.EnableKeyword("_NORMALMAP");
                }
            }
            m.SetFloat("_Smoothness", smoothness);
            m.SetFloat("_Metallic", metallic);
            if (emission.HasValue)
            {
                m.EnableKeyword("_EMISSION");
                m.SetColor("_EmissionColor", emission.Value);
                m.globalIlluminationFlags = MaterialGlobalIlluminationFlags.None;
            }
            AssetDatabase.CreateAsset(m, $"{Root}/Materials/{name}.mat");
            return m;
        }

        public static Material Glass(string name, Color color, float smoothness = 0.95f)
        {
            var m = new Material(Shader.Find("Universal Render Pipeline/Lit")) { name = name };
            m.SetColor("_BaseColor", color);
            m.SetFloat("_Surface", 1f);
            m.SetFloat("_Blend", 0f);
            m.SetFloat("_SrcBlend", (float)BlendMode.SrcAlpha);
            m.SetFloat("_DstBlend", (float)BlendMode.OneMinusSrcAlpha);
            m.SetFloat("_ZWrite", 0f);
            m.SetFloat("_Smoothness", smoothness);
            m.SetOverrideTag("RenderType", "Transparent");
            m.EnableKeyword("_SURFACE_TYPE_TRANSPARENT");
            m.renderQueue = (int)RenderQueue.Transparent;
            m.SetShaderPassEnabled("ShadowCaster", false);
            AssetDatabase.CreateAsset(m, $"{Root}/Materials/{name}.mat");
            return m;
        }
    }
}
