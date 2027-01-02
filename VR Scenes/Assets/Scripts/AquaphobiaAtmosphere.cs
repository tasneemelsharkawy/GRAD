using UnityEngine;

namespace Aquaphobia
{
    /// <summary>
    /// The pool hall's surroundings, set by the therapist (research brief 6.2 and 6.6):
    ///  - weather: daylight through the windows (clear, overcast, rain) and the sound of rain on the roof;
    ///  - hall echo: the reverberation typical of an indoor pool (an audio reverb zone and the echo bed);
    ///  - other swimmers: occasional splashes and swimming strokes around the pool, heard but not shown,
    ///    always at least 5 m away from the patient.
    /// All changes ease in over a few seconds; nothing jumps.
    /// </summary>
    public class AquaphobiaAtmosphere : MonoBehaviour
    {
        [Tooltip("Other swimmers' sounds never play closer to the patient than this.")]
        public float minActivityDistance = 5f;

        AquaphobiaEnvironment env;
        PlayerController player;
        AquaphobiaAudioDirector director;
        Light sun;
        float sunBaseIntensity, directorHallBase = -1f;
        Color sunBaseColor;
        Material skybox;
        float skyBaseExposure = -1f;
        AudioReverbZone reverb;
        AudioSource rain;
        AudioClip[] splashes, strokes;
        float weatherLevel, activityTimer;
        int strokeBurst;
        Vector3 strokePos, strokeDir;
        float strokeTimer;

        void Start()
        {
            env = GetComponent<AquaphobiaEnvironment>();
            player = EnvironmentManager.Instance != null && EnvironmentManager.Instance.player != null
                ? EnvironmentManager.Instance.player : FindAnyObjectByType<PlayerController>();
            director = FindAnyObjectByType<AquaphobiaAudioDirector>();
            if (director != null) directorHallBase = director.hallVolume;

            sun = RenderSettings.sun;
            if (sun == null)
                foreach (var l in FindObjectsByType<Light>())
                    if (l.type == LightType.Directional) { sun = l; break; }
            if (sun != null) { sunBaseIntensity = sun.intensity; sunBaseColor = sun.color; }
            if (RenderSettings.skybox != null && RenderSettings.skybox.HasProperty("_Exposure"))
            {
                skybox = new Material(RenderSettings.skybox) { name = RenderSettings.skybox.name + " (runtime)" };
                RenderSettings.skybox = skybox;
                skyBaseExposure = skybox.GetFloat("_Exposure");
            }

            var water = WaterController.Instance;
            var reverbGo = new GameObject("PoolHallReverb");
            reverbGo.transform.position = water != null ? water.PoolCenter : transform.position;
            reverb = reverbGo.AddComponent<AudioReverbZone>();
            reverb.reverbPreset = AudioReverbPreset.Auditorium;   // large, hard, tiled room
            reverb.minDistance = 22f;
            reverb.maxDistance = 40f;

            var rainGo = new GameObject("RainOnRoof");
            rainGo.transform.SetParent(transform, false);
            rain = rainGo.AddComponent<AudioSource>();
            rain.clip = ProceduralSfx.Rain();
            rain.loop = true;
            rain.spatialBlend = 0f;
            rain.volume = 0f;
            rain.Play();

            splashes = new[] { ProceduralSfx.Splash(0.7f, 1), ProceduralSfx.Splash(1f, 2), ProceduralSfx.Splash(0.5f, 3) };
            strokes = new[] { ProceduralSfx.SwimmingStroke(1), ProceduralSfx.SwimmingStroke(2), ProceduralSfx.SwimmingStroke(3) };
            activityTimer = Random.Range(3f, 6f);
        }

        void Update()
        {
            if (env == null) return;
            var s = env.Settings;
            var cfg = ExposureConfiguration.Active;
            float dt = Time.unscaledDeltaTime;
            bool sounds = cfg == null || cfg.environmentalSoundsEnabled;

            // weather: 0 clear, 1 overcast, 2 rain (eased)
            float target = s.weather == "RAIN" ? 2f : s.weather == "OVERCAST" ? 1f : 0f;
            weatherLevel = Mathf.MoveTowards(weatherLevel, target, dt * 0.4f);
            if (sun != null)
            {
                float k = weatherLevel <= 1f ? Mathf.Lerp(1f, 0.45f, weatherLevel) : Mathf.Lerp(0.45f, 0.28f, weatherLevel - 1f);
                // outdoors the sun is the only light, so the therapist's lighting setting dims it (dusk at DIM)
                float daylight = AquaphobiaSite.IsOutdoor && cfg != null ? Mathf.Clamp(cfg.lightBrightness / 0.85f, 0.4f, 1.4f) : 1f;
                sun.intensity = sunBaseIntensity * k * daylight;
                sun.color = Color.Lerp(sunBaseColor, new Color(0.72f, 0.77f, 0.84f), Mathf.Clamp01(weatherLevel));
            }
            if (skybox != null)
                skybox.SetFloat("_Exposure", skyBaseExposure * Mathf.Lerp(1f, 0.45f, Mathf.Clamp01(weatherLevel * 0.6f)));
            float rainTarget = sounds && s.weather == "RAIN" ? Mathf.Clamp01(s.ambientVolume / 100f) * 0.6f : 0f;
            rain.volume = Mathf.MoveTowards(rain.volume, rainTarget, dt * 0.15f);

            // hall echo (there is none under the open sky)
            bool echo = s.hallEcho && !AquaphobiaSite.IsOutdoor;
            reverb.enabled = echo;
            if (director != null && directorHallBase >= 0f)
                director.hallVolume = Mathf.MoveTowards(director.hallVolume, echo ? directorHallBase : 0f, dt * 0.2f);

            UpdatePoolActivity(s, sounds);
        }

        void UpdatePoolActivity(AquaphobiaSettings s, bool sounds)
        {
            var ui = UIManager.Instance;
            if (ui == null || ui.State != UIState.Playing || !sounds || s.poolActivity <= 0.5f || SceneObjects.WaterGone(s.objects) || player == null) return;
            var water = WaterController.Instance;
            if (water == null) return;
            float vol = Mathf.Clamp01(s.waterSoundVolume / 100f) * 0.9f;

            // a swimmer's strokes moving along the pool
            if (strokeBurst > 0)
            {
                strokeTimer -= Time.deltaTime;
                if (strokeTimer <= 0f)
                {
                    strokeBurst--;
                    strokeTimer = Random.Range(0.75f, 1.0f);
                    strokePos += strokeDir * 0.9f;
                    if (FarEnough(strokePos)) Play(strokes[Random.Range(0, strokes.Length)], strokePos, vol * 0.8f);
                }
            }

            activityTimer -= Time.deltaTime;
            if (activityTimer > 0f) return;
            // 10% -> about every 20 s, 100% -> about every 2.5 s
            float mean = Mathf.Lerp(20f, 2.5f, s.poolActivity / 100f);
            activityTimer = Random.Range(mean * 0.6f, mean * 1.4f);
            if (!TryFarPoint(water, out Vector3 at)) return;
            if (Random.value < 0.45f && strokeBurst == 0)
            {
                strokeBurst = Random.Range(4, 9);
                strokePos = at;
                strokeDir = new Vector3(0f, 0f, Random.value < 0.5f ? 1f : -1f);
                strokeTimer = 0f;
            }
            else Play(splashes[Random.Range(0, splashes.Length)], at, vol * Random.Range(0.5f, 1f));
        }

        bool FarEnough(Vector3 p) => Vector3.Distance(new Vector3(p.x, 0f, p.z), new Vector3(player.FeetPosition.x, 0f, player.FeetPosition.z)) >= minActivityDistance;

        bool TryFarPoint(WaterController water, out Vector3 p)
        {
            var site = AquaphobiaSite.Current;
            Vector2 min = site != null ? site.activityMin : water.poolMinXZ + Vector2.one;
            Vector2 max = site != null ? site.activityMax : water.poolMaxXZ - Vector2.one;
            for (int i = 0; i < 8; i++)
            {
                p = new Vector3(Random.Range(min.x, max.x), water.SurfaceY, Random.Range(min.y, max.y));
                if (FarEnough(p)) return true;
            }
            p = Vector3.zero;
            return false;
        }

        static void Play(AudioClip clip, Vector3 at, float volume)
        {
            if (clip == null || volume <= 0.001f) return;
            var go = new GameObject("PoolActivitySound");
            go.transform.position = at;
            var src = go.AddComponent<AudioSource>();
            src.clip = clip;
            src.volume = volume;
            src.spatialBlend = 1f;
            src.minDistance = 2f;
            src.maxDistance = 35f;
            src.rolloffMode = AudioRolloffMode.Logarithmic;
            src.Play();
            Destroy(go, clip.length + 0.2f);
        }
    }
}
