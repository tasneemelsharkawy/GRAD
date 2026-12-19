using UnityEngine;
using UnityEngine.Rendering;

namespace Aquaphobia
{
    /// <summary>
    /// Faint suspended particles (motes, tiny debris) around the camera while the view is underwater.
    /// Created at runtime by UnderwaterEffectController. The emission follows its underwater blend,
    /// so nothing is visible above water. Particles are simulated in world space, so they hang in the water
    /// as the camera moves through them.
    /// </summary>
    public class UnderwaterParticles : MonoBehaviour
    {
        [Range(0f, 80f)] public float maxRate = 35f;
        [Tooltip("Size of the box in which motes appear, centred just in front of the camera.")]
        public Vector3 volumeSize = new Vector3(14f, 6f, 14f);

        ParticleSystem ps;
        ParticleSystem.EmissionModule emission;

        public static UnderwaterParticles Create(Transform cameraTransform)
        {
            var go = new GameObject("UnderwaterMotes");
            go.transform.SetParent(cameraTransform, false);
            go.transform.localPosition = new Vector3(0f, 0f, 3f);
            var p = go.AddComponent<UnderwaterParticles>();
            p.Build();
            return p;
        }

        /// <summary>0 = no motes, 1 = full amount.</summary>
        public void SetStrength(float amount)
        {
            if (emission.enabled) emission.rateOverTime = maxRate * Mathf.Clamp01(amount);
        }

        void Build()
        {
            ps = gameObject.AddComponent<ParticleSystem>();

            var main = ps.main;
            main.loop = true;
            main.playOnAwake = false;
            main.simulationSpace = ParticleSystemSimulationSpace.World;
            main.startLifetime = new ParticleSystem.MinMaxCurve(4f, 8f);
            main.startSpeed = new ParticleSystem.MinMaxCurve(0.02f, 0.08f);
            main.startSize = new ParticleSystem.MinMaxCurve(0.006f, 0.018f);
            main.startColor = new Color(0.85f, 0.95f, 1f, 0.22f);
            main.gravityModifier = 0f;
            main.maxParticles = 300;

            emission = ps.emission;
            emission.enabled = true;
            emission.rateOverTime = 0f;

            var shape = ps.shape;
            shape.shapeType = ParticleSystemShapeType.Box;
            shape.scale = volumeSize;

            var noise = ps.noise;
            noise.enabled = true;
            noise.strength = 0.08f;
            noise.frequency = 0.3f;

            var r = GetComponent<ParticleSystemRenderer>();
            r.renderMode = ParticleSystemRenderMode.Billboard;
            r.sharedMaterial = CreateMaterial();

            ps.Play();
        }

        static Material CreateMaterial()
        {
            var shader = Shader.Find("Universal Render Pipeline/Particles/Unlit");
            if (shader == null)
                throw new System.InvalidOperationException(
                    "Universal Render Pipeline/Particles/Unlit is required for underwater particles.");
            var m = new Material(shader) { name = "UnderwaterMotes" };
            if (m.HasProperty("_Surface")) m.SetFloat("_Surface", 1f);
            if (m.HasProperty("_Mode")) m.SetFloat("_Mode", 3f);
            if (m.HasProperty("_SrcBlend")) m.SetFloat("_SrcBlend", (float)BlendMode.SrcAlpha);
            if (m.HasProperty("_DstBlend")) m.SetFloat("_DstBlend", (float)BlendMode.OneMinusSrcAlpha);
            if (m.HasProperty("_ZWrite")) m.SetFloat("_ZWrite", 0f);
            m.EnableKeyword("_SURFACE_TYPE_TRANSPARENT");
            m.renderQueue = (int)RenderQueue.Transparent;
            return m;
        }
    }
}
