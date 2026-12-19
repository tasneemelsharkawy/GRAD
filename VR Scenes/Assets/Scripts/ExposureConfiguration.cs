using System;
using System.Text;
using UnityEngine;

namespace Aquaphobia
{
    public enum StartLocation
    {
        Reception,
        ChangingCorridor,
        PoolHallEntrance,
        PoolsideFar,
        PoolEdge,
        PoolSteps,
        ShallowWater
    }

    public enum CameraImmersionMode
    {
        /// <summary>The camera never goes below the water surface.</summary>
        SurfaceOnly,
        /// <summary>The participant may OPTIONALLY lower their view below the surface (hold Ctrl or C) while wading.</summary>
        AllowSubmergedView
    }

    /// <summary>
    /// Therapist-facing configuration. Create copies via Assets > Create > Aquaphobia > Exposure Configuration
    /// and assign one to EnvironmentManager. Every value is set by hand: nothing in the project changes these
    /// values automatically and difficulty never increases on its own.
    /// Changes made in the inspector during Play Mode are applied live (water level changes are eased in slowly).
    /// </summary>
    [CreateAssetMenu(fileName = "ExposureConfiguration", menuName = "Aquaphobia/Exposure Configuration")]
    public class ExposureConfiguration : ScriptableObject
    {
        /// <summary>The configuration currently in use (set by EnvironmentManager).</summary>
        public static ExposureConfiguration Active { get; set; }

        [Header("Scenario")]
        public string scenarioName = "Scenario";
        [TextArea(2, 5)] public string scenarioDescription = "";
        [Tooltip("Planned length in minutes. 0 = no time limit. Reaching it only shows a gentle note; nothing ends automatically.")]
        [Min(0f)] public float scenarioDurationMinutes = 10f;
        [Tooltip("Where the participant starts.")]
        public StartLocation startLocation = StartLocation.Reception;

        [Header("Water depth")]
        [Tooltip("Water surface relative to the pool edge in metres. 0 = full to the brim, negative = lower. Changes are eased in slowly.")]
        [Range(-1.2f, 0f)] public float waterLevelFromRim = -0.15f;
        [Tooltip("Allow the participant to unlock the pool steps and wade in. Off = poolside exposure only.")]
        public bool allowWaterEntry = false;
        [Tooltip("Deepest water the participant can walk into, in metres. They cannot walk deeper than this.")]
        [Range(0.2f, 1.5f)] public float maxWadingDepth = 0.6f;
        [Tooltip("Free swimming in deep water (needs water entry on). The participant can move in all directions and dive. Off = wading only.")]
        public bool allowSwimming = false;

        [Header("Distance from water")]
        [Tooltip("Closest the participant can get to the water's edge, in metres. 0 = up to the edge. Values above 0 also lock water entry.")]
        [Range(0f, 15f)] public float minDistanceFromWater = 0f;

        [Header("Water visibility")]
        [Tooltip("1 = crystal clear (floor easily visible), 0 = murky.")]
        [Range(0f, 1f)] public float waterClarity = 0.75f;
        [Range(0f, 1f)] public float surfaceReflectivity = 0.3f;
        [Tooltip("0 = very calm surface, 1 = clearly rippled.")]
        [Range(0f, 1f)] public float rippleStrength = 0.15f;
        [Tooltip("How far you can see when your view is below the surface, in metres.")]
        [Range(2f, 30f)] public float underwaterVisibilityDistance = 22f;

        [Header("Environmental sounds")]
        public bool environmentalSoundsEnabled = true;
        [Range(0f, 1f)] public float ambientVolume = 0.35f;
        [Range(0f, 1f)] public float waterSoundVolume = 0.35f;

        [Header("Breathing guidance (optional)")]
        [Tooltip("A soft rising tone guides breathing in, a falling tone guides breathing out, while the participant is in the water.")]
        public bool breathingGuidanceEnabled = false;
        [Tooltip("Length of one full breath (in + out) in seconds. About 40% of it is breathing in.")]
        [Range(4f, 20f)] public float breathCycleSeconds = 10f;

        [Header("Camera immersion")]
        public CameraImmersionMode immersionMode = CameraImmersionMode.SurfaceOnly;
        [Tooltip("Strength of the underwater tint, vignette and fog when the view is submerged.")]
        [Range(0f, 1f)] public float underwaterEffectStrength = 0.6f;
        [Tooltip("Seconds used to fade between above-water and underwater looks.")]
        [Range(0.5f, 4f)] public float transitionSeconds = 1.5f;

        [Header("Lighting")]
        [Range(0.3f, 1.5f)] public float lightBrightness = 0.75f;

        [Header("Participant interface")]
        public bool showDepthReadout = true;
        public bool enableDiscomfortRating = true;
        [Tooltip("Show a gentle rating prompt every N minutes. 0 = only when the participant opens it (R key or pause menu).")]
        [Min(0f)] public float discomfortPromptIntervalMinutes = 0f;

        /// <summary>Raised whenever a value changes (inspector edits, or NotifyChanged()).</summary>
        public event Action Changed;

        public void NotifyChanged() { Changed?.Invoke(); }

        void OnValidate() { Changed?.Invoke(); }

        public bool WaterEntryEffectivelyAllowed => allowWaterEntry && minDistanceFromWater <= 0.01f;
        public bool SwimmingEnabled => allowSwimming && WaterEntryEffectivelyAllowed;

        public string BuildSummary()
        {
            var sb = new StringBuilder();
            sb.AppendLine(string.IsNullOrEmpty(scenarioName) ? "Scenario" : scenarioName);
            if (!string.IsNullOrEmpty(scenarioDescription)) sb.AppendLine(scenarioDescription);
            sb.AppendLine();
            sb.AppendLine($"Water level: {Mathf.Abs(waterLevelFromRim) * 100f:0} cm below the pool edge");
            sb.AppendLine(WaterEntryEffectivelyAllowed
                ? $"Water entry: optional, wading up to {maxWadingDepth:0.0} m"
                : "Water entry: switched off for this scenario");
            sb.AppendLine(minDistanceFromWater > 0.01f
                ? $"Closest approach to the water: {minDistanceFromWater:0.0} m"
                : "Closest approach to the water: up to the edge");
            sb.AppendLine(immersionMode == CameraImmersionMode.AllowSubmergedView
                ? "Underwater view: optional (hold Ctrl or C while wading)"
                : "Underwater view: off");
            sb.AppendLine(scenarioDurationMinutes > 0f
                ? $"Planned time: {scenarioDurationMinutes:0.#} minutes (no automatic end)"
                : "Planned time: no limit");
            return sb.ToString();
        }

        [ContextMenu("Reset to gentle defaults")]
        void ResetToGentleDefaults()
        {
            waterLevelFromRim = -0.15f;
            allowWaterEntry = false;
            maxWadingDepth = 0.6f;
            minDistanceFromWater = 3f;
            waterClarity = 0.75f;
            surfaceReflectivity = 0.3f;
            rippleStrength = 0.15f;
            underwaterVisibilityDistance = 14f;
            environmentalSoundsEnabled = true;
            ambientVolume = 0.3f;
            waterSoundVolume = 0.25f;
            immersionMode = CameraImmersionMode.SurfaceOnly;
            underwaterEffectStrength = 0.5f;
            transitionSeconds = 2f;
            lightBrightness = 0.75f;
            NotifyChanged();
        }
    }
}