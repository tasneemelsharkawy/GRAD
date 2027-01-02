using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;

namespace Aquaphobia
{
    /// <summary>
    /// Visual realism for the indoor pool, applied at runtime so the generated scene is never edited:
    ///  - a generated tileable ripple normal map for the water shader (fine, irregular ripples instead of stripes);
    ///  - the water's reflection probe box-projected over the whole hall, so the surface mirrors the walls,
    ///    windows and ceiling panels in the right places (re-captured when lighting or weather changes);
    ///  - three-colour ambient light (cooler from above, bluish bounce from the pool below) instead of one flat grey;
    ///  - a faint humid haze in the hall;
    ///  - gentler exposure, a little contrast and a cool white balance in the above-water look.
    /// Everything follows the therapist's lighting setting. On Meta Quest bloom stays off to protect frame rate.
    /// Outdoors (a scene with an outdoor AquaphobiaSite, the beach) it uses sea colours, sky light, a sea haze that
    /// hides the horizon edge and a reflection probe that captures the sky instead of a hall.
    /// </summary>
    public class AquaphobiaLook : MonoBehaviour
    {
        [Header("Pool hall (generated scene)")]
        public Vector3 hallCenter = new Vector3(0f, 4.5f, 16f);
        public Vector3 hallSize = new Vector3(32f, 9.3f, 44f);

        [Header("Ambient light at normal brightness")]
        public Color ambientSky = new Color(0.58f, 0.63f, 0.70f);
        public Color ambientEquator = new Color(0.42f, 0.45f, 0.48f);
        public Color ambientGround = new Color(0.16f, 0.25f, 0.29f);

        [Header("Humid hall air")]
        public Color hazeColor = new Color(0.80f, 0.85f, 0.89f);
        public float hazeDensity = 0.0055f;

        [Header("Water")]
        public float rippleTiling = 3.5f;
        public float lightGlints = 0.8f;
        public float surfaceGloss = 0.93f;

        const float NormalBrightness = 0.85f;   // ExposureConfiguration.lightBrightness for "NORMAL"

        WaterController water;
        UnderwaterEffectController underwater;
        AquaphobiaEnvironment env;
        ExposureConfiguration cfg;
        float refreshAt = -1f;
        Color appliedSky = Color.clear;
        static Texture2D rippleMap;
        Volume lookVolume;
        Material causticsMat, waterMat;
        readonly System.Collections.Generic.List<Renderer> causticRenderers = new System.Collections.Generic.List<Renderer>();
        readonly System.Collections.Generic.List<GameObject> causticOverlays = new System.Collections.Generic.List<GameObject>();
        VolumeProfile lookProfile;

        bool outdoor;

        void Start()
        {
            outdoor = AquaphobiaSite.IsOutdoor;
            if (outdoor)
            {
                ambientSky = new Color(0.60f, 0.70f, 0.84f);
                ambientEquator = new Color(0.62f, 0.64f, 0.64f);
                ambientGround = new Color(0.46f, 0.41f, 0.33f);   // light bounced off the sand
                hazeColor = new Color(0.74f, 0.82f, 0.90f);
                hazeDensity = 0.0022f;
                rippleTiling = 1.4f;
                lightGlints = 0.9f;
                surfaceGloss = 0.95f;
            }
            water = FindAnyObjectByType<WaterController>();
            underwater = FindAnyObjectByType<UnderwaterEffectController>();
            env = AquaphobiaEnvironment.Instance;
            cfg = ExposureConfiguration.Active;
            if (env != null) env.SettingsChanged += ScheduleRefresh;
            if (cfg != null) cfg.Changed += ScheduleRefresh;

            SetupWater();
            SetupCaustics();
            SetupReflections();
            SetupPost();
            ApplyAmbient();
            ApplyHaze();
            ScheduleRefresh();
        }

        void OnDestroy()
        {
            if (env != null) env.SettingsChanged -= ScheduleRefresh;
            if (cfg != null) cfg.Changed -= ScheduleRefresh;
            CleanupPost();
            CleanupCaustics();
        }

        float Brightness => (cfg != null ? cfg.lightBrightness : NormalBrightness) / NormalBrightness;

        void ScheduleRefresh()
        {
            // lights and the sky ease to new values, so capture the reflections once they have settled
            refreshAt = Time.unscaledTime + 2.5f;
        }

        void LateUpdate()
        {
            UpdateCaustics();

            // our layer fades out with the above-water look when the camera goes under
            if (lookVolume != null && underwater != null && underwater.aboveWaterVolume != null)
                lookVolume.weight = underwater.aboveWaterVolume.weight;

            // EnvironmentManager writes a flat ambient colour when the configuration changes: keep the three-colour look
            if (RenderSettings.ambientMode != AmbientMode.Trilight || RenderSettings.ambientSkyColor != appliedSky)
                ApplyAmbient();

            if (refreshAt > 0f && Time.unscaledTime >= refreshAt)
            {
                refreshAt = -1f;
                ApplyHaze();
                if (water != null) water.RefreshReflections();
            }
        }

        // ------------------------------------------------------------------ water

        void SetupWater()
        {
            if (water == null || water.surfaceRenderer == null) return;
            var mat = water.surfaceRenderer.sharedMaterial;   // WaterController's own instance
            if (mat == null) return;
            waterMat = mat;
            if (rippleMap == null) rippleMap = BuildRippleMap(256);
            if (mat.HasProperty("_NormalMap")) mat.SetTexture("_NormalMap", rippleMap);
            if (mat.HasProperty("_NormalTiling")) mat.SetFloat("_NormalTiling", rippleTiling);
            if (mat.HasProperty("_SpecularStrength")) mat.SetFloat("_SpecularStrength", lightGlints);
            if (mat.HasProperty("_Gloss")) mat.SetFloat("_Gloss", surfaceGloss);

            if (outdoor)
            {
                // sea water: green-turquoise over the sand, deep blue further out
                water.shallowColor = new Color(0.14f, 0.52f, 0.52f, 1f);
                water.deepColor = new Color(0.02f, 0.23f, 0.37f, 1f);
                water.undersideColor = new Color(0.10f, 0.38f, 0.45f, 1f);
            }
            else
            {
                // clear, lit pool water: light tiles make it turquoise, not navy (murky water still comes from the clarity setting)
                water.shallowColor = new Color(0.10f, 0.50f, 0.60f, 1f);
                water.deepColor = new Color(0.03f, 0.23f, 0.36f, 1f);
                water.undersideColor = new Color(0.06f, 0.27f, 0.34f, 1f);
            }
            water.ApplyVisuals();
        }

        /// <summary>
        /// Tileable ripple normals: a sum of waves whose wave vectors are whole numbers of cycles across the texture,
        /// with amplitude falling off with frequency, so the pattern looks like natural chop and repeats seamlessly.
        /// </summary>
        static Texture2D BuildRippleMap(int size)
        {
            var rnd = new System.Random(20261219);
            const int waveCount = 30;
            var kx = new float[waveCount];
            var ky = new float[waveCount];
            var amp = new float[waveCount];
            var phase = new float[waveCount];
            float twoPi = Mathf.PI * 2f;
            for (int i = 0; i < waveCount; i++)
            {
                int a, b;
                do
                {
                    float r = Mathf.Lerp(2f, 20f, Mathf.Pow((float)rnd.NextDouble(), 0.8f));
                    float ang = (float)rnd.NextDouble() * twoPi;
                    a = Mathf.RoundToInt(r * Mathf.Cos(ang));
                    b = Mathf.RoundToInt(r * Mathf.Sin(ang));
                } while (a == 0 && b == 0);
                float len = Mathf.Sqrt(a * a + b * b);
                kx[i] = twoPi * a / size;
                ky[i] = twoPi * b / size;
                amp[i] = 1f / Mathf.Pow(len, 1.6f);
                phase[i] = (float)rnd.NextDouble() * twoPi;
            }

            var dx = new float[size * size];
            var dy = new float[size * size];
            float maxSlope = 1e-5f;
            for (int y = 0; y < size; y++)
                for (int x = 0; x < size; x++)
                {
                    float sx = 0f, sy = 0f;
                    for (int i = 0; i < waveCount; i++)
                    {
                        float c = amp[i] * Mathf.Cos(kx[i] * x + ky[i] * y + phase[i]);
                        sx += c * kx[i];
                        sy += c * ky[i];
                    }
                    int idx = y * size + x;
                    dx[idx] = sx;
                    dy[idx] = sy;
                    maxSlope = Mathf.Max(maxSlope, Mathf.Sqrt(sx * sx + sy * sy));
                }

            float scale = 0.85f / maxSlope;   // steepest ripple ~40 degrees before the shader's strength scaling
            var pixels = new Color32[size * size];
            for (int i = 0; i < pixels.Length; i++)
            {
                var n = new Vector3(-dx[i] * scale, -dy[i] * scale, 1f).normalized;
                pixels[i] = new Color32((byte)(n.x * 127.5f + 127.5f), (byte)(n.y * 127.5f + 127.5f), (byte)(n.z * 127.5f + 127.5f), 255);
            }

            var tex = new Texture2D(size, size, TextureFormat.RGBA32, true, true)
            {
                name = "AquaphobiaRippleNormals",
                wrapMode = TextureWrapMode.Repeat,
                filterMode = FilterMode.Trilinear,
                anisoLevel = 4
            };
            tex.SetPixels32(pixels);
            tex.Apply(true, true);
            return tex;
        }

        // ------------------------------------------------------------------ caustics

        /// <summary>
        /// Adds the water shader's caustics pass (as a second material) to the pool floor, walls, steps and lane lines:
        /// every opaque renderer that reaches below the rim inside the pool. The pass only draws below the water line.
        /// </summary>
        void SetupCaustics()
        {
            if (water == null || waterMat == null) return;
            waterMat.SetShaderPassEnabled("SRPDefaultUnlit", false);   // the water surface draws only itself

            causticsMat = new Material(waterMat.shader) { name = "PoolCaustics (runtime)", renderQueue = 2050 };
            causticsMat.CopyPropertiesFromMaterial(waterMat);
            causticsMat.SetShaderPassEnabled("SRPDefaultUnlit", true);
            causticsMat.SetShaderPassEnabled("UniversalForward", false);   // after the copy: draw the caustics pass only
            causticsMat.renderQueue = 2050;   // with the opaques: the water sees it through refraction

            var min = water.poolMinXZ - Vector2.one * 0.6f;
            var max = water.poolMaxXZ + Vector2.one * 0.6f;
            Transform playerRoot = EnvironmentManager.Instance != null && EnvironmentManager.Instance.player != null
                ? EnvironmentManager.Instance.player.transform : null;
            foreach (var r in FindObjectsByType<MeshRenderer>(FindObjectsSortMode.None))
            {
                if (!r.enabled || r == water.surfaceRenderer) continue;
                if (playerRoot != null && r.transform.IsChildOf(playerRoot)) continue;
                // things with levels of detail: caustics only on the nearest level, the others are too far to show them
                if (r.name.StartsWith("LOD") && r.name != "LOD0" && r.GetComponentInParent<LODGroup>() != null) continue;
                var b = r.bounds;
                if (b.min.y > water.rimY - 0.05f) continue;
                if (b.center.x < min.x || b.center.x > max.x || b.center.z < min.y || b.center.z > max.y) continue;
                var shared = r.sharedMaterials;
                if (shared.Length == 0 || shared[0] == null || shared[0].renderQueue >= 2450) continue;
                var filter = r.GetComponent<MeshFilter>();
                if (shared.Length > 1 && filter != null && filter.sharedMesh != null)
                {
                    // an extra material only draws the last sub-mesh (on the beach that is the rocks, not the sand):
                    // a child renderer draws the caustics over every sub-mesh instead
                    var overlay = new GameObject("Caustics (runtime)");
                    overlay.transform.SetParent(r.transform, false);
                    overlay.AddComponent<MeshFilter>().sharedMesh = filter.sharedMesh;
                    var or = overlay.AddComponent<MeshRenderer>();
                    var overlayMats = new Material[filter.sharedMesh.subMeshCount];
                    for (int i = 0; i < overlayMats.Length; i++) overlayMats[i] = causticsMat;
                    or.sharedMaterials = overlayMats;
                    or.shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off;
                    causticOverlays.Add(overlay);
                    continue;
                }
                var mats = new Material[shared.Length + 1];
                shared.CopyTo(mats, 0);
                mats[shared.Length] = causticsMat;
                r.sharedMaterials = mats;
                causticRenderers.Add(r);
            }
        }

        void UpdateCaustics()
        {
            if (causticsMat == null || water == null || waterMat == null) return;
            causticsMat.SetFloat("_WaterLevelY", water.SurfaceY);
            causticsMat.SetFloat("_CausticStrength", water.Hidden ? 0f : waterMat.GetFloat("_CausticStrength") * Mathf.Clamp(Brightness, 0.4f, 1.3f));
            causticsMat.SetFloat("_WaveSpeed", waterMat.GetFloat("_WaveSpeed"));
        }

        void CleanupCaustics()
        {
            foreach (var r in causticRenderers)
            {
                if (r == null) continue;
                var shared = r.sharedMaterials;
                if (shared.Length > 1 && shared[shared.Length - 1] == causticsMat)
                {
                    var mats = new Material[shared.Length - 1];
                    System.Array.Copy(shared, mats, mats.Length);
                    r.sharedMaterials = mats;
                }
            }
            causticRenderers.Clear();
            foreach (var o in causticOverlays) if (o != null) Destroy(o);
            causticOverlays.Clear();
            if (causticsMat != null) Destroy(causticsMat);
            causticsMat = null;
        }

        // ------------------------------------------------------------------ reflections

        void SetupReflections()
        {
            if (water == null || water.reflectionProbe == null) return;
            var probe = water.reflectionProbe;
            if (outdoor)
            {
                // open sky: an infinite (not box-projected) capture of the sky, the coast and the beach
                probe.boxProjection = false;
                probe.importance = 2;
                probe.hdr = true;
                probe.resolution = 256;
                probe.size = new Vector3(3000f, 800f, 3000f);
                probe.center = Vector3.zero;
                return;
            }
            // captured from the water surface (water hidden during capture), projected onto the hall's box so that
            // reflections of the walls, windows and ceiling panels sit where they should; the deck tiles and metal
            // rails inside the hall use it as well
            probe.boxProjection = true;
            probe.importance = 2;
            probe.hdr = true;
            probe.resolution = 256;
            probe.size = hallSize;
            probe.center = hallCenter - probe.transform.position;
            probe.blendDistance = 1f;
        }

        // ------------------------------------------------------------------ light, haze, post-processing

        void ApplyAmbient()
        {
            float b = Brightness;
            appliedSky = ambientSky * b;
            RenderSettings.ambientMode = AmbientMode.Trilight;
            RenderSettings.ambientSkyColor = appliedSky;
            RenderSettings.ambientEquatorColor = ambientEquator * b;
            RenderSettings.ambientGroundColor = ambientGround * b;
        }

        void ApplyHaze()
        {
            // the underwater look owns the fog while the camera is under water; it restores what is stored here
            if (underwater != null && underwater.Blend > 0.001f) { ScheduleRefresh(); return; }
            RenderSettings.fog = true;
            RenderSettings.fogMode = FogMode.Exponential;
            RenderSettings.fogColor = hazeColor * Mathf.Clamp(Brightness, 0.45f, 1.2f);
            RenderSettings.fogDensity = hazeDensity;
            if (underwater != null) underwater.RefreshStoredFog();
        }

        void SetupPost()
        {
            if (underwater == null || underwater.aboveWaterVolume == null) return;
            // Our own layer on top of the generated above-water look. The generated profile is never copied or
            // changed (copying it through Volume.profile left destroyed components behind when Play Mode ended).
            lookProfile = ScriptableObject.CreateInstance<VolumeProfile>();
            lookProfile.name = "AquaphobiaLook (runtime)";

            var colour = lookProfile.Add<ColorAdjustments>(true);
            colour.postExposure.Override(outdoor ? 0f : -0.05f);
            colour.contrast.Override(14f);
            colour.saturation.Override(8f);

            var wb = lookProfile.Add<WhiteBalance>(true);
            wb.temperature.Override(outdoor ? 2f : -6f);   // warm sunlight outside, cool LED hall light inside

            var bloom = lookProfile.Add<Bloom>(true);
            if (outdoor)
            {
                // a gentle glow on the sun's highlights on the water and the white foam; cheap enough for Quest
                bloom.intensity.Override(0.2f);
                bloom.threshold.Override(1.25f);   // only real highlights glow, never a brightly lit shark or wall
                bloom.scatter.Override(0.55f);
                bloom.highQualityFiltering.Override(false);
                bloom.downscale.Override(BloomDownscaleMode.Quarter);
                bloom.maxIterations.Override(Application.isMobilePlatform ? 4 : 6);
                // soft, sunny grading: shadows a touch cooler, highlights a touch warmer
                var grade = lookProfile.Add<LiftGammaGain>(true);
                grade.lift.Override(new Vector4(0.98f, 1.0f, 1.03f, 0f));
                grade.gain.Override(new Vector4(1.03f, 1.01f, 0.98f, 0f));
            }
            else if (Application.isMobilePlatform) bloom.intensity.Override(0f);   // Quest indoors: keep the frame budget for the water
            else
            {
                bloom.intensity.Override(0.15f);   // a hint of glow on the light panels, not on the water sparkles
                bloom.threshold.Override(1.3f);
                bloom.scatter.Override(0.5f);
            }

            var vignette = lookProfile.Add<Vignette>(true);
            vignette.intensity.Override(0.12f);

            var go = new GameObject("AquaphobiaLookVolume");
            go.transform.SetParent(underwater.aboveWaterVolume.transform.parent, false);
            lookVolume = go.AddComponent<Volume>();
            lookVolume.isGlobal = true;
            lookVolume.priority = 0.5f;   // above the generated above-water look, below the underwater look
            lookVolume.sharedProfile = lookProfile;
            lookVolume.weight = underwater.aboveWaterVolume.weight;
        }

        void OnDisable()
        {
            if (lookVolume != null) lookVolume.enabled = false;
        }

        void OnEnable()
        {
            if (lookVolume != null) lookVolume.enabled = true;
        }

        void CleanupPost()
        {
            if (lookVolume != null) Destroy(lookVolume.gameObject);
            lookVolume = null;
            if (lookProfile != null)
            {
                foreach (var c in lookProfile.components) if (c != null) Destroy(c);
                Destroy(lookProfile);
            }
            lookProfile = null;
        }
    }
}
