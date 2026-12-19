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
        }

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
                RenderSettings.fogColor = Color.Lerp(fogColorWas, Color.Lerp(murkyWaterFog, clearWaterFog, clarity) * Mathf.Clamp(brightness, 0.4f, 1.2f), s);
                // exp-squared fog reaches ~2% visibility at distance = 2 / density
                float density = 2f / Mathf.Max(1f, visibility) * Mathf.Lerp(0.5f, 1f, strength);
                RenderSettings.fogDensity = Mathf.Lerp(fogDensityWas, density, s);
            }
            else
            {
                RestoreFog();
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