using UnityEngine;
using UnityEngine.Rendering;

namespace Aquaphobia
{
    /// <summary>
    /// Switches between the above-water and underwater camera looks when the CAMERA crosses the water surface.
    /// Uses two global URP Volumes (colour grading / vignette) plus scene fog, blended smoothly over
    /// ExposureConfiguration.transitionSeconds. Nothing here moves the camera.
    /// </summary>
    public class UnderwaterEffectController : MonoBehaviour
    {
        public Camera targetCamera;
        public Volume aboveWaterVolume;
        public Volume underwaterVolume;
        [Tooltip("Pool lights that gain a little intensity when the view is submerged.")]
        public Light[] underwaterLights;
        public Color clearWaterFog = new Color(0.035f, 0.20f, 0.32f);
        public Color murkyWaterFog = new Color(0.035f, 0.08f, 0.14f);

        /// <summary>0 = fully above water, 1 = fully underwater look.</summary>
        public float Blend { get; private set; }
        public bool CameraUnderwater { get; private set; }

        WaterController water;
        float[] lightBase;
        bool fogWas;
        Color fogColorWas;
        FogMode fogModeWas;
        float fogDensityWas;
        bool stored;

        void Start()
        {
            water = WaterController.Instance != null ? WaterController.Instance : FindAnyObjectByType<WaterController>();
            if (targetCamera == null) targetCamera = Camera.main;
            if (underwaterLights != null)
            {
                lightBase = new float[underwaterLights.Length];
                for (int i = 0; i < underwaterLights.Length; i++)
                    lightBase[i] = underwaterLights[i] != null ? underwaterLights[i].intensity : 0f;
            }
            StoreFog();
            ambience = GetComponent<UnderwaterAmbience>();
            if (ambience == null) ambience = gameObject.AddComponent<UnderwaterAmbience>();
        }

        UnderwaterAmbience ambience;
        float sunShadowWas = -1f;
        CameraClearFlags clearWas;
        Color backgroundWas;
        bool backgroundSwapped;

        /// <summary>Takes the current fog as the above-water fog (used when the hall haze changes while above water).</summary>
        public void RefreshStoredFog()
        {
            if (Blend <= 0.001f) StoreFog();
        }

        void StoreFog()
        {
            fogWas = RenderSettings.fog;
            fogColorWas = RenderSettings.fogColor;
            fogModeWas = RenderSettings.fogMode;
            fogDensityWas = RenderSettings.fogDensity;
            stored = true;
        }

        void OnDisable()
        {
            RestoreFog();
            SetWaterBackground(false);
        }

        /// <summary>
        /// Under water the camera clears to the fog colour instead of drawing the sky. The far clip plane cuts the
        /// water surface and the seabed off before the horizon, and fog never covers the sky, so a bright line of
        /// sky showed between them at eye level.
        /// </summary>
        void SetWaterBackground(bool on)
        {
            if (targetCamera == null || on == backgroundSwapped) return;
            if (on)
            {
                clearWas = targetCamera.clearFlags;
                backgroundWas = targetCamera.backgroundColor;
                targetCamera.clearFlags = CameraClearFlags.SolidColor;
            }
            else
            {
                targetCamera.clearFlags = clearWas;
                targetCamera.backgroundColor = backgroundWas;
            }
            backgroundSwapped = on;
        }

        void RestoreFog()
        {
            if (!stored) return;
            RenderSettings.fog = fogWas;
            RenderSettings.fogColor = fogColorWas;
            RenderSettings.fogMode = fogModeWas;
            RenderSettings.fogDensity = fogDensityWas;
        }

        void LateUpdate()
        {
            if (water == null || targetCamera == null) return;
            var cfg = ExposureConfiguration.Active;
            float strength = cfg != null ? cfg.underwaterEffectStrength : 0.6f;
            float duration = Mathf.Max(0.2f, cfg != null ? cfg.transitionSeconds : 1.5f);
            float clarity = cfg != null ? cfg.waterClarity : 0.85f;
            float visibility = cfg != null ? cfg.underwaterVisibilityDistance : 14f;
            float brightness = cfg != null ? cfg.lightBrightness : 1f;

            Vector3 camPos = targetCamera.transform.position;
            CameraUnderwater = water.IsPointInWater(camPos - Vector3.up * targetCamera.nearClipPlane);

            float target = CameraUnderwater ? 1f : 0f;
            Blend = Mathf.MoveTowards(Blend, target, Time.unscaledDeltaTime / duration);
            float s = Mathf.SmoothStep(0f, 1f, Blend);

            if (aboveWaterVolume != null) aboveWaterVolume.weight = 1f - s;
            if (underwaterVolume != null) underwaterVolume.weight = s * strength;

            if (s > 0.001f)
            {
                RenderSettings.fog = true;
                RenderSettings.fogMode = FogMode.ExponentialSquared;
                // deeper water is darker and bluer: red and green light are absorbed on the way down
                float dark = ambience != null ? ambience.DepthDarkening : 0f;
                // murky water is greener and closer, not black: sunlight still scatters in it
                Color waterFog = Color.Lerp(murkyWaterFog, clearWaterFog, Mathf.Lerp(0.4f, 1f, clarity)) * Mathf.Clamp(brightness, 0.5f, 1.2f);
                waterFog = new Color(waterFog.r * (1f - dark * 1.2f), waterFog.g * (1f - dark), waterFog.b * (1f - dark * 0.7f));
                // the colour changes first and the density follows: a pale band of air haze stood in the water otherwise
                RenderSettings.fogColor = Color.Lerp(fogColorWas, waterFog, Mathf.Clamp01(s * 6f));
                // exp-squared fog reaches ~2% visibility at distance = 2 / density
                float density = 2f / Mathf.Max(1f, visibility) * Mathf.Lerp(0.5f, 1f, strength);
                RenderSettings.fogDensity = Mathf.Lerp(fogDensityWas, density, s);
            }
            else
            {
                RestoreFog();
            }
            SetWaterBackground(CameraUnderwater);   // at once: the sky showed past the edge of the water surface during the transition
            if (backgroundSwapped) targetCamera.backgroundColor = RenderSettings.fogColor;

            // sunlight scatters in the water: shadows on the seabed are soft and faint, not sharp
            var sun = RenderSettings.sun;
            if (sun != null)
            {
                if (sunShadowWas < 0f) sunShadowWas = sun.shadowStrength;
                sun.shadowStrength = Mathf.Lerp(sunShadowWas, sunShadowWas * 0.4f, s);
            }

            if (underwaterLights != null && lightBase != null)
            {
                for (int i = 0; i < underwaterLights.Length; i++)
                    if (underwaterLights[i] != null)
                        underwaterLights[i].intensity = lightBase[i] * brightness * Mathf.Lerp(1f, 1.12f, s);
            }
        }
    }
}