using System;
using System.Collections.Generic;
using MindScene;
using UnityEngine;

namespace Aquaphobia
{
    /// <summary>
    /// The aquaphobia scene's settings, keyed exactly like the backend scene catalog
    /// (GRAD Backend/src/scenes/catalog.ts, slug "aquaphobia-poolside"). Units are the catalog's units.
    /// </summary>
    [Serializable]
    public class AquaphobiaSettings
    {
        public string intensity = "MEDIUM";      // LOW, MEDIUM, HIGH
        public int exposureStage = 1;             // 1 to the scene's stage count (11, or 10 for sharks)
        public float distanceFromPool = 4.5f;     // m
        public float waterDepth;                  // m, 0 = stays on the deck
        public bool deepWaterFloat;
        public float waterLevel = 15f;            // cm below the edge
        public float waterClarity = 85f;          // %
        public float waterMovement = 25f;         // %
        public string lighting = "NORMAL";        // BRIGHT, NORMAL, DIM
        public string weather = "CLEAR";          // CLEAR, OVERCAST, RAIN
        public float ambientVolume = 40f;         // %
        public float waterSoundVolume = 40f;      // %
        public bool hallEcho = true;
        public float poolActivity;                // %
        public bool gazeTargets = true;
        public bool breathingGuide;
        public bool safetyReminders = true;
        public bool haptics = true;
        public bool submergedView;
        public float sudsPromptSeconds;           // s, 0 = only at stage changes
        public float seaDepth = 12f;              // m, deep-sea scene only: how far below the seabed is
        public float sharkCount;                  // shark scene only: sharks swimming (0-8)
        public string sharkSize = "SMALL";        // SMALL, MEDIUM, LARGE
        public float sharkDistance = 8f;          // m, no shark ever comes closer to the patient

        /// <summary>What was changed on the things in the scene (SceneObjects), by catalog key. Empty = as built.</summary>
        [NonSerialized] public Dictionary<string, object> objects = new Dictionary<string, object>();

        public AquaphobiaSettings Clone()
        {
            var copy = (AquaphobiaSettings)MemberwiseClone();
            copy.objects = new Dictionary<string, object>(objects);
            return copy;
        }
    }

    /// <summary>
    /// Connects the Aquaphobia scene to MindScene: the dashboard's settings (ITherapyEnvironment) and session control
    /// (ISessionHost). Added automatically by AquaphobiaMindSceneSetup when an EnvironmentManager is present.
    ///
    /// Patient-first rules implemented here:
    ///  - The scene starts at stage 1 (watching from a distance) unless startAtStageOne is turned off.
    ///  - Raising the stage NEVER moves the patient. The new limits apply and the patient is invited to the new
    ///    spot: pressing E / the trigger within 20 s fades them there; otherwise they stay where they are.
    ///  - Lowering a limit only moves the patient (behind a gentle fade, with a message first) if where they are
    ///    breaks the new limits. Otherwise nothing moves.
    ///  - The water level always eases slowly (WaterController), never jumps.
    ///  - Emergency exit: stage 1, everything that makes the scene harder turned down (Calm), fade to the far deck,
    ///    session paused. Works offline.
    ///  - A change set is applied completely or not at all.
    /// </summary>
    [DefaultExecutionOrder(-40)]
    public class AquaphobiaEnvironment : MonoBehaviour, ITherapyEnvironment, ISessionHost
    {
        public const string Slug = "aquaphobia-poolside";

        [Tooltip("Start every run at stage 1 (watching from a distance), whatever the configuration asset allows. " +
                 "Turn off only for local research use of the configuration assets.")]
        public bool startAtStageOne = true;
        [Tooltip("Seconds the patient has to accept an invitation to move to a newly opened stage.")]
        public float invitationSeconds = 20f;
        [Tooltip("Seconds a 'moving you to a calmer spot' message shows before the fade starts.")]
        public float relocateNoticeSeconds = 1.5f;

        public static AquaphobiaEnvironment Instance { get; private set; }

        /// <summary>from, to, reason (therapist, plan, patient_exit, emergency_stop, console)</summary>
        public event Action<int, int, string> StageChanged;
        /// <summary>The patient is now within the stage (moved there, stayed after an invitation, or the stage was lowered).</summary>
        public event Action<AquaphobiaStage> StageArrived;
        public event Action SettingsChanged;

        public AquaphobiaSettings Settings => current;
        public AquaphobiaStage CurrentStage => AquaphobiaStage.Get(current.exposureStage);
        public bool Seated => seated;

        static readonly string[] LightingOrder = { "BRIGHT", "NORMAL", "DIM" };
        static readonly string[] WeatherOrder = { "CLEAR", "OVERCAST", "RAIN" };
        static readonly string[] IntensityOrder = { "LOW", "MEDIUM", "HIGH" };
        static readonly string[] SharkSizeOrder = { "SMALL", "MEDIUM", "LARGE" };
        static readonly HashSet<string> DerivedKeys = new HashSet<string>
            { "distanceFromPool", "waterDepth", "deepWaterFloat", "submergedView", "sharkCount", "sharkSize", "sharkDistance" };
        static readonly HashSet<string> SharkKeys = new HashSet<string> { "sharkCount", "sharkSize", "sharkDistance" };
        List<StageInfo> stageInfos;

        AquaphobiaSettings current = new AquaphobiaSettings();
        EnvironmentManager env;
        UIManager ui;
        PlayerController player;
        WaterSurfaceTrigger trigger;
        ExposureTracker tracker;
        AquaphobiaStage pendingInvite;
        /// <summary>True while the patient is being invited to a newly opened stage (E / trigger answers it).</summary>
        public bool InvitationPending => pendingInvite != null;
        /// <summary>Frame on which the patient accepted an invitation, so the same key press does nothing else.</summary>
        public int InviteAnsweredFrame { get; private set; } = -1;
        float inviteUntil, relocateAt = -1f;
        StageSpot relocateSpot;
        Vector3 seatPosition;
        bool seated;
        readonly SceneObjects things = new SceneObjects();
        string lastReason = "scene";

        public string EnvironmentId => AquaphobiaSite.Current != null ? AquaphobiaSite.Current.environmentId : "aquaphobia";
        public string SceneSlug => AquaphobiaSite.Current != null ? AquaphobiaSite.Current.slug : Slug;
        public string DisplayName => AquaphobiaSite.Current != null ? AquaphobiaSite.Current.displayName : "Aquaphobia: indoor swimming pool";
        public int CurrentStageId => current.exposureStage;
        public string LastChangeReason => lastReason;

        public IReadOnlyList<StageInfo> Stages
        {
            get
            {
                if (stageInfos == null)
                {
                    stageInfos = new List<StageInfo>();
                    foreach (var s in AquaphobiaStage.All)
                        stageInfos.Add(new StageInfo { id = s.id, name = s.name, description = s.description });
                }
                return stageInfos;
            }
        }

        ExposureConfiguration Cfg => ExposureConfiguration.Active;

        // ------------------------------------------------------------------ lifecycle

        void Awake()
        {
            Instance = this;
        }

        void Start()
        {
            env = GetComponent<EnvironmentManager>();
            if (env == null) env = EnvironmentManager.Instance;
            ui = UIManager.Instance != null ? UIManager.Instance : FindAnyObjectByType<UIManager>();
            player = env != null && env.player != null ? env.player : FindAnyObjectByType<PlayerController>();
            trigger = env != null && env.waterTrigger != null ? env.waterTrigger : FindAnyObjectByType<WaterSurfaceTrigger>();
            tracker = GetComponent<ExposureTracker>();

            current = ReadFromConfig(Cfg);
            if (AquaphobiaSite.HasSeaDepth) current.seaDepth = AquaphobiaSite.Current.defaultSeaDepth;
            if (startAtStageOne)
            {
                var stage = AquaphobiaStage.Get(1);
                SetDerived(current, stage);
                current.exposureStage = 1;
            }
            PushToConfig(current);
            if (ui != null) ui.ExperienceStarted += PlaceAtStageStart;
            SessionCommandRouter.Register(this, this);
        }

        void OnDestroy()
        {
            SessionCommandRouter.Unregister(this);
            if (ui != null) ui.ExperienceStarted -= PlaceAtStageStart;
            if (Instance == this) Instance = null;
        }

        void Update()
        {
            // invitation to move to a newly opened stage: the patient decides
            if (pendingInvite != null)
            {
                bool playing = ui != null && ui.State == UIState.Playing;
                if (!playing || Time.unscaledTime > inviteUntil)
                {
                    var s = pendingInvite;
                    pendingInvite = null;
                    if (playing) { SessionLog.Event("PatientStayedAtPlace", s.id.ToString()); StageArrived?.Invoke(s); }
                }
                else if (GameInput.InteractPressed)
                {
                    var s = pendingInvite;
                    pendingInvite = null;
                    InviteAnsweredFrame = Time.frameCount;
                    SessionLog.Event("PatientAcceptedStage", s.id + " " + s.name);
                    Telemetry.Send("patient.interaction", new Dictionary<string, object> { { "kind", "accepted_stage" }, { "stage", s.id } });
                    if (player != null && player.InWater && s.AllowsWaterEntry && !s.sitting)
                    {
                        // already in the water: the new limits simply open around the patient, nobody is moved
                        ui?.ShowToast($"{s.name}: you can go further now, at your own pace.", 5f);
                        StageArrived?.Invoke(s);
                    }
                    else ScreenFader.Ensure().FadeOutIn(() => { MoveTo(s.spot, s.sitting); StageArrived?.Invoke(s); });
                }
            }

            // delayed, announced relocation after a reduction
            if (relocateAt > 0f && Time.unscaledTime >= relocateAt)
            {
                relocateAt = -1f;
                var stage = CurrentStage;
                ScreenFader.Ensure().FadeOutIn(() => { MoveTo(relocateSpot, stage != null && stage.sitting); StageArrived?.Invoke(stage); });
            }

            // standing up: walking away from the seat ends the sitting pose
            if (seated && player != null && Vector3.Distance(Flat(player.FeetPosition), Flat(seatPosition)) > 0.6f)
            {
                seated = false;
                player.SetSittingPose(false);
                Telemetry.Send("patient.interaction", new Dictionary<string, object> { { "kind", "stood_up" }, { "stage", current.exposureStage } });
            }
        }

        static Vector3 Flat(Vector3 v) => new Vector3(v.x, 0f, v.z);

        // ------------------------------------------------------------------ settings <-> configuration asset

        static AquaphobiaSettings ReadFromConfig(ExposureConfiguration c)
        {
            var s = new AquaphobiaSettings();
            if (c == null) return s;
            s.exposureStage = AquaphobiaStage.InferFrom(c);
            s.distanceFromPool = c.minDistanceFromWater;
            s.waterDepth = c.WaterEntryEffectivelyAllowed ? c.maxWadingDepth : 0f;
            s.waterLevel = -c.waterLevelFromRim * 100f;
            s.waterClarity = c.waterClarity * 100f;
            s.waterMovement = c.rippleStrength * 100f;
            s.lighting = c.lightBrightness >= 1.05f ? "BRIGHT" : c.lightBrightness >= 0.65f ? "NORMAL" : "DIM";
            s.ambientVolume = c.environmentalSoundsEnabled ? c.ambientVolume * 100f : 0f;
            s.waterSoundVolume = c.environmentalSoundsEnabled ? c.waterSoundVolume * 100f : 0f;
            s.breathingGuide = c.breathingGuidanceEnabled;
            s.submergedView = c.immersionMode == CameraImmersionMode.AllowSubmergedView;
            s.sudsPromptSeconds = 0f;
            return s;
        }

        void PushToConfig(AquaphobiaSettings s)
        {
            var c = Cfg;
            if (c != null)
            {
                c.minDistanceFromWater = s.distanceFromPool;
                c.allowWaterEntry = s.waterDepth > 0.001f;
                if (s.waterDepth > 0.001f) c.maxWadingDepth = Mathf.Clamp(s.waterDepth, 0.2f, 1.5f);
                // diving is offered only at the top stage (deep water + underwater view): the head rests above the
                // surface, the patient dives only while holding the button, rises on release, and there is no breath limit
                c.allowSwimming = s.submergedView && s.deepWaterFloat;
                c.waterLevelFromRim = AquaphobiaSite.Current != null
                    ? AquaphobiaSite.Current.waterLevelFromRim
                    : -Mathf.Clamp(s.waterLevel, 5f, 60f) / 100f;
                c.waterClarity = s.waterClarity / 100f;
                c.rippleStrength = s.waterMovement / 100f;
                c.lightBrightness = s.lighting == "BRIGHT" ? 1.15f : s.lighting == "DIM" ? 0.5f : 0.85f;
                c.environmentalSoundsEnabled = true;
                c.ambientVolume = s.ambientVolume / 100f;
                c.waterSoundVolume = SceneObjects.WaterGone(s.objects) ? 0f : s.waterSoundVolume / 100f;
                c.breathingGuidanceEnabled = s.breathingGuide;
                c.immersionMode = s.submergedView ? CameraImmersionMode.AllowSubmergedView : CameraImmersionMode.SurfaceOnly;
                c.NotifyChanged();   // water level eases, volumes are smoothed: nothing jumps
            }
            Haptics.Enabled = s.haptics;
            if (SceneObjects.Available) things.Apply(s.objects);   // after the lamps were set above, so that their colour stays
            SettingsChanged?.Invoke();
        }

        static void SetDerived(AquaphobiaSettings s, AquaphobiaStage stage)
        {
            s.sharkCount = stage.sharkCount;
            s.sharkSize = stage.sharkSize;
            s.sharkDistance = stage.sharkDistance;
            s.distanceFromPool = stage.minDistanceFromWater;
            s.waterDepth = stage.waterDepth;
            s.deepWaterFloat = stage.deepWaterFloat;
            s.submergedView = stage.submergedView;
        }

        static void ApplyIntensityPreset(AquaphobiaSettings s, string level)
        {
            switch (level)
            {
                case "LOW":
                    s.waterMovement = 10f; s.waterClarity = 95f; s.poolActivity = 0f; s.ambientVolume = 30f; s.waterSoundVolume = 30f;
                    s.lighting = "BRIGHT"; s.weather = "CLEAR";
                    break;
                case "HIGH":
                    s.waterMovement = 55f; s.waterClarity = 60f; s.poolActivity = 50f; s.ambientVolume = 55f; s.waterSoundVolume = 55f;
                    s.lighting = "DIM"; s.weather = "OVERCAST";
                    break;
                default:
                    s.waterMovement = 30f; s.waterClarity = 80f; s.poolActivity = 20f; s.ambientVolume = 40f; s.waterSoundVolume = 40f;
                    s.lighting = "NORMAL"; s.weather = "CLEAR";
                    break;
            }
            if (AquaphobiaSite.HasSeaDepth) s.seaDepth = level == "LOW" ? 8f : level == "HIGH" ? 40f : 16f;
            s.intensity = level;
        }

        // ------------------------------------------------------------------ validation (nothing changes here)

        public bool ValidateChanges(IReadOnlyList<ParameterChange> changes, bool planMode, out bool raisesIntensity, out string error)
        {
            raisesIntensity = false;
            var proposed = BuildProposed(changes, planMode, out error);
            if (proposed == null) return false;
            raisesIntensity = Raises(current, proposed);
            return true;
        }

        /// <summary>The settings after a change set, or null with an error. Order: intensity preset, stage, the rest.</summary>
        AquaphobiaSettings BuildProposed(IReadOnlyList<ParameterChange> changes, bool planMode, out string error)
        {
            error = null;
            var p = current.Clone();
            var values = new Dictionary<string, object>();
            var site = AquaphobiaSite.Current;
            foreach (var c in changes)
            {
                if (string.IsNullOrEmpty(c.key)) continue;
                if (SceneObjects.Knows(c.key))
                {
                    string objectError = SceneObjects.Check(c.key, c.value);
                    if (objectError != null) { error = objectError; return null; }
                    SceneObjects.Set(p.objects, c.key, c.value);
                    continue;
                }
                // the beach calls some settings differently (distanceFromWater, waveHeight, beachActivity)
                bool known = IsKnownKey(c.key) && (site == null || (!site.Excludes(c.key) && !site.IsRenamedAway(c.key)))
                             && (c.key != "seaDepth" || AquaphobiaSite.HasSeaDepth)
                             && (!SharkKeys.Contains(c.key) || AquaphobiaSite.HasSharks);
                string key = site != null ? site.ToInternal(c.key) : c.key;
                if (site != null && key != c.key) known = IsKnownKey(key);
                if (!known)
                {
                    if (planMode) continue;   // a newer website may know settings this app does not
                    error = $"This headset app does not support the setting \"{c.key}\" in this scene. Update the app.";
                    return null;
                }
                string valueError = CheckValue(key, c.value);
                if (valueError != null) { error = valueError; return null; }
                values[key] = c.value;
            }

            if (values.TryGetValue("intensity", out object level)) ApplyIntensityPreset(p, (string)level);

            AquaphobiaStage stage = null;
            if (values.TryGetValue("exposureStage", out object stageValue))
            {
                stage = AquaphobiaStage.Get((int)Math.Round((double)stageValue));
                p.exposureStage = stage.id;
                SetDerived(p, stage);
            }

            foreach (var kv in values)
            {
                if (kv.Key == "intensity" || kv.Key == "exposureStage") continue;
                // In a session plan the stage decides the derived settings. The website sends the whole plan, catalog
                // defaults included, so a planned value counts only if the therapist changed it from the default and
                // it is more cautious than the stage's value (e.g. 6 m distance at stage 1).
                if (planMode && stage != null && DerivedKeys.Contains(kv.Key))
                {
                    var trial = p.Clone();
                    Set(trial, kv.Key, kv.Value);
                    bool isDefault = MiniJson.Serialize(kv.Value) == MiniJson.Serialize(CatalogDefault(kv.Key));
                    if (!isDefault && Rank(kv.Key, trial) < Rank(kv.Key, p)) Set(p, kv.Key, kv.Value);
                    continue;
                }
                Set(p, kv.Key, kv.Value);
            }

            if (p.waterDepth > 0.001f && p.waterDepth < 0.2f) p.waterDepth = 0.2f;   // the first step is the shallowest spot
            if (p.waterDepth > 0.001f && p.distanceFromPool > 0.001f)
            {
                if (!planMode)
                {
                    error = "Going into the water needs the patient allowed up to the edge. Set the closest approach to 0 m, or choose stage 6 or higher.";
                    return null;
                }
                p.waterDepth = 0f;
            }
            if (p.deepWaterFloat && p.waterDepth < 1.2f)
            {
                if (!planMode)
                {
                    error = "Deep water with a float needs the deepest-water setting at 1.2 m or more (stage 10).";
                    return null;
                }
                p.deepWaterFloat = false;
            }
            // Without water there is nothing to sit at, touch or stand in.
            if (SceneObjects.WaterGone(p.objects) && (p.waterDepth > 0.001f || p.exposureStage > LastStageWithoutWater))
            {
                if (!planMode)
                {
                    error = SceneObjects.WaterGone(current.objects)
                        ? "The pool is empty. Bring the water back first."
                        : $"The water can be taken away only at stages 1 to {LastStageWithoutWater}, while the patient stays on the deck.";
                    return null;
                }
                p.objects.Remove(SceneObjects.WaterVisible);
            }
            return p;
        }

        const int LastStageWithoutWater = 3;

        /// <summary>Defaults of the stage-derived settings in the website catalog.</summary>
        static object CatalogDefault(string key)
        {
            switch (key)
            {
                case "distanceFromPool": return 4.5;
                case "waterDepth": return 0.0;
                case "sharkCount": return 2.0;
                case "sharkSize": return "SMALL";
                case "sharkDistance": return 8.0;
                default: return false;   // deepWaterFloat, submergedView
            }
        }

        static bool IsKnownKey(string key)
        {
            switch (key)
            {
                case "intensity": case "exposureStage": case "distanceFromPool": case "waterDepth": case "deepWaterFloat":
                case "waterLevel": case "waterClarity": case "waterMovement": case "lighting": case "weather":
                case "ambientVolume": case "waterSoundVolume": case "hallEcho": case "poolActivity": case "gazeTargets":
                case "breathingGuide": case "safetyReminders": case "haptics": case "submergedView": case "sudsPromptSeconds":
                case "seaDepth": case "sharkCount": case "sharkSize": case "sharkDistance":
                    return true;
            }
            return false;
        }

        static string CheckValue(string key, object v)
        {
            switch (key)
            {
                case "exposureStage": return Number(v, 1, AquaphobiaStage.All.Count, "The exposure stage", "", true);
                case "distanceFromPool": return Number(v, 0, 10, "The closest approach", " m");
                case "waterDepth": return Number(v, 0, 1.3, "The deepest water", " m");
                case "waterLevel": return Number(v, 5, 60, "The water level", " cm below the edge");
                case "waterClarity": return Number(v, 0, 100, "Water clarity", " %");
                case "waterMovement": return Number(v, 0, 100, "Water movement", " %");
                case "ambientVolume": return Number(v, 0, 100, "Ambient sound", " %");
                case "waterSoundVolume": return Number(v, 0, 100, "Water sounds", " %");
                case "poolActivity": return Number(v, 0, 100, "Other swimmers", " %");
                case "sudsPromptSeconds": return Number(v, 0, 300, "Distress rating prompts", " s");
                case "seaDepth": return Number(v, 6, 60, "The depth of the sea", " m");
                case "sharkCount": return Number(v, 0, 8, "The number of sharks", "", true);
                case "sharkDistance": return Number(v, 1, 100, "The closest a shark comes", " m");
                case "sharkSize": return Option(v, SharkSizeOrder, "Shark size");
                case "lighting": return Option(v, LightingOrder, "Lighting");
                case "weather": return Option(v, WeatherOrder, "Weather");
                case "intensity": return Option(v, IntensityOrder, "Intensity");
                default: return v is bool ? null : $"\"{key}\" must be on or off.";
            }
        }

        static string Number(object v, double min, double max, string label, string unit, bool whole = false)
        {
            if (!(v is double d) || double.IsNaN(d) || double.IsInfinity(d)) return $"{label} must be a number.";
            if (d < min - 1e-6 || d > max + 1e-6) return $"{label} must be between {min} and {max}{unit}.";
            if (whole && Math.Abs(d - Math.Round(d)) > 1e-6) return $"{label} must be a whole number.";
            return null;
        }

        static string Option(object v, string[] options, string label) =>
            v is string s && Array.IndexOf(options, s) >= 0 ? null : $"{label} must be one of: {string.Join(", ", options)}.";

        static void Set(AquaphobiaSettings s, string key, object v)
        {
            switch (key)
            {
                case "distanceFromPool": s.distanceFromPool = (float)(double)v; break;
                case "waterDepth": s.waterDepth = (float)(double)v; break;
                case "deepWaterFloat": s.deepWaterFloat = (bool)v; break;
                case "waterLevel": s.waterLevel = (float)(double)v; break;
                case "waterClarity": s.waterClarity = (float)(double)v; break;
                case "waterMovement": s.waterMovement = (float)(double)v; break;
                case "lighting": s.lighting = (string)v; break;
                case "weather": s.weather = (string)v; break;
                case "ambientVolume": s.ambientVolume = (float)(double)v; break;
                case "waterSoundVolume": s.waterSoundVolume = (float)(double)v; break;
                case "hallEcho": s.hallEcho = (bool)v; break;
                case "poolActivity": s.poolActivity = (float)(double)v; break;
                case "gazeTargets": s.gazeTargets = (bool)v; break;
                case "breathingGuide": s.breathingGuide = (bool)v; break;
                case "safetyReminders": s.safetyReminders = (bool)v; break;
                case "haptics": s.haptics = (bool)v; break;
                case "submergedView": s.submergedView = (bool)v; break;
                case "sudsPromptSeconds": s.sudsPromptSeconds = (float)(double)v; break;
                case "seaDepth": s.seaDepth = (float)(double)v; break;
                case "sharkCount": s.sharkCount = (float)(double)v; break;
                case "sharkSize": s.sharkSize = (string)v; break;
                case "sharkDistance": s.sharkDistance = (float)(double)v; break;
            }
        }

        /// <summary>How demanding a setting is: higher = harder for the patient. NaN = never counts as raising.</summary>
        static double Rank(string key, AquaphobiaSettings s)
        {
            switch (key)
            {
                case "exposureStage": return s.exposureStage;
                case "distanceFromPool": return -s.distanceFromPool;          // closer = harder
                case "waterDepth": return s.waterDepth;
                case "deepWaterFloat": return s.deepWaterFloat ? 1 : 0;
                case "waterLevel": return -s.waterLevel;                      // higher water = deeper everywhere
                case "waterClarity": return -s.waterClarity;                  // murkier = harder
                case "waterMovement": return s.waterMovement;
                case "lighting": return Array.IndexOf(LightingOrder, s.lighting);
                case "weather": return Array.IndexOf(WeatherOrder, s.weather);
                case "intensity": return Array.IndexOf(IntensityOrder, s.intensity);
                case "ambientVolume": return s.ambientVolume;
                case "waterSoundVolume": return s.waterSoundVolume;
                case "hallEcho": return s.hallEcho ? 1 : 0;
                case "poolActivity": return s.poolActivity;
                case "gazeTargets": return s.gazeTargets ? 1 : 0;             // directs attention to the water
                case "safetyReminders": return s.safetyReminders ? 0 : 1;     // less support = harder
                case "haptics": return s.haptics ? 1 : 0;                     // more realism = harder
                case "submergedView": return s.submergedView ? 1 : 0;
                case "seaDepth": return s.seaDepth;                           // deeper and darker below = harder
                case "sharkCount": return s.sharkCount;
                case "sharkSize": return Array.IndexOf(SharkSizeOrder, s.sharkSize);
                case "sharkDistance": return -s.sharkDistance;                // closer sharks = harder
                default: return double.NaN;                                   // breathing guide, prompt interval
            }
        }

        static readonly string[] RankedKeys =
        {
            "exposureStage", "distanceFromPool", "waterDepth", "deepWaterFloat", "waterLevel", "waterClarity", "waterMovement",
            "lighting", "weather", "intensity", "ambientVolume", "waterSoundVolume", "hallEcho", "poolActivity", "gazeTargets",
            "safetyReminders", "haptics", "submergedView", "seaDepth", "sharkCount", "sharkSize", "sharkDistance"
        };

        static bool Raises(AquaphobiaSettings from, AquaphobiaSettings to)
        {
            foreach (var k in RankedKeys)
                if (Rank(k, to) > Rank(k, from) + 1e-4) return true;
            return SceneObjects.Raises(from.objects, to.objects);
        }

        // ------------------------------------------------------------------ applying

        public string ApplyChanges(IReadOnlyList<ParameterChange> changes, bool planMode, string reason)
        {
            var proposed = BuildProposed(changes, planMode, out string error);
            if (proposed == null) return error;   // the router validated first; this only guards against misuse
            return ApplySettings(proposed, reason, planMode);
        }

        string ApplySettings(AquaphobiaSettings proposed, string reason, bool planMode)
        {
            var before = current;
            bool limitsRaised = proposed.distanceFromPool < before.distanceFromPool - 0.01f || proposed.waterDepth > before.waterDepth + 0.01f
                                || (proposed.deepWaterFloat && !before.deepWaterFloat);
            int from = before.exposureStage, to = proposed.exposureStage;
            current = proposed;
            lastReason = reason;
            PushToConfig(current);

            var stage = CurrentStage;
            string message;
            bool notStarted = ui == null || ui.State == UIState.MainMenu;

            if (to != from)
            {
                SessionLog.Event("StageChanged", $"{from} -> {to} ({stage.name}) by {reason}");
                StageChanged?.Invoke(from, to, reason);
            }

            if (notStarted)
            {
                // before the exposure starts, the patient simply begins at the stage's spot
                pendingInvite = null;
                relocateAt = -1f;
                message = to != from ? $"Stage {to} ({stage.name}) set. The patient starts there." : "Settings updated before the exposure starts.";
                return message;
            }

            if (to > from)
            {
                relocateAt = -1f; // a raise loosens the limits, so a pending "calmer spot" move is no longer needed
                pendingInvite = stage;
                inviteUntil = Time.unscaledTime + invitationSeconds;
                string key = player != null && player.XRMode ? "the trigger" : "E";
                ui?.ShowToast($"Your therapist has opened a new step: {stage.name}.\nPress {key} to move there now, " +
                              "or stay where you are. It is your choice.", invitationSeconds);
                return $"Stage {to} ({stage.name}) opened. The patient has been invited and chooses whether to move.";
            }

            if (to < from) pendingInvite = null;
            if (PlayerBreaksLimits())
            {
                relocateSpot = stage.spot;
                relocateAt = Time.unscaledTime + relocateNoticeSeconds;
                ui?.ShowToast("Your therapist is moving you to a calmer spot. The view will fade gently for a moment.", 4f);
                message = to < from
                    ? $"Lowered to stage {to} ({stage.name}). The patient is being moved to a calmer spot behind a fade."
                    : "Settings applied. The patient was outside the new limits and is being moved to a calmer spot behind a fade.";
                return message;
            }
            if (seated && !stage.sitting) { seated = false; player?.SetSittingPose(false); }
            if (to < from)
            {
                StageArrived?.Invoke(stage);
                return $"Lowered to stage {to} ({stage.name}). The patient's position already fits it.";
            }
            if (limitsRaised)
                ui?.ShowToast($"Your therapist has opened more of {AquaphobiaSite.WaterWord}. Go only as far as you choose.", 6f);
            return "Settings applied.";
        }

        bool PlayerBreaksLimits()
        {
            if (player == null) return false;
            var water = WaterController.Instance;
            if (water == null) return false;
            var s = current;
            bool inWater = trigger != null ? trigger.PlayerInWater : player.InWater;
            if (inWater && s.waterDepth <= 0.001f) return true;
            if (inWater && !s.deepWaterFloat && player.CurrentDepth > Mathf.Max(s.waterDepth, 0.2f) + 0.05f) return true;
            if (!inWater && water.DistanceToPoolXZ(player.FeetPosition) < s.distanceFromPool - 0.3f) return true;
            return false;
        }

        // ------------------------------------------------------------------ positions (computed from the pool itself)

        void MoveTo(StageSpot spot, bool sitting)
        {
            if (player == null) return;
            GetSpot(spot, out Vector3 pos, out float yaw);
            player.TeleportTo(pos, yaw);
            seated = sitting;
            seatPosition = pos;
            player.SetSittingPose(sitting);
            SessionLog.Event("PatientMoved", spot.ToString());
        }

        /// <summary>World position and facing of a stage spot, computed from the pool and the steps.</summary>
        public void GetSpot(StageSpot spot, out Vector3 pos, out float yaw)
        {
            var site = AquaphobiaSite.Current;
            if (site != null && site.TryGetSpot(spot, out pos, out yaw))
            {
                // outdoors the ground is uneven: stand on whatever is under the spot
                pos.y = AquaphobiaSite.GroundY(pos, pos.y) + 0.05f + PlayerCapsuleHalfHeight();
                return;
            }
            var w = WaterController.Instance;
            Vector2 min = w != null ? w.poolMinXZ : new Vector2(-12f, 0f);
            Vector2 max = w != null ? w.poolMaxXZ : new Vector2(12f, 30f);
            float rim = w != null ? w.rimY : 0f;
            float midX = (min.x + max.x) * 0.5f;
            Vector3 steps = StepsPosition();
            yaw = 0f; // +Z looks along the pool from the shallow end
            switch (spot)
            {
                case StageSpot.HallFar: pos = new Vector3(midX - 4f, rim, min.y - 5f); break;
                case StageSpot.HallNear: pos = new Vector3(midX - 4f, rim, min.y - 2.5f); break;
                case StageSpot.PoolEdge: pos = new Vector3(midX - 4f, rim, min.y - 0.6f); break;
                case StageSpot.EdgeSeat:
                    // beside the steps, on the west deck, facing across the pool with the legs over the edge
                    pos = new Vector3(min.x - 0.4f, rim, steps.z + 3f);
                    yaw = 90f;
                    break;
                default:
                    pos = new Vector3(steps.x, rim, steps.z);
                    yaw = 90f;
                    break;
            }
            pos.y = rim + 0.05f + PlayerCapsuleHalfHeight();
        }

        public Vector3 StepsPosition()
        {
            if (AquaphobiaSite.Current != null && AquaphobiaSite.Current.TryGetSpot(StageSpot.StepsTop, out Vector3 entry, out _))
                return entry;
            var w = WaterController.Instance;
            Vector2 min = w != null ? w.poolMinXZ : new Vector2(-12f, 0f);
            Vector2 max = w != null ? w.poolMaxXZ : new Vector2(12f, 30f);
            float rim = w != null ? w.rimY : 0f;
            return trigger != null && trigger.stepsAnchor != null
                ? trigger.stepsAnchor.position
                : new Vector3(min.x - 0.5f, rim, (min.y + max.y) * 0.27f);
        }

        float PlayerCapsuleHalfHeight()
        {
            // TeleportTo places the transform at the given point: 0 when the controller's pivot is at the feet
            var cc = player != null ? player.GetComponent<CharacterController>() : null;
            if (cc == null) return 0f;
            float bottom = cc.center.y - cc.height * 0.5f;
            return -bottom;
        }

        /// <summary>Where the patient starts when the exposure begins: the current stage's spot.</summary>
        public void PlaceAtStageStart()
        {
            var stage = CurrentStage;
            if (stage != null) MoveTo(stage.spot, stage.sitting);
        }

        // ------------------------------------------------------------------ state and safety

        public void FillConfig(Dictionary<string, object> config)
        {
            var c = new Dictionary<string, object>();
            FillPoolConfig(c);
            var site = AquaphobiaSite.Current;
            foreach (var kv in c)
            {
                if (site != null && site.Excludes(kv.Key)) continue;
                config[site != null ? site.ToCatalog(kv.Key) : kv.Key] = kv.Value;
            }
            if (SceneObjects.Available) SceneObjects.Fill(current.objects, config);
        }

        void FillPoolConfig(Dictionary<string, object> c)
        {
            var s = current;
            c["intensity"] = s.intensity;
            c["exposureStage"] = (double)s.exposureStage;
            c["distanceFromPool"] = Step(s.distanceFromPool, 0, 10, 0.5);
            c["waterDepth"] = Step(s.waterDepth, 0, 1.3, 0.05);
            c["deepWaterFloat"] = s.deepWaterFloat;
            c["waterLevel"] = Step(s.waterLevel, 5, 60, 5);
            c["waterClarity"] = Step(s.waterClarity, 0, 100, 5);
            c["waterMovement"] = Step(s.waterMovement, 0, 100, 5);
            c["lighting"] = s.lighting;
            c["weather"] = s.weather;
            c["ambientVolume"] = Step(s.ambientVolume, 0, 100, 5);
            c["waterSoundVolume"] = Step(s.waterSoundVolume, 0, 100, 5);
            c["hallEcho"] = s.hallEcho;
            c["poolActivity"] = Step(s.poolActivity, 0, 100, 10);
            c["gazeTargets"] = s.gazeTargets;
            c["breathingGuide"] = s.breathingGuide;
            c["safetyReminders"] = s.safetyReminders;
            c["haptics"] = s.haptics;
            c["submergedView"] = s.submergedView;
            c["sudsPromptSeconds"] = Step(s.sudsPromptSeconds, 0, 300, 30);
            if (AquaphobiaSite.HasSeaDepth) c["seaDepth"] = Step(s.seaDepth, 6, 60, 2);
            if (AquaphobiaSite.HasSharks)
            {
                c["sharkCount"] = Step(s.sharkCount, 0, 8, 1);
                c["sharkSize"] = s.sharkSize;
                c["sharkDistance"] = Step(s.sharkDistance, 1, 100, 0.5);
            }
        }

        /// <summary>Clamped to the catalog range and snapped to its step, so the website accepts the report.</summary>
        static double Step(float value, double min, double max, double step)
        {
            double v = Math.Max(min, Math.Min(max, value));
            return Math.Round(min + Math.Round((v - min) / step) * step, 4);
        }

        public void FillState(SceneState s)
        {
            if (env != null) s.patientLocation = env.CurrentZone;
            s.patientInWater = trigger != null ? trigger.PlayerInWater : player != null && player.InWater;
            s.patientWaterDepthMetres = player != null ? player.CurrentDepth : 0f;
            s.patientFloating = player != null && player.IsFloating;
        }

        public void OnSessionLinked(int plannedMinutes)
        {
            var c = Cfg;
            if (c != null && plannedMinutes > 0 && (ui == null || ui.State == UIState.MainMenu))
            {
                c.scenarioDurationMinutes = plannedMinutes;
                c.NotifyChanged();
            }
        }

        public void EnterSafeState(string reason)
        {
            var stage = AquaphobiaStage.Get(1);
            int from = current.exposureStage;
            string lightingBefore = current.lighting;
            current = Calm(current);
            lastReason = reason;
            // everything calms down at once, but the lamps change only behind the fade: a sudden bright light would startle
            var first = current.Clone();
            first.lighting = lightingBefore;
            PushToConfig(first);
            pendingInvite = null;
            relocateAt = -1f;
            if (from != 1) StageChanged?.Invoke(from, 1, reason);
            ScreenFader.Ensure().FadeOutIn(() => { PushToConfig(current); MoveTo(stage.spot, false); }, 0.6f, 0.4f);
            SessionLog.Event("SafeStateEntered", reason);
        }

        /// <summary>
        /// Stage 1 with everything that makes the scene harder turned down: waves, murky water, darkness, bad weather,
        /// noise, other people, sharks and the depth below. A setting that is already gentler stays as it is, so nothing
        /// ever gets harder or louder here. What the patient chose for support (breathing guide, reminders) stays.
        /// </summary>
        static AquaphobiaSettings Calm(AquaphobiaSettings now)
        {
            var target = now.Clone();
            ApplyIntensityPreset(target, "LOW");
            target.exposureStage = 1;
            SetDerived(target, AquaphobiaStage.Get(1));

            var calm = now.Clone();
            foreach (var key in CalmedKeys)
                if (Rank(key, target) < Rank(key, now)) Copy(key, target, calm);
            SceneObjects.Calm(calm.objects);
            return calm;
        }

        static readonly string[] CalmedKeys =
        {
            "exposureStage", "distanceFromPool", "waterDepth", "deepWaterFloat", "submergedView", "sharkCount", "sharkSize", "sharkDistance",
            "intensity", "waterMovement", "waterClarity", "poolActivity", "ambientVolume", "waterSoundVolume", "lighting", "weather", "seaDepth"
        };

        static void Copy(string key, AquaphobiaSettings from, AquaphobiaSettings to)
        {
            switch (key)
            {
                case "exposureStage": to.exposureStage = from.exposureStage; break;
                case "distanceFromPool": to.distanceFromPool = from.distanceFromPool; break;
                case "waterDepth": to.waterDepth = from.waterDepth; break;
                case "deepWaterFloat": to.deepWaterFloat = from.deepWaterFloat; break;
                case "submergedView": to.submergedView = from.submergedView; break;
                case "sharkCount": to.sharkCount = from.sharkCount; break;
                case "sharkSize": to.sharkSize = from.sharkSize; break;
                case "sharkDistance": to.sharkDistance = from.sharkDistance; break;
                case "intensity": to.intensity = from.intensity; break;
                case "waterMovement": to.waterMovement = from.waterMovement; break;
                case "waterClarity": to.waterClarity = from.waterClarity; break;
                case "poolActivity": to.poolActivity = from.poolActivity; break;
                case "ambientVolume": to.ambientVolume = from.ambientVolume; break;
                case "waterSoundVolume": to.waterSoundVolume = from.waterSoundVolume; break;
                case "lighting": to.lighting = from.lighting; break;
                case "weather": to.weather = from.weather; break;
                case "seaDepth": to.seaDepth = from.seaDepth; break;
            }
        }

        // ------------------------------------------------------------------ ISessionHost (bridges to UIManager)

        public string SessionStateName => ui != null ? ui.SessionStateName : "NotStarted";
        public bool IsPaused => ui != null && (ui.State == UIState.Paused || ui.State == UIState.Rating);
        public bool PausedByPatient => IsPaused && ui.PauseSource != "therapist";
        public int LastSuds => tracker != null ? tracker.LastSuds : -1;
        public float LastSudsSessionSeconds => tracker != null ? tracker.LastSudsSessionSeconds : -1f;
        public float ActiveExposureSeconds => tracker != null ? tracker.ActiveSeconds : 0f;
        public void PauseFromTherapist() => ui?.PauseFromTherapist();
        public void ResumeFromTherapist() => ui?.ResumeFromTherapist();
        public void StopFromTherapist(string reason) => ui?.StopFromTherapist(reason);
        public void PauseForEmergency(string message) => ui?.PauseForEmergency(message);
        public void ShowPatientMessage(string message, float seconds) => ui?.ShowToast(message, seconds);
    }
}
