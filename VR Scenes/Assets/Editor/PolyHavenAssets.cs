using System.IO;
using UnityEditor;
using UnityEngine;
using UnityEngine.Rendering;

namespace Aquaphobia.EditorTools
{
    /// <summary>
    /// The photo-scanned CC0 assets from Poly Haven in Assets/Aquaphobia/ThirdParty/PolyHaven (see its README):
    /// PBR materials (diffuse, normal, ambient occlusion, smoothness), rock models and the HDRI sky. Every method
    /// returns null when the files are missing, and the builders then keep their generated stand-ins.
    /// </summary>
    internal static class PolyHavenAssets
    {
        internal const string Root = "Assets/Aquaphobia/ThirdParty/PolyHaven";
        const string Hdri = "kloofendal_48d_partly_cloudy_puresky";

        static string File(string asset, string suffix) => $"{Root}/{asset}/{asset}_{suffix}";

        /// <summary>
        /// Loads a texture with the right import settings: 1024 with mipmaps on the desktop, ASTC at androidSize on Quest.
        /// </summary>
        internal static Texture2D Tex(string path, bool linear, bool normal, int androidSize = 1024)
        {
            if (!System.IO.File.Exists(path)) return null;
            var imp = AssetImporter.GetAtPath(path) as TextureImporter;
            if (imp != null)
            {
                bool changed = false;
                var type = normal ? TextureImporterType.NormalMap : TextureImporterType.Default;
                if (imp.textureType != type) { imp.textureType = type; changed = true; }
                if (imp.sRGBTexture == linear && !normal) { imp.sRGBTexture = !linear; changed = true; }
                if (imp.maxTextureSize != 1024) { imp.maxTextureSize = 1024; changed = true; }
                if (imp.mipmapEnabled == false) { imp.mipmapEnabled = true; changed = true; }
                if (imp.anisoLevel != 4) { imp.anisoLevel = 4; changed = true; }
                var android = imp.GetPlatformTextureSettings("Android");
                var format = normal ? TextureImporterFormat.ASTC_5x5 : TextureImporterFormat.ASTC_6x6;
                if (!android.overridden || android.maxTextureSize != androidSize || android.format != format)
                {
                    android.overridden = true;
                    android.maxTextureSize = androidSize;
                    android.format = format;
                    imp.SetPlatformTextureSettings(android);
                    changed = true;
                }
                if (changed) imp.SaveAndReimport();
            }
            return AssetDatabase.LoadAssetAtPath<Texture2D>(path);
        }

        internal static bool Has(string asset) => System.IO.File.Exists(File(asset, "diff_1k.jpg")) || System.IO.File.Exists(File(asset, "diff_1k.png"));

        /// <summary>
        /// A URP Lit material from one Poly Haven texture set, saved in the builder's folder. tiling is in the
        /// material's UV units. gloss: use the scanned smoothness (false: constant smoothness, e.g. wet sand).
        /// </summary>
        internal static Material Pbr(string asset, string name, Color tint, Vector2 tiling, bool gloss = true, float smoothness = 0.3f,
                                     float normalScale = 1f)
        {
            var mat = PbrMaterial(asset, name, tint, tiling, gloss, smoothness, normalScale, 1024);
            return mat == null ? null : BeachSceneBuilder.SaveAsset(mat, name + ".mat");
        }

        static Material PbrMaterial(string asset, string name, Color tint, Vector2 tiling, bool gloss, float smoothness, float normalScale, int androidSize)
        {
            if (!Has(asset)) return null;
            bool cutout = System.IO.File.Exists(File(asset, "diff_1k.png"));   // leaves: albedo with an alpha mask
            var albedo = Tex(File(asset, cutout ? "diff_1k.png" : "diff_1k.jpg"), false, false, androidSize);
            var normal = Tex(File(asset, "nor_gl_1k.jpg"), true, true, androidSize);
            var ao = Tex(File(asset, "ao_1k.jpg"), true, false, androidSize);
            var ms = Tex(File(asset, "ms.png"), true, false, androidSize);
            var mat = new Material(Shader.Find("Universal Render Pipeline/Lit")) { name = name, enableInstancing = true };
            mat.SetColor("_BaseColor", tint);
            mat.SetTexture("_BaseMap", albedo);
            mat.SetTextureScale("_BaseMap", tiling);
            if (normal != null)
            {
                mat.SetTexture("_BumpMap", normal);
                mat.SetFloat("_BumpScale", normalScale);
                mat.EnableKeyword("_NORMALMAP");
            }
            if (ao != null)
            {
                mat.SetTexture("_OcclusionMap", ao);
                mat.SetFloat("_OcclusionStrength", 1f);
                mat.EnableKeyword("_OCCLUSIONMAP");
            }
            mat.SetFloat("_Metallic", 0f);
            if (gloss && ms != null)
            {
                mat.SetTexture("_MetallicGlossMap", ms);
                mat.SetFloat("_SmoothnessTextureChannel", 0f);
                mat.SetFloat("_Smoothness", 1f);   // scales the map
                mat.EnableKeyword("_METALLICSPECGLOSSMAP");
            }
            else mat.SetFloat("_Smoothness", smoothness);
            if (cutout)
            {
                mat.SetFloat("_AlphaClip", 1f);
                mat.SetFloat("_Cutoff", 0.5f);
                mat.EnableKeyword("_ALPHATEST_ON");
                mat.SetFloat("_Cull", 0f);   // leaves are seen from both sides
                mat.renderQueue = (int)RenderQueue.AlphaTest;
            }
            return mat;
        }

        /// <summary>The scanned model's own material, shared by every scene (next to its textures); half-size textures on Quest.</summary>
        static Material ModelMaterial(string asset)
            => Scenery.Share($"{Root}/{asset}/{asset}.mat", () => PbrMaterial(asset, asset, Color.white, Vector2.one, true, 0.3f, 1f, 512));

        /// <summary>
        /// A scanned rock with three levels of detail, its largest extent `size` metres, sunk a little into the ground at
        /// `position`. Null if its files are missing. The collider uses the middle level.
        /// </summary>
        internal static GameObject Rock(string asset, Transform parent, Vector3 position, Vector3 euler, float size, bool collider)
        {
            var lods = Scenery.ModelLods(asset);
            if (lods == null || !Has(asset)) return null;
            Vector3 s = lods[0].bounds.size;
            float scale = size / Mathf.Max(s.x, Mathf.Max(s.y, s.z));
            var go = Scenery.Place(parent, asset, lods, new[] { ModelMaterial(asset) }, position + Vector3.down * (s.y * scale * 0.15f), Quaternion.Euler(euler), scale);
            if (collider) go.AddComponent<MeshCollider>().sharedMesh = lods[Mathf.Min(1, lods.Length - 1)];
            return go;
        }

        /// <summary>
        /// A scanned prop with its levels of detail, standing on `ground`, at its real size times `scale` (or `height`
        /// metres high if given). Seats face `yaw` degrees (0 = +Z); flat things (a lifebuoy) stand up facing that way.
        /// Null if its files are missing: the builder then keeps its stand-in.
        /// </summary>
        internal static GameObject Prop(string asset, Transform parent, Vector3 ground, float yaw, bool collider = false, float scale = 1f, float height = 0f)
        {
            var lods = Scenery.ModelLods(asset);
            if (lods == null || !Has(asset)) return null;
            if (height > 0f) scale = height / lods[0].bounds.size.y;
            var go = Scenery.Place(parent, asset, lods, new[] { ModelMaterial(asset) }, ground, Quaternion.Euler(0f, yaw, 0f), scale, new[] { 0.16f, 0.05f, 0.008f });
            if (collider)
            {
                var box = go.AddComponent<BoxCollider>();
                box.center = lods[0].bounds.center;
                box.size = lods[0].bounds.size;
            }
            return go;
        }

        /// <summary>
        /// The HDRI as the skybox (and so the reflections). The sky is turned so that the sun in the photograph
        /// sits where the scene's sun light comes from (same direction left/right), and the sun light takes the
        /// photograph's sun height, so shadows and sky agree. Returns the sky material, or null if missing.
        /// </summary>
        internal static Material Sky(Transform sun, out Color skyAvg, out Color horizonAvg)
        {
            skyAvg = horizonAvg = Color.clear;
            string path = $"{Root}/{Hdri}/{Hdri}_2k.hdr";
            if (!System.IO.File.Exists(path)) return null;
            var imp = AssetImporter.GetAtPath(path) as TextureImporter;
            if (imp == null) return null;
            imp.textureShape = TextureImporterShape.Texture2D;
            imp.wrapModeU = TextureWrapMode.Repeat;
            imp.wrapModeV = TextureWrapMode.Clamp;
            imp.isReadable = true;   // read once below to find the sun (uncompressed while reading)
            imp.textureCompression = TextureImporterCompression.Uncompressed;
            // no mipmaps: where the panorama wraps round, neighbouring pixels are a whole texture apart, so the GPU picked
            // the smallest mip there and drew a pale vertical line through the sky
            imp.mipmapEnabled = false;
            imp.maxTextureSize = 2048;
            imp.SaveAndReimport();
            var tex = AssetDatabase.LoadAssetAtPath<Texture2D>(path);
            if (tex == null) return null;

            // brightest pixel = the sun; also average colours of the upper sky and the horizon band
            var px = tex.GetPixels(0);
            int w = tex.width, h = tex.height, best = 0;
            float bestL = -1f;
            Color sky = Color.black, hor = Color.black;
            int nSky = 0, nHor = 0;
            for (int y = 0; y < h; y += 2)
                for (int x = 0; x < w; x += 2)
                {
                    var c = px[y * w + x];
                    float l = c.r * 0.2126f + c.g * 0.7152f + c.b * 0.0722f;
                    if (l > bestL) { bestL = l; best = y * w + x; }
                    float v = (y + 0.5f) / h;
                    if (v > 0.65f && l < 4f) { sky += c; nSky++; }
                    else if (v > 0.5f && v < 0.56f && l < 4f) { hor += c; nHor++; }
                }
            if (nSky > 0) skyAvg = sky / nSky;
            if (nHor > 0) horizonAvg = hor / nHor;
            float su = (best % w + 0.5f) / w, sv = (best / w + 0.5f) / h;
            imp.isReadable = false;
            imp.textureCompression = TextureImporterCompression.Compressed;
            imp.SaveAndReimport();
            tex = AssetDatabase.LoadAssetAtPath<Texture2D>(path);

            // Skybox/Panoramic (latitude-longitude): direction -> u = 0.5 - atan2(z, x) / 2pi, v = 1 - acos(y) / pi.
            // Its _Rotation turns the rendered sky about +Y, adding to the azimuth atan2(z, x).
            float photoAzimuth = (0.5f - su) * 2f * Mathf.PI;
            float elevation = Mathf.Clamp((sv - 0.5f) * 180f, 20f, 70f);
            // the scene's sun: keep its compass direction, take the photograph's height
            float yaw = sun.eulerAngles.y;
            sun.rotation = Quaternion.Euler(elevation, yaw, 0f);
            Vector3 toSun = -sun.forward;
            float sceneAzimuth = Mathf.Atan2(toSun.z, toSun.x);
            float rotation = (sceneAzimuth - photoAzimuth) * Mathf.Rad2Deg;

            var mat = new Material(Shader.Find("Skybox/Panoramic")) { name = "HdriSky" };
            mat.SetTexture("_MainTex", tex);
            mat.SetFloat("_Mapping", 1f);       // latitude-longitude
            mat.SetFloat("_ImageType", 0f);     // 360 degrees
            mat.SetFloat("_Rotation", Mathf.Repeat(rotation, 360f));
            mat.SetFloat("_Exposure", 1f);
            mat.EnableKeyword("_MAPPING_LATITUDE_LONGITUDE_LAYOUT");
            return BeachSceneBuilder.SaveAsset(mat, "HdriSky.mat");
        }
    }
}
