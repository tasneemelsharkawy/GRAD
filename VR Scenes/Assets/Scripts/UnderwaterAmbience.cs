using UnityEngine;

namespace Aquaphobia
{
    /// <summary>
    /// What makes the water read as water once the camera is under it (added by UnderwaterEffectController):
    ///  - drifting particles (suspended sand and plankton) around the camera, catching the light;
    ///  - in the outdoor scenes, sunlight shafts slanting down from the surface, swaying slowly. They are anchored to
    ///    fixed places in the world (not to the head), so they stay put when the patient looks around in VR;
    ///  - darker, bluer water the deeper the camera goes (UnderwaterEffectController reads DepthDarkening).
    /// Everything fades with the underwater blend, so surfacing and diving stay smooth.
    /// </summary>
    public class UnderwaterAmbience : MonoBehaviour
    {
        public Camera targetCamera;
        [Tooltip("Shaft cell size (m): one shaft at most per cell, around the camera.")]
        public float shaftSpacing = 5f;
        public float shaftRadius = 16f;
        public float shaftLength = 11f;

        UnderwaterEffectController effect;
        WaterController water;
        ParticleSystem motes;
        ParticleSystemRenderer motesRenderer;
        Mesh shaftMesh;
        MeshRenderer shaftRenderer;
        Material shaftMat, moteMat;
        Vector3[] verts;
        Color[] colors;
        bool outdoor;

        /// <summary>0-1: how much the water darkens at the camera's depth (deep sea, murky water).</summary>
        public float DepthDarkening { get; private set; }

        void Start()
        {
            effect = GetComponent<UnderwaterEffectController>();
            water = WaterController.Instance;
            outdoor = AquaphobiaSite.IsOutdoor;
            var shader = Resources.Load<Shader>("AquaphobiaUnderwaterGlow");
            if (shader == null) { enabled = false; return; }

            moteMat = new Material(shader) { name = "UnderwaterMotes (runtime)" };
            moteMat.SetFloat("_Mode", 1f);
            moteMat.SetTexture("_MainTex", SoftDot());
            moteMat.SetColor("_Color", new Color(0.55f, 0.75f, 0.72f, 0.55f));
            BuildMotes();

            if (outdoor)
            {
                shaftMat = new Material(shader) { name = "UnderwaterShafts (runtime)" };
                shaftMat.SetFloat("_Mode", 0f);
                var go = new GameObject("UnderwaterLightShafts");
                go.transform.SetParent(transform, false);
                go.transform.SetPositionAndRotation(Vector3.zero, Quaternion.identity);   // vertices are in world space
                go.transform.localScale = Vector3.one;
                shaftMesh = new Mesh { name = "LightShafts" };
                shaftMesh.MarkDynamic();
                go.AddComponent<MeshFilter>().sharedMesh = shaftMesh;
                shaftRenderer = go.AddComponent<MeshRenderer>();
                shaftRenderer.sharedMaterial = shaftMat;
                shaftRenderer.shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off;
                shaftRenderer.receiveShadows = false;
                int maxShafts = Mathf.CeilToInt(shaftRadius * 2f / shaftSpacing + 1f);
                maxShafts *= maxShafts;
                verts = new Vector3[maxShafts * 4];
                colors = new Color[maxShafts * 4];
                var uvs = new Vector2[maxShafts * 4];
                var tris = new int[maxShafts * 6];
                for (int i = 0; i < maxShafts; i++)
                {
                    uvs[i * 4] = new Vector2(0, 0); uvs[i * 4 + 1] = new Vector2(1, 0); uvs[i * 4 + 2] = new Vector2(0, 1); uvs[i * 4 + 3] = new Vector2(1, 1);
                    tris[i * 6] = i * 4; tris[i * 6 + 1] = i * 4 + 1; tris[i * 6 + 2] = i * 4 + 2;
                    tris[i * 6 + 3] = i * 4 + 2; tris[i * 6 + 4] = i * 4 + 1; tris[i * 6 + 5] = i * 4 + 3;
                }
                shaftMesh.vertices = verts;
                shaftMesh.colors = colors;
                shaftMesh.uv = uvs;
                shaftMesh.triangles = tris;
            }
        }

        void BuildMotes()
        {
            var go = new GameObject("UnderwaterParticles");
            go.transform.SetParent(transform, false);
            motes = go.AddComponent<ParticleSystem>();
            motes.Stop(true, ParticleSystemStopBehavior.StopEmittingAndClear);
            var main = motes.main;
            main.loop = true;
            main.playOnAwake = false;
            main.maxParticles = 450;
            main.startLifetime = new ParticleSystem.MinMaxCurve(6f, 11f);
            main.startSpeed = new ParticleSystem.MinMaxCurve(0.01f, 0.06f);
            main.startSize = new ParticleSystem.MinMaxCurve(0.008f, 0.03f);
            main.startColor = new ParticleSystem.MinMaxGradient(new Color(1f, 1f, 1f, 0.5f), new Color(1f, 1f, 1f, 1f));
            main.simulationSpace = ParticleSystemSimulationSpace.World;
            main.gravityModifier = 0.002f;
            var emission = motes.emission;
            emission.rateOverTime = 55f;
            var shape = motes.shape;
            shape.shapeType = ParticleSystemShapeType.Box;
            shape.scale = new Vector3(10f, 6f, 10f);
            var noise = motes.noise;
            noise.enabled = true;
            noise.strength = 0.05f;
            noise.frequency = 0.25f;
            noise.scrollSpeed = 0.1f;
            var fade = motes.colorOverLifetime;
            fade.enabled = true;
            var g = new Gradient();
            g.SetKeys(new[] { new GradientColorKey(Color.white, 0f), new GradientColorKey(Color.white, 1f) },
                      new[] { new GradientAlphaKey(0f, 0f), new GradientAlphaKey(1f, 0.2f), new GradientAlphaKey(1f, 0.8f), new GradientAlphaKey(0f, 1f) });
            fade.color = g;
            motesRenderer = go.GetComponent<ParticleSystemRenderer>();
            motesRenderer.sharedMaterial = moteMat;
            motesRenderer.renderMode = ParticleSystemRenderMode.Billboard;
            motesRenderer.shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off;
            motesRenderer.receiveShadows = false;
            motesRenderer.enabled = false;
        }

        static Texture2D SoftDot()
        {
            const int n = 32;
            var tex = new Texture2D(n, n, TextureFormat.RGBA32, false) { name = "SoftDot", wrapMode = TextureWrapMode.Clamp };
            for (int y = 0; y < n; y++)
                for (int x = 0; x < n; x++)
                {
                    float d = Vector2.Distance(new Vector2(x + 0.5f, y + 0.5f), new Vector2(n * 0.5f, n * 0.5f)) / (n * 0.5f);
                    float a = Mathf.Clamp01(1f - d);
                    tex.SetPixel(x, y, new Color(1f, 1f, 1f, a * a));
                }
            tex.Apply();
            return tex;
        }

        static float Hash(int x, int z, int k)
        {
            float v = Mathf.Sin(x * 127.1f + z * 311.7f + k * 74.7f) * 43758.5453f;
            return v - Mathf.Floor(v);
        }

        void LateUpdate()
        {
            if (targetCamera == null && effect != null) targetCamera = effect.targetCamera;
            if (water == null) water = WaterController.Instance;
            if (targetCamera == null || water == null) return;
            float blend = effect != null ? Mathf.SmoothStep(0f, 1f, effect.Blend) : 0f;
            Vector3 cam = targetCamera.transform.position;
            float depth = Mathf.Max(0f, water.SurfaceY - cam.y);
            var cfg = ExposureConfiguration.Active;
            float clarity = cfg != null ? cfg.waterClarity : 0.85f;
            float brightness = cfg != null ? cfg.lightBrightness : 1f;
            DepthDarkening = Mathf.Clamp01(depth / 45f) * 0.45f;   // 12 m down is still blue, not black

            // particles: an emitter box around the camera, kept under the surface
            bool show = blend > 0.01f;
            if (motes != null)
            {
                motesRenderer.enabled = show;
                if (show && !motes.isPlaying) motes.Play();
                if (!show && motes.isPlaying) motes.Stop(true, ParticleSystemStopBehavior.StopEmittingAndClear);
                float top = water.SurfaceY - 3.1f;
                motes.transform.position = new Vector3(cam.x, Mathf.Min(cam.y, top), cam.z);
                // more suspended matter in murky water; dimmer with depth and in dim light
                var emission = motes.emission;
                emission.rateOverTime = Mathf.Lerp(90f, 40f, clarity);
                moteMat.SetColor("_Color", new Color(0.65f, 0.85f, 0.82f, 0.85f * blend * brightness * (1f - DepthDarkening)));
            }

            if (shaftMesh != null)
            {
                shaftRenderer.enabled = show;
                if (show) UpdateShafts(cam, blend * brightness * Mathf.Lerp(0.5f, 1f, clarity) * (1f - DepthDarkening));
            }
        }

        void UpdateShafts(Vector3 cam, float strength)
        {
            // slanting along the refracted sunlight (steeper than the sun itself)
            Vector3 sunDir = RenderSettings.sun != null ? -RenderSettings.sun.transform.forward : Vector3.up;
            Vector3 axis = new Vector3(-sunDir.x * 0.45f, -1f, -sunDir.z * 0.45f).normalized;
            float t = Time.time;
            float surface = water.SurfaceY - 0.05f;
            int n = 0;
            int cx0 = Mathf.FloorToInt((cam.x - shaftRadius) / shaftSpacing), cx1 = Mathf.FloorToInt((cam.x + shaftRadius) / shaftSpacing);
            int cz0 = Mathf.FloorToInt((cam.z - shaftRadius) / shaftSpacing), cz1 = Mathf.FloorToInt((cam.z + shaftRadius) / shaftSpacing);
            int max = verts.Length / 4;
            for (int cx = cx0; cx <= cx1; cx++)
                for (int cz = cz0; cz <= cz1; cz++)
                {
                    if (n >= max) break;
                    if (Hash(cx, cz, 0) < 0.35f) continue;   // not every cell has a shaft
                    var top = new Vector3((cx + Hash(cx, cz, 1)) * shaftSpacing, surface, (cz + Hash(cx, cz, 2)) * shaftSpacing);
                    top.x += Mathf.Sin(t * 0.21f + cx) * 0.4f;   // the surface moves: shafts sway a little
                    top.z += Mathf.Cos(t * 0.17f + cz) * 0.4f;
                    float flat = new Vector2(top.x - cam.x, top.z - cam.z).magnitude;
                    float near = Mathf.Clamp01((shaftRadius - flat) / 4f) * Mathf.Clamp01((flat - 0.8f) / 2f);   // fade at the edge and right at the camera
                    float width = Mathf.Lerp(0.35f, 1.6f, Hash(cx, cz, 3));
                    float length = shaftLength * Mathf.Lerp(0.6f, 1.2f, Hash(cx, cz, 4));
                    float flicker = 0.55f + 0.45f * Mathf.Sin(t * Mathf.Lerp(0.4f, 1.1f, Hash(cx, cz, 5)) + cx * 1.7f + cz);
                    Vector3 bottom = top + axis * length;
                    Vector3 mid = (top + bottom) * 0.5f;
                    Vector3 side = Vector3.Cross(axis, cam - mid);
                    side = side.sqrMagnitude > 0.0001f ? side.normalized * (width * 0.5f) : Vector3.right * (width * 0.5f);
                    int k = n * 4;
                    verts[k] = top - side; verts[k + 1] = top + side;
                    verts[k + 2] = bottom - side * 1.6f; verts[k + 3] = bottom + side * 1.6f;   // light spreads as it goes down
                    var c = new Color(1f, 1f, 1f, 0.42f * strength * near * flicker);
                    colors[k] = colors[k + 1] = colors[k + 2] = colors[k + 3] = c;
                    n++;
                }
            for (int k = n * 4; k < verts.Length; k++) { verts[k] = cam; colors[k] = Color.clear; }
            shaftMesh.vertices = verts;
            shaftMesh.colors = colors;
            shaftMesh.bounds = new Bounds(cam, Vector3.one * (shaftRadius * 2f + shaftLength * 2f));
            Color sunCol = RenderSettings.sun != null ? RenderSettings.sun.color * Mathf.Clamp01(RenderSettings.sun.intensity) : Color.white;
            shaftMat.SetColor("_Color", new Color(0.55f, 0.85f, 0.85f) * sunCol);
        }
    }
}
