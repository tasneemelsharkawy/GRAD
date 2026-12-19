using UnityEngine;

namespace Aquaphobia
{
    /// <summary>
    /// An extra piece of sea surface that is only for looks (water around a platform, outside the area the
    /// WaterController reasons about). It builds a swell grid of its own size and uses the WaterController's live
    /// material, so colour, clarity, waves and the therapist's settings always match the main surface.
    /// </summary>
    [RequireComponent(typeof(MeshFilter), typeof(MeshRenderer))]
    public class SharedWaterSurface : MonoBehaviour
    {
        public Vector2 min = new Vector2(-1500f, -1500f);
        public Vector2 max = new Vector2(1500f, 0f);
        public int cells = 200;

        MeshRenderer mr;
        WaterController water;

        void Start()
        {
            mr = GetComponent<MeshRenderer>();
            water = WaterController.Instance != null ? WaterController.Instance : FindAnyObjectByType<WaterController>();
            var mesh = WaterController.BuildGridMesh((max.x - min.x) * 0.5f, (max.y - min.y) * 0.5f, cells);
            // the grid is finest at its -Z edge; flip it so it is finest at +Z, next to the main surface
            var v = mesh.vertices;
            for (int i = 0; i < v.Length; i++) v[i].z = -v[i].z;
            mesh.vertices = v;
            var t = mesh.triangles;
            for (int i = 0; i < t.Length; i += 3) { int a = t[i + 1]; t[i + 1] = t[i + 2]; t[i + 2] = a; }
            mesh.triangles = t;
            mesh.RecalculateBounds();
            var b = mesh.bounds;
            b.Expand(new Vector3(0f, 3f, 0f));
            mesh.bounds = b;
            GetComponent<MeshFilter>().sharedMesh = mesh;
            mr.shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off;
            mr.receiveShadows = false;
        }

        void LateUpdate()
        {
            if (water == null || mr == null) return;
            transform.position = new Vector3((min.x + max.x) * 0.5f, water.SurfaceY, (min.y + max.y) * 0.5f);
            if (water.SurfaceMaterial != null && mr.sharedMaterial != water.SurfaceMaterial) mr.sharedMaterial = water.SurfaceMaterial;
            // hidden while the water's reflection probe captures, like the main surface
            mr.enabled = water.surfaceRenderer == null || water.surfaceRenderer.enabled;
        }
    }
}
