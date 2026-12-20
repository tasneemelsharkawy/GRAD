using UnityEngine;

namespace Aquaphobia
{
    /// <summary>
    /// The sharks of the shark scene (squalophobia-sharks), driven by the stage and the therapist's settings:
    ///  - tank and tunnel stages: up to 8 sharks circle the aquarium tank on calm, slightly different loops;
    ///  - sea stages: a shark cruises slowly along the bay far out, its dorsal fin above the surface;
    ///  - pictures stage: no live sharks.
    ///
    /// Safety rule, checked every frame and never relaxed: no shark comes closer to the patient's head than the
    /// sharkDistance setting. A shark whose loop would pass closer is pushed away; if it cannot keep the distance
    /// inside the tank it swims to the far end; if even that is too close it is not shown. Sharks never enter the
    /// tunnel's glass, never turn toward the patient, and changes (more sharks, bigger sharks) ease in: new sharks
    /// appear at the back of the tank, sizes grow slowly.
    /// </summary>
    public class SharkDirector : MonoBehaviour
    {
        [Header("Aquarium tank (world space)")]
        public Vector3 tankMin = new Vector3(-10f, -0.3f, -176f);
        public Vector3 tankMax = new Vector3(10f, 4.7f, -154f);
        [Tooltip("Inside face of the glass the patient looks through (z).")]
        public float glassZ = -176f;
        [Header("Glass tunnel through the tank (axis along Z)")]
        public float tunnelX = -5f;
        public float tunnelAxisY = 0.3f;
        public float tunnelRadius = 2f;
        public float tunnelStartZ = -176f;
        public float tunnelEndZ = -160f;
        [Header("Open sea")]
        [Tooltip("How far out the sea shark cruises when nothing asks it to stay further away (z).")]
        public float seaLineZ = 90f;
        public float seaHalfWidth = 45f;

        public Material sharkMaterial;
        [Tooltip("Optional: a real (rigged, animated) shark model to use instead of the procedural one. It should face +Z; " +
                 "it is scaled so its length matches the shark size setting. An Animator on it plays faster when the shark swims faster.")]
        public GameObject sharkPrefab;
        [Tooltip("Turn the model about Y if it does not face +Z (degrees).")]
        public float prefabYaw;

        const int MaxSharks = 8;

        class Shark
        {
            public Transform t;
            public SharkBody body;
            public Renderer[] renderers;
            public Animator animator;
            public Vector3 center;
            public float rx, rz, height, bob, speed, angle;
            public float scale;
            public bool active, visible;
            public Vector3 velocity;
        }

        readonly Shark[] tank = new Shark[MaxSharks];
        readonly Shark[] sea = new Shark[2];
        AquaphobiaEnvironment env;
        PlayerController player;
        WaterController water;

        void Start()
        {
            env = AquaphobiaEnvironment.Instance;
            player = EnvironmentManager.Instance != null ? EnvironmentManager.Instance.player : FindAnyObjectByType<PlayerController>();
            water = WaterController.Instance;
            if (sharkMaterial == null)
            {
                var shader = Shader.Find("Universal Render Pipeline/Lit");
                sharkMaterial = new Material(shader) { name = "Shark (runtime)" };
            }
            // matte, wet-looking skin; no reflections of the outdoor sky (the aquarium is indoors)
            sharkMaterial.SetFloat("_Smoothness", 0.32f);
            sharkMaterial.SetFloat("_EnvironmentReflections", 0f);
            sharkMaterial.EnableKeyword("_ENVIRONMENTREFLECTIONS_OFF");
            sharkMaterial.SetTexture("_BaseMap", SharkBody.Skin());
            sharkMaterial.SetColor("_BaseColor", Color.white);

            var rnd = new System.Random(5);
            Vector3 c = (tankMin + tankMax) * 0.5f;
            for (int i = 0; i < MaxSharks; i++)
            {
                var s = Make("TankShark" + i);
                // loops of different sizes and heights, all inside the tank, half of them clockwise
                s.center = new Vector3(c.x + ((float)rnd.NextDouble() - 0.5f) * 3f, 0f, c.z + 1.5f + ((float)rnd.NextDouble() - 0.5f) * 3f);
                s.rx = Mathf.Lerp(4.5f, (tankMax.x - tankMin.x) * 0.5f - 1.6f, (float)rnd.NextDouble());
                s.rz = Mathf.Lerp(4f, (tankMax.z - tankMin.z) * 0.5f - 1.8f, (float)rnd.NextDouble());
                s.height = Mathf.Lerp(tankMin.y + 0.9f, tankMax.y - 0.9f, (float)rnd.NextDouble());
                s.bob = 0.2f + (float)rnd.NextDouble() * 0.4f;
                s.speed = (0.08f + (float)rnd.NextDouble() * 0.05f) * (i % 2 == 0 ? 1f : -1f);
                s.angle = (float)rnd.NextDouble() * Mathf.PI * 2f;
                tank[i] = s;
            }
            for (int i = 0; i < sea.Length; i++)
            {
                var s = Make("SeaShark" + i);
                s.speed = 0.6f + i * 0.15f;
                s.angle = i * 2.1f;
                sea[i] = s;
            }
        }

        Shark Make(string name)
        {
            var go = new GameObject(name);
            go.transform.SetParent(transform, false);
            if (sharkPrefab != null)
            {
                // a real model inside a 1 m holder, so the director's scale is the shark's length in metres
                var model = Instantiate(sharkPrefab, go.transform, false);
                model.transform.localRotation = Quaternion.Euler(0f, prefabYaw, 0f);
                var rs = model.GetComponentsInChildren<Renderer>();
                if (rs.Length > 0)
                {
                    Bounds b = rs[0].bounds;
                    foreach (var r in rs) b.Encapsulate(r.bounds);
                    Vector3 local = go.transform.InverseTransformVector(b.size);
                    float length = Mathf.Max(Mathf.Abs(local.z), 0.001f);
                    model.transform.localScale *= 1f / length;
                    model.transform.localPosition -= go.transform.InverseTransformPoint(b.center) / length;
                }
                foreach (var c in model.GetComponentsInChildren<Collider>()) Destroy(c);
                foreach (var r in rs) r.enabled = false;
                return new Shark { t = go.transform, renderers = rs, animator = model.GetComponentInChildren<Animator>(), scale = 0.01f };
            }
            go.AddComponent<MeshFilter>();
            var mr = go.AddComponent<MeshRenderer>();
            mr.sharedMaterial = sharkMaterial;
            mr.enabled = false;
            var body = go.AddComponent<SharkBody>();
            return new Shark { t = go.transform, body = body, renderers = new Renderer[] { mr }, scale = 0.01f };
        }

        static void Show(Shark sh, bool on)
        {
            foreach (var r in sh.renderers) if (r != null && r.enabled != on) r.enabled = on;
        }

        static void SetEffort(Shark sh, float effort)
        {
            if (sh.body != null) sh.body.Effort = effort;
            if (sh.animator != null) sh.animator.speed = Mathf.Lerp(0.8f, 1.6f, Mathf.Clamp01(effort - 1f));
        }

        static float SizeMetres(string size) => size == "LARGE" ? 3.4f : size == "MEDIUM" ? 2.2f : 1.3f;

        void Update()
        {
            if (env == null) env = AquaphobiaEnvironment.Instance;
            if (env == null || tank[0] == null) return;
            var stage = env.CurrentStage;
            var s = env.Settings;
            SharkMode mode = stage != null ? stage.sharkMode : SharkMode.None;
            int count = Mathf.Clamp(Mathf.RoundToInt(s.sharkCount), 0, MaxSharks);
            float size = SizeMetres(s.sharkSize);
            float minDistance = Mathf.Max(1f, s.sharkDistance);
            Vector3 head = player != null ? player.EyePosition : new Vector3(0f, 1.6f, glassZ - 6f);
            float dt = Time.deltaTime;

            bool tankOn = mode == SharkMode.Tank || mode == SharkMode.Tunnel;
            for (int i = 0; i < MaxSharks; i++)
                UpdateTankShark(tank[i], tankOn && i < count, size, minDistance, head, dt);
            int seaCount = mode == SharkMode.Sea ? Mathf.Clamp(count, 0, sea.Length) : 0;
            for (int i = 0; i < sea.Length; i++)
                UpdateSeaShark(sea[i], i < seaCount, size, minDistance, head, dt, i);
        }

        // ---------------------------------------------------------------- tank

        void UpdateTankShark(Shark sh, bool wanted, float size, float minDistance, Vector3 head, float dt)
        {
            if (!wanted && !sh.active) { Show(sh, false); return; }
            float targetScale = wanted ? size : 0.01f;
            if (!sh.active)
            {
                // appear at the far end of the tank, small, and grow to size while swimming in
                sh.active = true;
                sh.scale = size * 0.3f;
                sh.t.position = KeepInside(new Vector3(sh.center.x, sh.height, tankMax.z - 1.2f), sh.scale * 0.5f);
                sh.t.rotation = Quaternion.LookRotation(new Vector3(Mathf.Sign(sh.speed), 0f, -0.3f));
            }
            sh.scale = Mathf.MoveTowards(sh.scale, targetScale, dt * 0.25f);
            if (!wanted && sh.scale <= 0.05f) { sh.active = false; Show(sh, false); return; }

            float half = sh.scale * 0.5f;
            float needed = minDistance + half;
            Vector3 p = sh.t.position;

            // where to swim: a point a little ahead on the shark's own loop, so it follows a smooth curve
            sh.angle += sh.speed * dt * Mathf.Lerp(1.3f, 0.8f, Mathf.InverseLerp(1.3f, 3.4f, sh.scale));
            float ahead = sh.angle + Mathf.Sign(sh.speed) * 0.45f;
            Vector3 goal = sh.center + new Vector3(Mathf.Cos(ahead) * sh.rx, 0f, Mathf.Sin(ahead) * sh.rz);
            goal.y = sh.height + Mathf.Sin(ahead * 2f) * sh.bob;
            if (!wanted) goal = new Vector3(sh.center.x, sh.height, tankMax.z - 1f);   // leaving: swim to the back
            goal = KeepOffTunnel(KeepInside(goal, half), half);
            // steer well clear of the patient (a metre more than the rule), so the hard limit below rarely acts
            Vector3 away = goal - head;
            float margin = needed + 1f;
            if (away.magnitude < margin)
            {
                goal = KeepOffTunnel(KeepInside(head + (away.sqrMagnitude > 0.0001f ? away.normalized : Vector3.forward) * margin, half), half);
                if (Vector3.Distance(goal, head) < margin)
                    goal = KeepInside(new Vector3(sh.center.x, sh.height, tankMax.z - 1f), half);   // turn away to the back
            }

            // swim forwards only, turning gently (big sharks turn more slowly); slow down for tight turns
            Vector3 fwd = sh.t.forward;
            Vector3 toGoal = goal - p;
            Vector3 desired = toGoal.sqrMagnitude > 0.0001f ? toGoal.normalized : fwd;
            desired.y = Mathf.Clamp(desired.y, -0.35f, 0.35f);
            float turnRate = Mathf.Lerp(50f, 28f, Mathf.InverseLerp(1.3f, 3.4f, sh.scale)) * Mathf.Deg2Rad;
            fwd = Vector3.RotateTowards(fwd, desired.normalized, turnRate * dt, 0f);
            float cruise = 0.7f + sh.scale * 0.22f;
            float speed = cruise * Mathf.Lerp(0.45f, 1f, Mathf.Clamp01(Vector3.Dot(fwd, desired)));
            p += fwd * speed * dt;

            // hard limits: inside the tank, off the tunnel glass, and never closer than the rule allows
            for (int k = 0; k < 3; k++)
            {
                p = KeepOffTunnel(KeepInside(p, half), half);
                Vector3 off = p - head;
                if (off.magnitude >= needed) break;
                p = head + (off.sqrMagnitude > 0.0001f ? off.normalized : Vector3.forward) * needed;
            }
            sh.t.SetPositionAndRotation(p, Quaternion.LookRotation(fwd, Vector3.up));
            sh.t.localScale = Vector3.one * sh.scale;
            SetEffort(sh, 1f + speed / cruise * 0.3f);
            // the rule is absolute: if the limits above could not keep the distance, the shark is not shown
            Show(sh, Vector3.Distance(p, head) - half >= minDistance - 0.05f);
        }

        Vector3 KeepInside(Vector3 p, float half)
        {
            float m = half + 0.4f;
            p.x = Mathf.Clamp(p.x, tankMin.x + m, tankMax.x - m);
            p.y = Mathf.Clamp(p.y, tankMin.y + 0.5f + half * 0.3f, tankMax.y - 0.7f - half * 0.3f);   // clear of the sand and the surface
            p.z = Mathf.Clamp(p.z, Mathf.Max(tankMin.z, glassZ) + m, tankMax.z - m);
            return p;
        }

        Vector3 KeepOffTunnel(Vector3 p, float half)
        {
            if (p.z < tunnelStartZ - half || p.z > tunnelEndZ + half + 0.5f) return p;
            Vector2 off = new Vector2(p.x - tunnelX, p.y - tunnelAxisY);
            float r = tunnelRadius + 0.5f + half * 0.3f;
            if (off.sqrMagnitude >= r * r) return p;
            if (off.sqrMagnitude < 0.0001f) off = Vector2.up;
            if (off.y < 0f) off.y = 0f;
            off = off.normalized * r;
            return new Vector3(tunnelX + off.x, tunnelAxisY + off.y, p.z);
        }

        // ---------------------------------------------------------------- sea

        void UpdateSeaShark(Shark sh, bool wanted, float size, float minDistance, Vector3 head, float dt, int index)
        {
            if (water == null) water = WaterController.Instance;
            if (water == null) { Show(sh, false); return; }
            if (!wanted && !sh.active) { Show(sh, false); return; }
            if (!sh.active)
            {
                sh.active = true;
                sh.scale = size;
                sh.velocity = Vector3.zero;
                sh.t.position = new Vector3(-seaHalfWidth, water.SurfaceY - 0.6f, Mathf.Max(seaLineZ, head.z + minDistance + 10f));
            }
            sh.scale = Mathf.MoveTowards(sh.scale, size, dt * 0.25f);

            // cruise slowly along the bay, far out; the line moves further out if the distance rule needs it
            sh.angle += dt * sh.speed / Mathf.Max(10f, seaHalfWidth);
            float lineZ = Mathf.Max(seaLineZ + index * 18f, head.z + minDistance + sh.scale);
            float x = Mathf.Sin(sh.angle) * seaHalfWidth;
            if (!wanted) lineZ += 200f;   // leaving: swim out to sea
            // the dorsal fin (about 0.2 of the length above the back) breaks the surface
            float y = water.SurfaceY + water.SwellAt(x, lineZ) - sh.scale * 0.1f;
            Vector3 goal = new Vector3(x, y, lineZ);
            Vector3 flatAway = new Vector3(goal.x - head.x, 0f, goal.z - head.z);
            float needed = minDistance + sh.scale * 0.5f;
            if (flatAway.magnitude < needed) goal += flatAway.normalized * (needed - flatAway.magnitude);

            Vector3 p = sh.t.position;
            Vector3 v = Vector3.ClampMagnitude((goal - p) * 0.8f, 2.5f);
            sh.velocity = Vector3.Lerp(sh.velocity, v, dt);
            p += sh.velocity * dt;
            p.y = y;
            sh.t.position = p;
            Vector3 heading = new Vector3(sh.velocity.x, 0f, sh.velocity.z);
            if (heading.sqrMagnitude > 0.0004f)
                sh.t.rotation = Quaternion.Slerp(sh.t.rotation, Quaternion.LookRotation(heading.normalized), dt * 1.2f);
            sh.t.localScale = Vector3.one * sh.scale;
            SetEffort(sh, 1f);
            Vector3 flat = new Vector3(p.x - head.x, 0f, p.z - head.z);
            Show(sh, flat.magnitude - sh.scale * 0.5f >= minDistance - 0.05f);
            if (!wanted && flat.magnitude > minDistance + 180f) { sh.active = false; Show(sh, false); }
        }
    }
}
