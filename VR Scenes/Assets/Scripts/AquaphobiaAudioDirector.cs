using UnityEngine;

namespace Aquaphobia
{
    /// <summary>
    /// Runtime sound layer for the pool scene, on top of EnvironmentManager's room ambience:
    ///  - footsteps: dry on the deck, wet in the shallow water, none while swimming
    ///  - water movement: a soft bed that follows how fast the participant moves in the water
    ///  - splashes: on entering and leaving the water, and gentle stroke splashes while swimming
    ///  - pool hall: a reverberant echo bed that is louder near the pool
    ///  - underwater: muffled knocks while the view is submerged (the listener low-pass is set by EnvironmentManager)
    ///  - optional breathing guidance: a rising tone to breathe in, a falling tone to breathe out
    /// Everything respects ExposureConfiguration.environmentalSoundsEnabled.
    /// Added by the scene builder to the Managers object.
    /// </summary>
    public class AquaphobiaAudioDirector : MonoBehaviour
    {
        [Header("Levels")]
        [Range(0f, 1f)] public float footstepVolume = 0.45f;
        [Range(0f, 1f)] public float splashVolume = 0.8f;
        [Range(0f, 1f)] public float movementVolume = 0.35f;
        [Range(0f, 1f)] public float hallVolume = 0.25f;
        [Range(0f, 1f)] public float knockVolume = 0.3f;
        [Range(0f, 1f)] public float breathVolume = 0.35f;

        [Header("Distances")]
        [Tooltip("Metres walked per footstep.")]
        [Range(0.8f, 3f)] public float stride = 1.35f;
        [Tooltip("Distance from the pool at which the pool-hall echo is at full level.")]
        public float hallNearDistance = 4f;
        [Tooltip("Distance from the pool at which the pool-hall echo fades out completely.")]
        public float hallFarDistance = 22f;

        PlayerController player;
        WaterController water;
        WaterSurfaceTrigger trigger;
        UnderwaterEffectController underwater;

        AudioSource stepSource, splashSource, moveSource, hallSource, knockSource, breathSource;
        AudioClip[] footDry, footWet, splashBig, splashSmall, stroke;
        AudioClip moveClip, hallClip, knockClip, breathIn, breathOut;

        float strideDistance, strokeTimer, knockTimer, moveLevel, hallLevel, breathClock;
        int lastBreathPhase = -1;
        bool breathHintShown;

        void Start()
        {
            player = FindAnyObjectByType<PlayerController>();
            water = WaterController.Instance != null ? WaterController.Instance : FindAnyObjectByType<WaterController>();
            trigger = FindAnyObjectByType<WaterSurfaceTrigger>();
            underwater = FindAnyObjectByType<UnderwaterEffectController>();

            footDry = CreateVariants(i => ProceduralSfx.Footstep(false, i));
            footWet = CreateVariants(i => ProceduralSfx.Footstep(true, i));
            splashBig = CreateVariants(ProceduralSfx.WaterEntry);
            splashSmall = CreateVariants(ProceduralSfx.WaterExit);
            stroke = CreateVariants(ProceduralSfx.SwimmingStroke);
            moveClip = ProceduralSfx.WaterMovement();
            hallClip = ProceduralSfx.PoolHall();
            if (AquaphobiaSite.IsOutdoor) hallVolume = 0f;   // no hall echo under the open sky
            knockClip = ProceduralSfx.Knock();
            breathIn = ProceduralSfx.BreathCue(true);
            breathOut = ProceduralSfx.BreathCue(false);

            stepSource = MakeSource("Footsteps", null);
            splashSource = MakeSource("Splashes", null);
            knockSource = MakeSource("UnderwaterKnocks", null);
            breathSource = MakeSource("BreathCue", null);
            moveSource = MakeSource("WaterMovement", moveClip);
            hallSource = MakeSource("PoolHall", hallClip);
            moveSource.loop = true;
            moveSource.Play();
            hallSource.loop = true;
            hallSource.Play();

            if (trigger != null)
            {
                trigger.PlayerEnteredWater += OnEnteredWater;
                trigger.PlayerExitedWater += OnExitedWater;
            }
            knockTimer = UnityEngine.Random.Range(4f, 9f);
        }

        void OnDestroy()
        {
            if (trigger != null)
            {
                trigger.PlayerEnteredWater -= OnEnteredWater;
                trigger.PlayerExitedWater -= OnExitedWater;
            }
        }

        void Update()
        {
            if (player == null) return;
            var cfg = ExposureConfiguration.Active;
            bool sounds = cfg == null || cfg.environmentalSoundsEnabled;
            float dt = Time.deltaTime;
            float speed = player.HorizontalSpeed;
            bool inWater = player.InWater;
            bool swimming = player.IsSwimming;
            float uw = underwater != null ? underwater.Blend : 0f;

            UpdateFootsteps(dt, speed, inWater, swimming, sounds);
            UpdateWaterMovement(dt, speed, inWater, swimming, sounds);
            UpdateStrokes(dt, speed, swimming, sounds);
            UpdateKnocks(dt, uw, sounds);
            UpdateHall(dt, uw, sounds);
            UpdateBreathing(dt, cfg, inWater || swimming, sounds);
        }

        // ------------------------------------------------------------------ events

        void OnEnteredWater()
        {
            if (!SoundsOn()) return;
            splashSource.PlayOneShot(RandomClip(splashBig), splashVolume);
        }

        void OnExitedWater()
        {
            if (!SoundsOn()) return;
            splashSource.PlayOneShot(RandomClip(splashSmall), splashVolume * 0.6f);
        }

        // ------------------------------------------------------------------ per-frame layers

        void UpdateFootsteps(float dt, float speed, bool inWater, bool swimming, bool sounds)
        {
            if (!sounds || swimming || !player.IsGrounded || speed < 0.3f)
            {
                strideDistance = 0f;
                return;
            }
            strideDistance += speed * dt;
            if (strideDistance < stride) return;
            strideDistance = 0f;

            bool wet = inWater || player.CurrentDepth > 0.02f;
            stepSource.pitch = UnityEngine.Random.Range(0.92f, 1.08f);
            stepSource.PlayOneShot(RandomClip(wet ? footWet : footDry), footstepVolume * (wet ? 0.9f : 1f));
        }

        void UpdateWaterMovement(float dt, float speed, bool inWater, bool swimming, bool sounds)
        {
            float target = 0f;
            if (sounds && inWater)
            {
                target = 0.08f + 0.35f * Mathf.Clamp01(speed / 2f);
                if (swimming) target += 0.3f * Mathf.Clamp01(speed / 1.6f);
            }
            moveLevel = Mathf.MoveTowards(moveLevel, target, dt * 1.5f);
            moveSource.volume = movementVolume * moveLevel;
            moveSource.pitch = 0.9f + 0.25f * Mathf.Clamp01(speed / 2f);
        }

        void UpdateStrokes(float dt, float speed, bool swimming, bool sounds)
        {
            if (!sounds || !swimming || speed < 0.5f)
            {
                strokeTimer = 0f;
                return;
            }
            strokeTimer -= dt;
            if (strokeTimer > 0f) return;
            strokeTimer = UnityEngine.Random.Range(0.9f, 1.4f);
            splashSource.PlayOneShot(RandomClip(stroke), splashVolume * 0.4f);
        }

        void UpdateKnocks(float dt, float uw, bool sounds)
        {
            if (!sounds || uw < 0.3f)
            {
                knockTimer = UnityEngine.Random.Range(4f, 9f);
                return;
            }
            knockTimer -= dt;
            if (knockTimer > 0f) return;
            knockTimer = UnityEngine.Random.Range(4f, 9f);
            knockSource.PlayOneShot(knockClip, knockVolume * uw);
        }

        void UpdateHall(float dt, float uw, bool sounds)
        {
            float target = 0f;
            if (sounds && water != null && player != null)
            {
                float d = water.DistanceToPoolXZ(player.FeetPosition);
                target = 1f - Mathf.InverseLerp(hallNearDistance, hallFarDistance, d);
                target *= 1f - 0.7f * uw;   // underwater the echo is heard through the water
            }
            hallLevel = Mathf.MoveTowards(hallLevel, target, dt * 0.8f);
            hallSource.volume = hallVolume * hallLevel;
        }

        /// <summary>Position in the current breath (0-1, the first 40% breathing in), or -1 when the guide is off.
        /// The visual breathing guide follows it so sound and picture stay in step.</summary>
        public static float BreathCycle01 { get; private set; } = -1f;

        void UpdateBreathing(float dt, ExposureConfiguration cfg, bool inWaterNow, bool sounds)
        {
            // the therapist turns the guide on deliberately (catalog "breathingGuide"), so it plays everywhere, not only in water
            bool active = sounds && cfg != null && cfg.breathingGuidanceEnabled;
            if (!active)
            {
                breathClock = 0f;
                lastBreathPhase = -1;
                BreathCycle01 = -1f;
                return;
            }

            float cycle = Mathf.Max(4f, cfg.breathCycleSeconds);
            breathClock = (breathClock + dt) % cycle;
            BreathCycle01 = breathClock / cycle;
            bool inhale = breathClock < cycle * 0.4f;   // 40% breathing in, 60% breathing out
            int phase = inhale ? 0 : 1;
            if (phase == lastBreathPhase) return;

            lastBreathPhase = phase;
            breathSource.PlayOneShot(inhale ? breathIn : breathOut, breathVolume);
            if (!breathHintShown && UIManager.Instance != null)
            {
                breathHintShown = true;
                UIManager.Instance.ShowToast("Breathe with the tone: rising to breathe in, falling to breathe out.", 6f);
            }
        }

        // ------------------------------------------------------------------ helpers

        static bool SoundsOn()
        {
            var c = ExposureConfiguration.Active;
            return c == null || c.environmentalSoundsEnabled;
        }

        AudioSource MakeSource(string name, AudioClip clip)
        {
            var go = new GameObject(name);
            go.transform.SetParent(transform, false);
            var src = go.AddComponent<AudioSource>();
            src.playOnAwake = false;
            src.spatialBlend = 0f;   // 2D: these sounds belong to the participant's body, the room and the water
            src.volume = 0f;
            src.clip = clip;
            return src;
        }

        static AudioClip[] CreateVariants(System.Func<int, AudioClip> create)
        {
            var clips = new AudioClip[4];
            for (int i = 0; i < clips.Length; i++) clips[i] = create(i);
            return clips;
        }

        static AudioClip RandomClip(AudioClip[] clips)
        {
            return clips[Random.Range(0, clips.Length)];
        }
    }
}
