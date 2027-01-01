using System.Collections.Generic;
using MindScene;
using UnityEngine;

namespace Aquaphobia
{
    /// <summary>
    /// Stages 4 and 5 (research brief 6.1: "edge of the pool, feet in water"; 6.3: "reach toward the water"):
    /// while the patient sits at the edge, their lower legs hang in the water, with ripples spreading from the
    /// shins, a soft lapping sound beside them and a light vibration now and then.
    /// Touching the water: in a headset the patient reaches down with a controller (XRPlayerRig detects it);
    /// on a desktop, E dips a hand in and out.
    /// </summary>
    public class EdgeSeatExperience : MonoBehaviour
    {
        public float rippleInterval = 1.3f;

        AquaphobiaEnvironment env;
        PlayerController player;
        GameObject legs, desktopHand;
        Transform leftShin, rightShin;
        AudioSource lapping;
        AudioClip splash;
        readonly List<Ripple> ripples = new List<Ripple>();
        float rippleTimer, hapticTimer, dipClock = -1f;
        bool active, touchedThisStage;
        int lastStage;

        class Ripple { public LineRenderer line; public float age; }

        void Start()
        {
            env = GetComponent<AquaphobiaEnvironment>();
            player = EnvironmentManager.Instance != null && EnvironmentManager.Instance.player != null
                ? EnvironmentManager.Instance.player : FindAnyObjectByType<PlayerController>();
            splash = ProceduralAudio.SoftSplash();
            Build();
        }

        void Build()
        {
            var shader = Shader.Find("Universal Render Pipeline/Lit");
            if (shader == null) shader = Shader.Find("Standard");
            var skin = new Material(shader) { name = "Legs" };
            var c = new Color(0.80f, 0.62f, 0.50f);
            if (skin.HasProperty("_BaseColor")) skin.SetColor("_BaseColor", c);
            skin.color = c;
            var shorts = new Material(shader) { name = "SwimShorts" };
            var sc = new Color(0.10f, 0.20f, 0.35f);
            if (shorts.HasProperty("_BaseColor")) shorts.SetColor("_BaseColor", sc);
            shorts.color = sc;

            legs = new GameObject("SeatedLegs");
            foreach (float side in new[] { -0.11f, 0.11f })
            {
                var thigh = Limb(legs.transform, "Thigh", shorts, 0.14f);
                thigh.localPosition = new Vector3(side, 0.08f, 0.22f);
                thigh.localRotation = Quaternion.Euler(90f, 0f, 0f);
                thigh.localScale = new Vector3(0.15f, 0.22f, 0.15f);
                var shin = Limb(legs.transform, "Shin", skin, 0.11f);
                if (AquaphobiaSite.LegsOutstretched)
                {
                    // sitting on the sand: legs stretched out towards the waves
                    shin.localPosition = new Vector3(side, 0.06f, 0.62f);
                    shin.localRotation = Quaternion.Euler(88f, 0f, 0f);
                }
                else
                {
                    shin.localPosition = new Vector3(side, -0.17f, 0.47f);
                    shin.localRotation = Quaternion.Euler(-12f, 0f, 0f);
                }
                shin.localScale = new Vector3(0.11f, 0.25f, 0.11f);
                if (side < 0f) leftShin = shin; else rightShin = shin;
            }
            legs.SetActive(false);

            desktopHand = GameObject.CreatePrimitive(PrimitiveType.Sphere);
            desktopHand.name = "DesktopHand";
            Destroy(desktopHand.GetComponent<Collider>());
            desktopHand.transform.localScale = Vector3.one * 0.09f;
            desktopHand.GetComponent<Renderer>().sharedMaterial = skin;
            desktopHand.SetActive(false);

            var audioGo = new GameObject("EdgeLapping");
            lapping = audioGo.AddComponent<AudioSource>();
            lapping.clip = ProceduralAudio.WaterLapping();
            lapping.loop = true;
            lapping.spatialBlend = 1f;
            lapping.minDistance = 0.6f;
            lapping.maxDistance = 8f;
            lapping.volume = 0f;
            lapping.playOnAwake = false;
        }

        static Transform Limb(Transform parent, string name, Material mat, float radius)
        {
            var go = GameObject.CreatePrimitive(PrimitiveType.Capsule);
            go.name = name;
            Destroy(go.GetComponent<Collider>());
            go.transform.SetParent(parent, false);
            go.GetComponent<Renderer>().sharedMaterial = mat;
            return go.transform;
        }

        void Update()
        {
            var stage = env != null ? env.CurrentStage : null;
            int stageId = stage != null ? stage.id : 0;
            if (stageId != lastStage) { touchedThisStage = false; lastStage = stageId; }

            bool show = stage != null && stage.feetInWater && env.Seated && player != null && player.SittingPose
                        && UIManager.Instance != null && UIManager.Instance.State != UIState.MainMenu;
            if (show != active)
            {
                active = show;
                legs.SetActive(show);
                if (show) { lapping.Play(); Haptics.Pulse(0.2f, 0.25f); }
                else { lapping.Stop(); dipClock = -1f; desktopHand.SetActive(false); }
            }
            UpdateRipples();
            if (!active) return;

            // legs follow the body (not the head), facing where the patient sits
            legs.transform.SetPositionAndRotation(player.FeetPosition, Quaternion.Euler(0f, player.transform.eulerAngles.y, 0f));
            var water = WaterController.Instance;
            var cfg = ExposureConfiguration.Active;
            float vol = cfg != null && cfg.environmentalSoundsEnabled ? cfg.waterSoundVolume * 0.8f : 0f;
            lapping.volume = Mathf.MoveTowards(lapping.volume, vol, Time.deltaTime * 0.5f);
            lapping.transform.position = (leftShin.position + rightShin.position) * 0.5f;

            float movement = cfg != null ? cfg.rippleStrength : 0.2f;
            rippleTimer -= Time.deltaTime;
            if (rippleTimer <= 0f && water != null)
            {
                rippleTimer = rippleInterval * Mathf.Lerp(1.4f, 0.6f, movement);
                var shin = Random.value < 0.5f ? leftShin : rightShin;
                SpawnRipple(new Vector3(shin.position.x, water.SurfaceY + 0.004f, shin.position.z));
            }
            hapticTimer -= Time.deltaTime;
            if (hapticTimer <= 0f) { hapticTimer = Random.Range(5f, 9f); Haptics.Pulse(0.08f, 0.15f); }

            UpdateDesktopDip(water);
        }

        void UpdateDesktopDip(WaterController water)
        {
            if (player.XRMode || water == null) return;
            var ui = UIManager.Instance;
            if (dipClock < 0f)
            {
                if (ui != null && ui.State == UIState.Playing && GameInput.InteractPressed) dipClock = 0f;
                return;
            }
            dipClock += Time.deltaTime;
            float t = dipClock / 2.4f;
            // reach forward and down past the edge, rest the hand in the water, then back
            Vector3 fwd = player.transform.forward, right = player.transform.right;
            Vector3 start = player.EyePosition + fwd * 0.3f + right * 0.22f + Vector3.down * 0.45f;
            Vector3 inWater = player.FeetPosition + fwd * 0.55f + right * 0.3f;
            inWater.y = AquaphobiaSite.LegsOutstretched
                ? Mathf.Max(water.SurfaceY, AquaphobiaSite.GroundY(inWater, water.SurfaceY)) + 0.01f   // the wet sand the waves run over
                : water.SurfaceY - 0.06f;
            float k = t < 0.4f ? Mathf.SmoothStep(0f, 1f, t / 0.4f) : t < 0.7f ? 1f : Mathf.SmoothStep(1f, 0f, (t - 0.7f) / 0.3f);
            desktopHand.SetActive(t < 1f);
            desktopHand.transform.position = Vector3.Lerp(start, inWater, k);
            if (t >= 0.4f && t - Time.deltaTime / 2.4f < 0.4f)
            {
                SpawnRipple(new Vector3(inWater.x, water.SurfaceY + 0.004f, inWater.z));
                ReportTouch("desktop");
            }
            if (t >= 1f) dipClock = -1f;
        }

        /// <summary>Called by XRPlayerRig when a tracked hand enters the water, and by the desktop dip.</summary>
        public void ReportTouch(string hand)
        {
            var cfg = ExposureConfiguration.Active;
            float vol = cfg != null && cfg.environmentalSoundsEnabled ? Mathf.Clamp01(cfg.waterSoundVolume * 1.4f) : 0f;
            Vector3 at = desktopHand.activeSelf ? desktopHand.transform.position : (player != null ? player.EyePosition : Vector3.zero);
            if (vol > 0f && splash != null && !(player != null && player.XRMode)) AudioSource.PlayClipAtPoint(splash, at, vol);
            if (touchedThisStage) return;   // one event per stage keeps the therapist's activity list readable
            touchedThisStage = true;
            Telemetry.Send("patient.interaction", new Dictionary<string, object>
            {
                { "kind", "touched_water" }, { "hand", hand }, { "stage", env != null ? env.CurrentStageId : 0 }
            });
        }

        void SpawnRipple(Vector3 centre)
        {
            var go = new GameObject("Ripple");
            go.transform.position = centre;
            var line = go.AddComponent<LineRenderer>();
            line.useWorldSpace = false;
            line.loop = true;
            line.positionCount = 40;
            line.widthMultiplier = 0.012f;
            var shader = Shader.Find("Universal Render Pipeline/Unlit");
            if (shader == null) shader = Shader.Find("Sprites/Default");
            line.material = new Material(shader);
            line.material.color = new Color(1f, 1f, 1f, 0.5f);
            line.shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off;
            ripples.Add(new Ripple { line = line });
        }

        void UpdateRipples()
        {
            for (int i = ripples.Count - 1; i >= 0; i--)
            {
                var r = ripples[i];
                r.age += Time.deltaTime;
                float t = r.age / 2.2f;
                if (t >= 1f || r.line == null)
                {
                    if (r.line != null) Destroy(r.line.gameObject);
                    ripples.RemoveAt(i);
                    continue;
                }
                float radius = Mathf.Lerp(0.05f, 0.6f, Mathf.Sqrt(t));
                for (int p = 0; p < r.line.positionCount; p++)
                {
                    float a = p / (float)r.line.positionCount * Mathf.PI * 2f;
                    r.line.SetPosition(p, new Vector3(Mathf.Cos(a) * radius, 0f, Mathf.Sin(a) * radius));
                }
                var col = new Color(1f, 1f, 1f, 0.45f * (1f - t));
                r.line.startColor = r.line.endColor = col;
                if (r.line.material.HasProperty("_BaseColor")) r.line.material.SetColor("_BaseColor", col);
                else r.line.material.color = col;
            }
        }

        void OnDestroy()
        {
            foreach (var r in ripples) if (r.line != null) Destroy(r.line.gameObject);
            ripples.Clear();
        }
    }
}
