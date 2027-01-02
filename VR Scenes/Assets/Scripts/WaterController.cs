using System;
using System.Collections;
using UnityEngine;

namespace Aquaphobia
{
    /// <summary>
    /// Single source of truth for the pool water: surface height, pool bounds, floor profile, depth queries and
    /// material parameters. Every other system (player, triggers, underwater effects, UI, signs) asks this class,
    /// so what you SEE (the surface mesh), what you can DO (wading limits) and what is REPORTED (depth readouts)
    /// always agree. The surface mesh is flat (ripples are shader-only normals, no vertex displacement), so the
    /// visible surface is exactly at SurfaceY.
    /// </summary>
    [DefaultExecutionOrder(-50)]
    [DisallowMultipleComponent]
    public class WaterController : MonoBehaviour
    {
        public static WaterController Instance { get; private set; }

        [Header("Pool geometry (world space, metres)")]
        public Vector2 poolMinXZ = new Vector2(-6f, 4f);
        public Vector2 poolMaxXZ = new Vector2(6f, 29f);
        [Tooltip("Height of the pool edge / deck.")]
        public float rimY = 0f;
        [Tooltip("x = world Z, y = pool floor height (Y). Linear between points.")]
        public Vector2[] floorProfile =
        {
            new Vector2(4f, -1.1f), new Vector2(11f, -1.1f), new Vector2(19f, -3f), new Vector2(29f, -3f)
        };

        [Header("Rendering")]
        public MeshRenderer surfaceRenderer;
        public ReflectionProbe reflectionProbe;
        public Color shallowColor = new Color(0.12f, 0.62f, 0.68f, 1f);
        public Color deepColor = new Color(0.02f, 0.18f, 0.30f, 1f);
        public Color undersideColor = new Color(0.05f, 0.30f, 0.40f, 1f);

        [Header("Open sea (0 = indoor pool)")]
        [Tooltip("0 = one flat quad (pool). Above 0: a grid this many cells across, finer near the shore and the " +
                 "middle, so the swell can move the surface.")]
        public int surfaceGridCells;
        [Tooltip("Swell height in metres at full water movement. 0 = no swell (pool).")]
        public float swellAtFullMovement;
        [Tooltip("Wavelength of the main swell, metres.")]
        public float swellLength = 16f;
        [Tooltip("Foam where the water thins out over the sand (sea only).")]
        [Range(0f, 1f)] public float shoreFoam;
        [Tooltip("Open ocean with no shore: the swell does not fade out at the -Z edge of the water.")]
        public bool openOcean;
        [Tooltip("Height in metres of the waves breaking on the beach at full water movement. 0 = none (pool, open ocean).")]
        public float breakerAtFullMovement;
        [Tooltip("Seconds between breaking waves.")]
        public float breakerPeriod = 7.5f;
        [Tooltip("Metres between breaking crests.")]
        public float breakerSpacing = 16f;
        [Tooltip("The shoreline follows BeachShape.ShoreOffset (the beach scenes) instead of the straight -Z edge.")]
        public bool curvedShore;

        [Header("Behaviour")]
        [Tooltip("Metres per second the surface moves when the configured water level changes. Kept slow on purpose.")]
        public float levelChangeSpeed = 0.05f;

        public event Action LevelChanged;

        public float SurfaceY { get; private set; }
        public float ShallowEndDepth => SurfaceY - floorProfile[0].y;
        public float DeepEndDepth => SurfaceY - floorProfile[floorProfile.Length - 1].y;
        public Vector3 PoolCenter => new Vector3((poolMinXZ.x + poolMaxXZ.x) * 0.5f, SurfaceY, (poolMinXZ.y + poolMaxXZ.y) * 0.5f);

        Material mat;
        float targetY;
        bool capturing;
        float reflectionRefreshAt = -1f;
        static readonly RaycastHit[] hitBuffer = new RaycastHit[24];
        ExposureConfiguration subscribedTo;

        void Awake()
        {
            Instance = this;
            if (surfaceRenderer == null) surfaceRenderer = GetComponent<MeshRenderer>();
            BuildSurfaceMesh();
            if (surfaceRenderer != null) mat = surfaceRenderer.material; // instance

            var cfg = ExposureConfiguration.Active;
            targetY = rimY + (cfg != null ? cfg.waterLevelFromRim : -0.15f);
            SurfaceY = targetY;
            PositionSurface();
            ApplyVisuals();
        }

        void OnEnable()
        {
            Subscribe();
        }

        void OnDisable()
        {
            if (subscribedTo != null) subscribedTo.Changed -= OnConfigChanged;
            subscribedTo = null;
        }

        void OnDestroy()
        {
            if (Instance == this) Instance = null;
        }

        void Subscribe()
        {
            var cfg = ExposureConfiguration.Active;
            if (cfg == null || cfg == subscribedTo) return;
            if (subscribedTo != null) subscribedTo.Changed -= OnConfigChanged;
            subscribedTo = cfg;
            cfg.Changed += OnConfigChanged;
        }

        void Start()
        {
            Subscribe();
            RefreshReflections();
        }

        void OnConfigChanged()
        {
            var cfg = ExposureConfiguration.Active;
            if (cfg != null) targetY = rimY + cfg.waterLevelFromRim;
            ApplyVisuals();
        }

        void Update()
        {
            if (!Mathf.Approximately(SurfaceY, targetY))
            {
                SurfaceY = Mathf.MoveTowards(SurfaceY, targetY, levelChangeSpeed * Time.deltaTime);
                PositionSurface();
                LevelChanged?.Invoke();
            }

            if (reflectionRefreshAt > 0f && Time.unscaledTime >= reflectionRefreshAt)
            {
                reflectionRefreshAt = -1f;
                RefreshReflections();
            }
        }

        // ------------------------------------------------------------------ queries

        public Rect PoolRect => Rect.MinMaxRect(poolMinXZ.x, poolMinXZ.y, poolMaxXZ.x, poolMaxXZ.y);

        public bool IsInsidePoolXZ(Vector3 p)
        {
            return p.x >= poolMinXZ.x && p.x <= poolMaxXZ.x && p.z >= poolMinXZ.y && p.z <= poolMaxXZ.y;
        }

        /// <summary>Horizontal distance to the pool opening (0 when above it).</summary>
        public float DistanceToPoolXZ(Vector3 p)
        {
            float dx = Mathf.Max(Mathf.Max(poolMinXZ.x - p.x, 0f), p.x - poolMaxXZ.x);
            float dz = Mathf.Max(Mathf.Max(poolMinXZ.y - p.z, 0f), p.z - poolMaxXZ.y);
            return Mathf.Sqrt(dx * dx + dz * dz);
        }

        public Vector3 ClampToPool(Vector3 p)
        {
            return new Vector3(Mathf.Clamp(p.x, poolMinXZ.x, poolMaxXZ.x), p.y, Mathf.Clamp(p.z, poolMinXZ.y, poolMaxXZ.y));
        }

        public bool IsPointInWater(Vector3 p)
        {
            return IsInsidePoolXZ(p) && p.y < SurfaceY;
        }

        /// <summary>Designed floor height from the profile (ignores steps and other objects).</summary>
        public float GetFloorProfileY(float worldZ)
        {
            if (floorProfile == null || floorProfile.Length == 0) return rimY - 1f;
            if (worldZ <= floorProfile[0].x) return floorProfile[0].y;
            for (int i = 1; i < floorProfile.Length; i++)
            {
                if (worldZ <= floorProfile[i].x)
                {
                    float t = Mathf.InverseLerp(floorProfile[i - 1].x, floorProfile[i].x, worldZ);
                    return Mathf.Lerp(floorProfile[i - 1].y, floorProfile[i].y, t);
                }
            }
            return floorProfile[floorProfile.Length - 1].y;
        }

        /// <summary>Actual solid floor height below a point (raycast, so steps are included).</summary>
        public float GetFloorY(Vector3 p)
        {
            Vector3 origin = new Vector3(p.x, SurfaceY + 2f, p.z);
            int mask = ~(1 << 2); // ignore the "Ignore Raycast" layer used by safety barriers and water volume
            int n = Physics.RaycastNonAlloc(origin, Vector3.down, hitBuffer, 14f, mask, QueryTriggerInteraction.Ignore);
            float bestDist = float.MaxValue;
            float y = GetFloorProfileY(p.z);
            for (int i = 0; i < n; i++)
            {
                if (hitBuffer[i].collider is CharacterController) continue;
                if (hitBuffer[i].distance < bestDist)
                {
                    bestDist = hitBuffer[i].distance;
                    y = hitBuffer[i].point.y;
                }
            }
            return y;
        }

        public float GetDepthAt(Vector3 p)
        {
            return Mathf.Max(0f, SurfaceY - GetFloorY(p));
        }

        static readonly Vector2[] SwellDirs = { new Vector2(0.25f, -1f).normalized, new Vector2(-0.55f, -1f).normalized, new Vector2(0.9f, -1f).normalized };
        static readonly float[] SwellLens = { 1f, 0.53f, 0.31f };
        static readonly float[] SwellAmps = { 0.62f, 0.26f, 0.12f };

        /// <summary>
        /// Height of the open-sea swell above SurfaceY at a point (0 in the pool). The same waves the water shader
        /// draws (SeaSwell in AquaWater.shader), so buoys and boats ride on the visible surface.
        /// </summary>
        public float SwellAt(float x, float z)
        {
            return SeaSwellAt(x, z) + BreakerAt(x, z, out _);
        }

        static float Hash(float n) { float v = Mathf.Sin(n * 12.9898f) * 43758.5453f; return v - Mathf.Floor(v); }

        /// <summary>Metres out to sea from the shoreline (which curves along the beach when curvedShore is set).</summary>
        public float ShoreDistance(float x, float z) => z - ShoreZ - (curvedShore ? BeachShape.ShoreOffset(x) : 0f);

        /// <summary>How the crest lines bend along the beach; the bend drifts slowly, so no two sets look alike.</summary>
        static float CrestBend(float x, float t) =>
            Mathf.Sin(x * 0.045f) * 1.2f + Mathf.Sin(x * 0.11f + 1.3f) * 0.4f + Mathf.Sin(x * 0.021f + t * 0.045f) * 1.8f;

        /// <summary>
        /// Each wave peaks in different places along its crest and is low in between, so it breaks in sections
        /// instead of as one straight line. 0.1-1.2. Same as the shader's Breaker.
        /// </summary>
        static float CrestPeaks(float x, float id)
        {
            float p = Mathf.Clamp01(0.55f + 0.3f * Mathf.Sin(x * 0.05f + id * 2.39f) + 0.25f * Mathf.Sin(x * 0.13f - id * 1.7f));
            return Mathf.Lerp(0.1f, 1.2f, p * p);
        }

        /// <summary>Shoreline distance used by the breaking waves, including the crest bend.</summary>
        public float BreakerDistance(float x, float z) => ShoreDistance(x, z) + CrestBend(x, Time.timeSinceLevelLoad);
        public float ShoreZ => mat != null ? mat.GetFloat("_ShoreZ") : poolMinXZ.y;
        public bool HasBreakers => mat != null && breakerAtFullMovement > 0f && mat.GetFloat("_BreakerHeight") > 0.0001f;

        /// <summary>
        /// For the swash at x: how far (0-1) the current wave's run-up has got, counted from the moment its crest
        /// reaches the shoreline, and the relative size (0.7-1.3) of that wave. Same timing as the shader.
        /// </summary>
        public void BreakerArrival(float x, out float phase, out float size)
        {
            float L = Mathf.Max(4f, breakerSpacing), P = Mathf.Max(3f, breakerPeriod);
            float t = Time.timeSinceLevelLoad;
            float u = (CrestBend(x, t) - 0.4f) / L + t / P;   // at the shoreline itself
            phase = u - Mathf.Floor(u);
            size = (0.7f + 0.6f * Hash(Mathf.Floor(u))) * CrestPeaks(x, Mathf.Floor(u));
        }

        /// <summary>CPU copy of the shader's breaking waves (AquaWater.shader, Breaker).</summary>
        public float BreakerAt(float x, float z, out float foam)
        {
            foam = 0f;
            if (!HasBreakers) return 0f;
            float d = BreakerDistance(x, z);
            if (d < 0f || d > 30f) return 0f;
            float L = Mathf.Max(4f, mat.GetFloat("_BreakerLength")), P = Mathf.Max(3f, mat.GetFloat("_BreakerPeriod"));
            float u = d / L + Time.timeSinceLevelLoad / P;
            float v = u - Mathf.Floor(u);
            float id = Mathf.Floor(u) + (v > 0.85f ? 1f : 0f);
            float size = (0.7f + 0.6f * Hash(id)) * CrestPeaks(x, id);
            float breaking = Mathf.SmoothStep(0f, 1f, Mathf.InverseLerp(9f, 4f, d));
            float front = Mathf.Lerp(0.14f, 0.06f, breaking);
            float shape = v < 1f - front ? Mathf.Pow(1f - v / (1f - front), 2.2f) : Mathf.SmoothStep(0f, 1f, Mathf.InverseLerp(1f - front, 1f, v));
            float amp = mat.GetFloat("_BreakerHeight") * size
                        * Mathf.SmoothStep(0f, 1f, Mathf.InverseLerp(28f, 10f, d)) * Mathf.SmoothStep(0f, 1f, Mathf.InverseLerp(0.3f, 3.5f, d))
                        * (1f + 0.35f * Mathf.SmoothStep(0f, 1f, Mathf.InverseLerp(10f, 4f, d)));
            foam = breaking * size;
            return amp * shape;
        }

        float SeaSwellAt(float x, float z)
        {
            if (mat == null || swellAtFullMovement <= 0f) return 0f;
            float height = mat.GetFloat("_SwellHeight");
            if (height <= 0.0001f) return 0f;
            float length = Mathf.Max(2f, mat.GetFloat("_SwellLength"));
            float shore = Mathf.Clamp01(ShoreDistance(x, z) / 10f);
            float amp = height * 0.5f * shore;
            float t = Time.timeSinceLevelLoad;   // the shader's _Time.y
            float h = 0f;
            for (int i = 0; i < 3; i++)
            {
                float k = 2f * Mathf.PI / (length * SwellLens[i]);
                float w = Mathf.Sqrt(9.81f * k);
                h += SwellAmps[i] * amp * Mathf.Sin((x * SwellDirs[i].x + z * SwellDirs[i].y) * k - w * t);
            }
            return h;
        }

        public static string FormatDepth(float metres)
        {
            metres = Mathf.Max(0f, metres);
            float totalInches = metres * 39.3701f;
            int feet = Mathf.FloorToInt(totalInches / 12f);
            int inches = Mathf.RoundToInt(totalInches - feet * 12f);
            if (inches == 12) { feet++; inches = 0; }
            return $"{metres:0.00} m ({feet} ft {inches} in)";
        }

        // ------------------------------------------------------------------ visuals

        void BuildSurfaceMesh()
        {
            var mf = GetComponent<MeshFilter>();
            if (mf == null) return;
            const float inset = 0.005f;
            float hx = (poolMaxXZ.x - poolMinXZ.x) * 0.5f - inset;
            float hz = (poolMaxXZ.y - poolMinXZ.y) * 0.5f - inset;
            if (surfaceGridCells > 0) { mf.sharedMesh = BuildGridMesh(hx, hz, Mathf.Clamp(surfaceGridCells, 8, 250)); return; }
            var mesh = new Mesh { name = "WaterSurface" };
            mesh.vertices = new[]
            {
                new Vector3(-hx, 0f, -hz), new Vector3(-hx, 0f, hz), new Vector3(hx, 0f, hz), new Vector3(hx, 0f, -hz)
            };
            mesh.uv = new[] { new Vector2(0, 0), new Vector2(0, 1), new Vector2(1, 1), new Vector2(1, 0) };
            mesh.normals = new[] { Vector3.up, Vector3.up, Vector3.up, Vector3.up };
            mesh.triangles = new[] { 0, 1, 2, 0, 2, 3 };
            mesh.RecalculateBounds();
            mf.sharedMesh = mesh;
        }

        /// <summary>
        /// Sea surface grid: cells grow quadratically away from the shore (the -Z edge) and away from the middle, so
        /// the swell is smooth where the patient is and the far sea costs few vertices.
        /// </summary>
        public static Mesh BuildGridMesh(float hx, float hz, int cells)
        {
            int n = cells + 1;
            var verts = new Vector3[n * n];
            var uvs = new Vector2[n * n];
            var normals = new Vector3[n * n];
            for (int j = 0; j < n; j++)
            {
                float v = j / (float)cells;
                float z = -hz + 2f * hz * v * v;
                for (int i = 0; i < n; i++)
                {
                    float u = i / (float)cells * 2f - 1f;
                    float x = hx * Mathf.Sign(u) * u * u;
                    int k = j * n + i;
                    verts[k] = new Vector3(x, 0f, z);
                    uvs[k] = new Vector2((x / hx + 1f) * 0.5f, (z / hz + 1f) * 0.5f);
                    normals[k] = Vector3.up;
                }
            }
            var tris = new int[cells * cells * 6];
            int t = 0;
            for (int j = 0; j < cells; j++)
                for (int i = 0; i < cells; i++)
                {
                    int a = j * n + i, b = a + n;
                    tris[t++] = a; tris[t++] = b; tris[t++] = b + 1;
                    tris[t++] = a; tris[t++] = b + 1; tris[t++] = a + 1;
                }
            var mesh = new Mesh { name = "SeaSurface", indexFormat = UnityEngine.Rendering.IndexFormat.UInt32 };
            mesh.vertices = verts;
            mesh.uv = uvs;
            mesh.normals = normals;
            mesh.triangles = tris;
            mesh.RecalculateBounds();
            var bounds = mesh.bounds;
            bounds.Expand(new Vector3(0f, 3f, 0f));   // the swell moves vertices in the shader
            mesh.bounds = bounds;
            return mesh;
        }

        void PositionSurface()
        {
            transform.position = new Vector3((poolMinXZ.x + poolMaxXZ.x) * 0.5f, SurfaceY, (poolMinXZ.y + poolMaxXZ.y) * 0.5f);
        }

        /// <summary>The live water material (an instance), for extra surfaces that must look the same (SharedWaterSurface).</summary>
        public Material SurfaceMaterial => mat;

        /// <summary>Another colour for the water, or null for its own (SceneObjects).</summary>
        public Color? Tint
        {
            get => tint;
            set { if (tint == value) return; tint = value; ApplyVisuals(); }
        }
        Color? tint;

        /// <summary>The pool looks empty. Only the picture changes: depth, limits and level stay as they are.</summary>
        public bool Hidden
        {
            get => hidden;
            // Not "enabled": CaptureReflection switches that itself.
            set { hidden = value; if (surfaceRenderer != null) surfaceRenderer.forceRenderingOff = value; }
        }
        bool hidden;

        public void ApplyVisuals()
        {
            if (mat == null) return;
            var cfg = ExposureConfiguration.Active;
            float clarity = cfg != null ? cfg.waterClarity : 0.85f;
            float refl = cfg != null ? cfg.surfaceReflectivity : 0.5f;
            float ripple = cfg != null ? cfg.rippleStrength : 0.25f;

            Color murk = new Color(0.035f, 0.08f, 0.14f, 1f);
            Color shallow = tint ?? shallowColor, deep = tint.HasValue ? tint.Value * 0.45f : deepColor, under = tint.HasValue ? tint.Value * 0.6f : undersideColor;
            mat.SetColor("_ShallowColor", Color.Lerp(murk, shallow, clarity));
            mat.SetColor("_DeepColor", Color.Lerp(murk * 0.5f, deep, clarity));
            mat.SetColor("_UnderColor", Color.Lerp(murk * 0.7f, under, clarity));
            mat.SetFloat("_Clarity", clarity);
            mat.SetFloat("_Dye", tint.HasValue ? 1f : 0f);
            mat.SetFloat("_Reflectivity", refl);
            mat.SetFloat("_WaveStrength", ripple);
            mat.SetFloat("_CausticStrength", Mathf.Lerp(0.1f, 1.15f, clarity));
            if (swellAtFullMovement > 0f)
            {
                // the sea: the movement setting is the wave height (always a little swell, never a flat sea)
                mat.SetFloat("_SwellHeight", Mathf.Lerp(0.05f, swellAtFullMovement, ripple));
                mat.SetFloat("_SwellLength", Mathf.Lerp(swellLength * 0.8f, swellLength * 1.4f, ripple));
                mat.SetFloat("_ShoreZ", openOcean ? -100000f : poolMinXZ.y);
                mat.SetFloat("_FoamStrength", shoreFoam);
            }
            // waves breaking on the beach: never fully flat, bigger with the movement setting
            mat.SetFloat("_BreakerHeight", breakerAtFullMovement > 0f && !openOcean ? Mathf.Lerp(0.08f, breakerAtFullMovement, ripple) : 0f);
            mat.SetFloat("_BreakerPeriod", breakerPeriod);
            mat.SetFloat("_BreakerLength", breakerSpacing);
            mat.SetFloat("_ShoreBend", curvedShore && !openOcean ? 1f : 0f);

            // lighting changes alter what the surface reflects; re-capture shortly after the last change
            reflectionRefreshAt = Time.unscaledTime + 0.8f;
        }

        /// <summary>Re-renders the reflection probe (with the water hidden so it does not reflect itself).</summary>
        public void RefreshReflections()
        {
            if (reflectionProbe == null || capturing || !isActiveAndEnabled) return;
            StartCoroutine(CaptureReflection());
        }

        IEnumerator CaptureReflection()
        {
            capturing = true;
            yield return null;
            if (surfaceRenderer != null) surfaceRenderer.enabled = false;
            int id = reflectionProbe.RenderProbe();
            int guard = 0;
            while (!reflectionProbe.IsFinishedRendering(id) && guard++ < 90) yield return null;
            if (surfaceRenderer != null) surfaceRenderer.enabled = true;
            if (mat != null && reflectionProbe.texture != null) mat.SetTexture("_ReflectionCube", reflectionProbe.texture);
            capturing = false;
        }
    }
}