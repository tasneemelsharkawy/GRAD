using System;
using System.Text;
using UnityEngine;

namespace Aquaphobia
{
    /// <summary>
    /// Owns the therapist configuration and applies it to the scene: lighting, environmental audio, start location,
    /// water-entry lock and the scenario timer. Assign your ExposureConfiguration asset to "configuration".
    /// Nothing here ever raises intensity on its own.
    /// </summary>
    [DefaultExecutionOrder(-100)]
    public class EnvironmentManager : MonoBehaviour
    {
        [Serializable]
        public class AreaZone
        {
            public string name = "Area";
            public Vector3 center;
            public Vector3 size = Vector3.one;
        }

        public static EnvironmentManager Instance { get; private set; }

        [Header("THERAPIST CONFIGURATION (assign an ExposureConfiguration asset)")]
        public ExposureConfiguration configuration;

        [Header("Scene references (auto-found when empty)")]
        public WaterController water;
        public WaterSurfaceTrigger waterTrigger;
        public PlayerController player;
        public UnderwaterEffectController underwater;
        [Tooltip("Lights scaled by the 'Light Brightness' setting.")]
        public Light[] dimmableLights;
        [Tooltip("Index = StartLocation enum value.")]
        public Transform[] startAnchors;
        public AreaZone[] zones;
        public Transform waterAudioPosition;
        [Tooltip("Optional: assign recorded clips to replace the generated sounds.")]
        public AudioClip ambienceClip, lappingClip, underwaterClip, wadeClip;

        /// <summary>The configuration asset assigned in the inspector (the live one is a runtime copy).</summary>
        public ExposureConfiguration SourceConfiguration { get; private set; }
        public bool ScenarioRunning { get; private set; }
        public float ScenarioElapsed { get; private set; }
        public string CurrentZone { get; private set; } = "";
        public event Action ScenarioDurationReached;

        float[] lightBase;
        Color baseAmbient;
        AudioSource ambientSource, lapSource, underSource, oneShotSource;
        AudioLowPassFilter listenerLowPass;
        bool durationNotified;

        void Awake()
        {
            Instance = this;
            if (configuration == null)
            {
                configuration = ScriptableObject.CreateInstance<ExposureConfiguration>();
                configuration.name = "RuntimeDefaultConfiguration";
                Debug.LogWarning("EnvironmentManager: no ExposureConfiguration assigned, using defaults. Assign one in the inspector.");
            }
            else
            {
                // Work on a runtime copy: therapist commands during a session must never overwrite the saved asset.
                // (Aquaphobia > Select Active Exposure Configuration selects this copy in Play Mode for live edits.)
                SourceConfiguration = configuration;
                configuration = Instantiate(configuration);
                configuration.name = SourceConfiguration.name + " (runtime)";
            }
            ExposureConfiguration.Active = configuration;
        }

        void Start()
        {
            if (water == null) water = WaterController.Instance != null ? WaterController.Instance : FindAnyObjectByType<WaterController>();
            if (waterTrigger == null) waterTrigger = FindAnyObjectByType<WaterSurfaceTrigger>();
            if (player == null) player = FindAnyObjectByType<PlayerController>();
            if (underwater == null) underwater = FindAnyObjectByType<UnderwaterEffectController>();

            if (dimmableLights != null)
            {
                lightBase = new float[dimmableLights.Length];
                for (int i = 0; i < dimmableLights.Length; i++)
                    lightBase[i] = dimmableLights[i] != null ? dimmableLights[i].intensity : 0f;
            }
            baseAmbient = RenderSettings.ambientLight;

            BuildAudio();

            configuration.Changed += ApplyConfiguration;
            if (waterTrigger != null)
            {
                waterTrigger.PlayerEnteredWater += OnPlayerEnteredWater;
                waterTrigger.PlayerExitedWater += OnPlayerExitedWater;
            }

            ApplyConfiguration();
            PlaceAtStart();
        }

        void OnDestroy()
        {
            if (configuration != null) configuration.Changed -= ApplyConfiguration;
            if (waterTrigger != null)
            {
                waterTrigger.PlayerEnteredWater -= OnPlayerEnteredWater;
                waterTrigger.PlayerExitedWater -= OnPlayerExitedWater;
            }
            if (ExposureConfiguration.Active == configuration) ExposureConfiguration.Active = null;
            if (Instance == this) Instance = null;
        }

        // ------------------------------------------------------------------ scenario

        public void BeginScenario()
        {
            ScenarioElapsed = 0f;
            durationNotified = false;
            ScenarioRunning = true;
            PlaceAtStart();
        }

        public void EndScenario()
        {
            ScenarioRunning = false;
        }

        public void ResetToStart()
        {
            EndScenario();
            ScenarioElapsed = 0f;
            PlaceAtStart();
        }

        public void PlaceAtStart()
        {
            if (player == null || startAnchors == null || startAnchors.Length == 0) return;
            int idx = Mathf.Clamp((int)configuration.startLocation, 0, startAnchors.Length - 1);
            Transform a = startAnchors[idx];
            if (a != null) player.TeleportTo(a.position, a.eulerAngles.y);
        }

        public string GetScenarioInfoText()
        {
            var sb = new StringBuilder();
            sb.Append(configuration.BuildSummary());
            sb.AppendLine();
            sb.AppendLine($"Where you are: {CurrentZone}");
            int m = Mathf.FloorToInt(ScenarioElapsed / 60f);
            int s = Mathf.FloorToInt(ScenarioElapsed % 60f);
            sb.AppendLine($"Time so far: {m:00}:{s:00}");
            return sb.ToString();
        }

        // ------------------------------------------------------------------ configuration

        void ApplyConfiguration()
        {
            var c = configuration;
            if (c == null) return;

            if (dimmableLights != null && lightBase != null)
                for (int i = 0; i < dimmableLights.Length; i++)
                    if (dimmableLights[i] != null) dimmableLights[i].intensity = lightBase[i] * c.lightBrightness;
            RenderSettings.ambientLight = baseAmbient * c.lightBrightness;

            if (waterTrigger != null) waterTrigger.EntryLockedByConfig = !c.WaterEntryEffectivelyAllowed;
        }

        // ------------------------------------------------------------------ audio

        void BuildAudio()
        {
            var root = new GameObject("EnvironmentAudio");
            root.transform.SetParent(transform, false);

            ambientSource = MakeSource(root, "Ambience", ambienceClip != null ? ambienceClip : AquaphobiaSite.IsOutdoor ? ProceduralAudio.SeaAmbience() : ProceduralAudio.IndoorPoolAmbience(), true, false);
            lapSource = MakeSource(root, "WaterLapping", lappingClip != null ? lappingClip : ProceduralAudio.WaterLapping(), true, true);
            underSource = MakeSource(root, "Underwater", underwaterClip != null ? underwaterClip : ProceduralAudio.Underwater(), true, false);
            oneShotSource = MakeSource(root, "OneShots", wadeClip != null ? wadeClip : ProceduralAudio.SoftSplash(), false, false);
            oneShotSource.playOnAwake = false;
            oneShotSource.Stop();

            if (waterAudioPosition != null) lapSource.transform.position = waterAudioPosition.position;
            else if (water != null) lapSource.transform.position = water.PoolCenter;

            EnsureListenerLowPass();
        }

        AudioSource MakeSource(GameObject parent, string name, AudioClip clip, bool loop, bool spatial)
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent.transform, false);
            var src = go.AddComponent<AudioSource>();
            src.clip = clip;
            src.loop = loop;
            src.volume = 0f;
            src.spatialBlend = spatial ? 0.75f : 0f;
            src.rolloffMode = AudioRolloffMode.Linear;
            src.minDistance = 4f;
            src.maxDistance = 40f;
            if (loop) src.Play();
            return src;
        }

        // Entry and exit splashes are played by AquaphobiaAudioDirector (richer than the old single one-shot).
        void OnPlayerEnteredWater()
        {
            if (UIManager.Instance != null)
                UIManager.Instance.ShowToast("You are in the water. Walk back up the steps to get out, or stay and look around.", 7f);
        }

        void OnPlayerExitedWater()
        {
        }

        // ------------------------------------------------------------------ update

        void Update()
        {
            if (configuration == null) return;

            // zone
            if (player != null)
            {
                string zone = "Outside";
                if (waterTrigger != null && waterTrigger.PlayerInWater) zone = AquaphobiaSite.Current != null ? "In the sea" : "In the pool";
                else if (zones != null)
                {
                    Vector3 p = player.FeetPosition + Vector3.up * 0.5f;
                    foreach (var z in zones)
                        if (new Bounds(z.center, z.size).Contains(p)) { zone = z.name; break; }
                }
                CurrentZone = zone;
            }

            // scenario timer (Time.deltaTime is 0 while paused)
            if (ScenarioRunning)
            {
                ScenarioElapsed += Time.deltaTime;
                float planned = configuration.scenarioDurationMinutes * 60f;
                if (!durationNotified && planned > 0f && ScenarioElapsed >= planned)
                {
                    durationNotified = true;
                    ScenarioDurationReached?.Invoke();
                }
            }

            UpdateAudioMix();
        }

        void UpdateAudioMix()
        {
            if (ambientSource == null) return;
            EnsureListenerLowPass();
            var c = configuration;
            float uw = underwater != null ? Mathf.SmoothStep(0f, 1f, underwater.Blend) : 0f;
            bool on = c.environmentalSoundsEnabled;

            float k = 1f - Mathf.Exp(-4f * Time.unscaledDeltaTime); // gentle smoothing: no sudden volume jumps
            ambientSource.volume = Mathf.Lerp(ambientSource.volume, on ? c.ambientVolume * (1f - 0.8f * uw) : 0f, k);
            lapSource.volume = Mathf.Lerp(lapSource.volume, on ? c.waterSoundVolume * (1f - 0.9f * uw) : 0f, k);
            underSource.volume = Mathf.Lerp(underSource.volume, on ? c.waterSoundVolume * 0.8f * uw : 0f, k);

            if (listenerLowPass != null)
            {
                listenerLowPass.enabled = uw > 0.01f;
                listenerLowPass.cutoffFrequency = Mathf.Lerp(22000f, 800f, uw);
            }
        }

        void EnsureListenerLowPass()
        {
            var cam = Camera.main;
            if (cam == null) return;
            if (listenerLowPass != null && listenerLowPass.gameObject == cam.gameObject) return;
            if (listenerLowPass != null) listenerLowPass.enabled = false;
            listenerLowPass = cam.GetComponent<AudioLowPassFilter>();
            if (listenerLowPass == null) listenerLowPass = cam.gameObject.AddComponent<AudioLowPassFilter>();
            listenerLowPass.enabled = false;
        }
    }
}