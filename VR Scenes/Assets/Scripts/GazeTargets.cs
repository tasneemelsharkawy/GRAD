using System.Collections.Generic;
using MindScene;
using UnityEngine;

namespace Aquaphobia
{
    /// <summary>
    /// Points on the water the patient can focus on (catalog "gazeTargets"): small glowing floats bobbing near the
    /// edge, in the middle of the pool and over the deep end. Looking at the water instead of away from it is part
    /// of the exposure (avoiding it is a typical safety behaviour). When the patient keeps looking at a target for a
    /// few seconds it glows and the controller gives a gentle tick; the time spent looking is reported per stage.
    /// </summary>
    public class GazeTargets : MonoBehaviour
    {
        public float dwellToAcknowledge = 3f;
        [Tooltip("Degrees between the view direction and a target that count as looking at it.")]
        public float gazeAngle = 7f;

        public float StageDwellSeconds { get; private set; }

        class Target { public string name; public GameObject go; public Material mat; public float dwell; public bool acknowledged; public float pulse; public Vector3 basePos; }

        readonly List<Target> targets = new List<Target>();
        AquaphobiaEnvironment env;
        PlayerController player;
        static readonly Color Calm = new Color(1f, 0.86f, 0.45f, 1f);

        void Start()
        {
            env = GetComponent<AquaphobiaEnvironment>();
            player = EnvironmentManager.Instance != null && EnvironmentManager.Instance.player != null
                ? EnvironmentManager.Instance.player : FindAnyObjectByType<PlayerController>();
            var water = WaterController.Instance;
            if (water == null) { enabled = false; return; }
            var site = AquaphobiaSite.Current;
            if (site != null && site.gazePoints.Length >= 3)
            {
                Add("near_edge", site.gazePoints[0]);
                Add("mid_pool", site.gazePoints[1]);
                Add("deep_end", site.gazePoints[2]);
                return;
            }
            float midX = (water.poolMinXZ.x + water.poolMaxXZ.x) * 0.5f;
            Add("near_edge", new Vector3(midX - 4f, 0f, water.poolMinXZ.y + 1.5f));
            Add("mid_pool", new Vector3(midX + 1f, 0f, (water.poolMinXZ.y + water.poolMaxXZ.y) * 0.45f));
            Add("deep_end", new Vector3(midX - 1f, 0f, water.poolMaxXZ.y - 3f));
        }

        void Add(string name, Vector3 pos)
        {
            var go = GameObject.CreatePrimitive(PrimitiveType.Cylinder);
            go.name = "GazeTarget_" + name;
            Destroy(go.GetComponent<Collider>());
            go.transform.localScale = new Vector3(0.32f, 0.02f, 0.32f);
            var shader = Shader.Find("Universal Render Pipeline/Unlit");
            if (shader == null) shader = Shader.Find("Unlit/Color");
            var mat = new Material(shader) { name = "GazeTarget" };
            SetColor(mat, Calm * 0.8f);
            go.GetComponent<Renderer>().sharedMaterial = mat;
            go.GetComponent<Renderer>().shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off;
            go.SetActive(false);
            targets.Add(new Target { name = name, go = go, mat = mat, basePos = pos });
        }

        static void SetColor(Material m, Color c)
        {
            if (m.HasProperty("_BaseColor")) m.SetColor("_BaseColor", c);
            m.color = c;
        }

        public void ResetStageDwell()
        {
            StageDwellSeconds = 0f;
            foreach (var t in targets) { t.dwell = 0f; t.acknowledged = false; }
        }

        void Update()
        {
            var ui = UIManager.Instance;
            var water = WaterController.Instance;
            bool show = env != null && env.Settings.gazeTargets && !SceneObjects.WaterGone(env.Settings.objects) && ui != null && ui.State != UIState.MainMenu && water != null;
            Camera cam = player != null ? player.playerCamera : null;
            foreach (var t in targets)
            {
                if (t.go.activeSelf != show) t.go.SetActive(show);
                if (!show) continue;
                // bob gently with the water
                float bob = Mathf.Sin(Time.time * 1.1f + t.basePos.z) * 0.015f * (0.5f + (ExposureConfiguration.Active != null ? ExposureConfiguration.Active.rippleStrength : 0.2f));
                t.go.transform.position = new Vector3(t.basePos.x, water.SurfaceY + 0.01f + bob, t.basePos.z);

                bool looking = false;
                if (cam != null && ui.State == UIState.Playing)
                {
                    Vector3 to = t.go.transform.position - cam.transform.position;
                    looking = to.magnitude < 35f && Vector3.Angle(cam.transform.forward, to) < gazeAngle;
                }
                if (looking)
                {
                    t.dwell += Time.deltaTime;
                    StageDwellSeconds += Time.deltaTime / Mathf.Max(1, CountLooking(cam));
                    if (!t.acknowledged && t.dwell >= dwellToAcknowledge)
                    {
                        t.acknowledged = true;
                        t.pulse = 1f;
                        Haptics.Pulse(0.12f, 0.08f);
                        Telemetry.Send("patient.interaction", new Dictionary<string, object>
                        {
                            { "kind", "gaze_target" }, { "target", t.name }, { "seconds", Mathf.Round(t.dwell) },
                            { "stage", env.CurrentStageId }
                        });
                    }
                }
                t.pulse = Mathf.MoveTowards(t.pulse, looking ? 0.35f : 0f, Time.deltaTime * 0.8f);
                SetColor(t.mat, Color.Lerp(Calm * 0.8f, Color.white, t.pulse));
            }
        }

        int CountLooking(Camera cam)
        {
            int n = 0;
            foreach (var t in targets)
            {
                Vector3 to = t.go.transform.position - cam.transform.position;
                if (Vector3.Angle(cam.transform.forward, to) < gazeAngle) n++;
            }
            return n;
        }

        void OnDestroy()
        {
            foreach (var t in targets) if (t.go != null) Destroy(t.go);
        }
    }
}
