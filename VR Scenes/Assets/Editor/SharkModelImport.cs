using System.Linq;
using UnityEditor;
using UnityEditor.Animations;
using UnityEngine;
using UnityEngine.Rendering;

namespace Aquaphobia.EditorTools
{
    /// <summary>
    /// Gets the real shark model in Models/Shark ready for SharkDirector:
    ///  - the model's import settings: generic rig, looping swim clip, smooth normals, readable mesh;
    ///  - matte countershaded skin (dark back, pale belly) without sky reflections, so a shark close to a lamp or
    ///    the patient never flares white;
    ///  - an Animator controller that loops the swim clip (SharkDirector speeds it up when the shark swims faster);
    ///  - a prefab (Sharks/SharkModel.prefab) and the yaw that turns the model's nose to +Z.
    /// A prefab the user put in Models/Shark is used as it is (only its heading is measured).
    /// </summary>
    static class SharkModelImport
    {
        const string GeneratedFolder = "Assets/Aquaphobia/Sharks";
        const string PrefabPath = GeneratedFolder + "/SharkModel.prefab";
        const string ControllerPath = GeneratedFolder + "/SharkSwim.controller";

        public static GameObject Prepare(out float yaw)
        {
            yaw = 0f;
            string folder = SharkSceneBuilder.SharkModelFolder;
            if (!AssetDatabase.IsValidFolder(folder)) return null;

            string userPrefab = AssetDatabase.FindAssets("t:Prefab", new[] { folder }).Select(AssetDatabase.GUIDToAssetPath).FirstOrDefault();
            if (userPrefab != null)
            {
                var p = AssetDatabase.LoadAssetAtPath<GameObject>(userPrefab);
                yaw = Heading(p);
                return p;
            }

            string modelPath = AssetDatabase.FindAssets("t:Model", new[] { folder }).Select(AssetDatabase.GUIDToAssetPath).FirstOrDefault();
            if (modelPath == null) return null;
            ConfigureImporter(modelPath);

            var model = AssetDatabase.LoadAssetAtPath<GameObject>(modelPath);
            var clip = AssetDatabase.LoadAllAssetsAtPath(modelPath).OfType<AnimationClip>()
                .FirstOrDefault(c => !c.name.StartsWith("__preview__"));

            var go = (GameObject)PrefabUtility.InstantiatePrefab(model);
            go.name = "SharkModel";
            if (clip != null)
            {
                AssetDatabase.DeleteAsset(ControllerPath);
                var controller = AnimatorController.CreateAnimatorControllerAtPathWithClip(ControllerPath, clip);
                var animator = go.GetComponent<Animator>();
                if (animator == null) animator = go.AddComponent<Animator>();
                animator.runtimeAnimatorController = controller;
                animator.applyRootMotion = false;
                animator.cullingMode = AnimatorCullingMode.CullUpdateTransforms;   // no animation work when out of view
            }
            foreach (var r in go.GetComponentsInChildren<Renderer>())
            {
                r.shadowCastingMode = ShadowCastingMode.On;
                r.lightProbeUsage = LightProbeUsage.BlendProbes;
                if (r is SkinnedMeshRenderer smr) smr.updateWhenOffscreen = false;
            }
            yaw = Heading(go);
            var prefab = PrefabUtility.SaveAsPrefabAsset(go, PrefabPath);
            Object.DestroyImmediate(go);
            Debug.Log($"MindScene: shark model {modelPath} -> {PrefabPath} (swim clip: {(clip != null ? clip.name : "none")}, yaw {yaw:0})");
            return prefab;
        }

        static void ConfigureImporter(string path)
        {
            var imp = (ModelImporter)AssetImporter.GetAtPath(path);
            imp.animationType = ModelImporterAnimationType.Generic;
            imp.importCameras = false;
            imp.importLights = false;
            imp.isReadable = true;                               // Heading reads the vertices
            imp.importNormals = ModelImporterNormals.Calculate;  // softens the low-poly facets
            imp.normalSmoothingAngle = 80f;
            imp.materialImportMode = ModelImporterMaterialImportMode.ImportStandard;
            var clips = imp.clipAnimations.Length > 0 ? imp.clipAnimations : imp.defaultClipAnimations;
            foreach (var c in clips) { c.loopTime = true; c.loopPose = true; }
            imp.clipAnimations = clips;
            imp.SaveAndReimport();

            // the model's own materials, replaced by matte skin (the belly is the light one)
            Material back = Skin("SharkSkinBack", new Color(0.29f, 0.35f, 0.41f));
            Material belly = Skin("SharkSkinBelly", new Color(0.76f, 0.77f, 0.76f));
            bool remapped = false;
            foreach (var m in AssetDatabase.LoadAllAssetsAtPath(path).OfType<Material>())
            {
                string n = m.name.ToLowerInvariant();
                bool light = n.Contains("bottom") || n.Contains("belly") || n.Contains("white") || n.Contains("under");
                imp.AddRemap(new AssetImporter.SourceAssetIdentifier(typeof(Material), m.name), light ? belly : back);
                remapped = true;
            }
            if (remapped) imp.SaveAndReimport();
        }

        static Material Skin(string name, Color color)
        {
            string path = GeneratedFolder + "/" + name + ".mat";
            var mat = AssetDatabase.LoadAssetAtPath<Material>(path);   // kept (not recreated) so the importer's remap stays valid
            if (mat == null)
            {
                mat = new Material(Shader.Find("Universal Render Pipeline/Lit")) { name = name };
                AssetDatabase.CreateAsset(mat, path);
            }
            mat.SetColor("_BaseColor", color);
            mat.SetFloat("_Smoothness", 0.3f);
            mat.SetFloat("_Metallic", 0f);
            mat.SetFloat("_EnvironmentReflections", 0f);
            mat.EnableKeyword("_ENVIRONMENTREFLECTIONS_OFF");
            mat.enableInstancing = true;
            EditorUtility.SetDirty(mat);
            return mat;
        }

        /// <summary>
        /// The yaw (degrees) that turns the model's nose to +Z. The model's long horizontal axis is its length;
        /// the head end is the wide one (the tail end is only the thin, upright tail fin).
        /// </summary>
        static float Heading(GameObject root)
        {
            var points = new System.Collections.Generic.List<Vector3>();
            foreach (var smr in root.GetComponentsInChildren<SkinnedMeshRenderer>())
            {
                var baked = new Mesh();
                smr.BakeMesh(baked, true);
                var m = Matrix4x4.TRS(smr.transform.position, smr.transform.rotation, Vector3.one);
                foreach (var v in baked.vertices) points.Add(m.MultiplyPoint3x4(v));
                Object.DestroyImmediate(baked);
            }
            foreach (var mf in root.GetComponentsInChildren<MeshFilter>())
                if (mf.sharedMesh != null && mf.sharedMesh.isReadable)
                    foreach (var v in mf.sharedMesh.vertices) points.Add(mf.transform.TransformPoint(v));
            if (points.Count < 10) return 0f;

            var b = new Bounds(points[0], Vector3.zero);
            foreach (var p in points) b.Encapsulate(p);
            bool alongX = b.size.x > b.size.z;
            Vector3 axis = alongX ? Vector3.right : Vector3.forward, side = alongX ? Vector3.forward : Vector3.right;
            float half = (alongX ? b.extents.x : b.extents.z);
            float minA = float.MaxValue, maxA = float.MinValue, minB = float.MaxValue, maxB = float.MinValue;
            foreach (var p in points)
            {
                float t = Vector3.Dot(p - b.center, axis) / half, w = Vector3.Dot(p - b.center, side);
                if (t > 0.5f && t < 0.85f) { minA = Mathf.Min(minA, w); maxA = Mathf.Max(maxA, w); }
                if (t < -0.5f && t > -0.85f) { minB = Mathf.Min(minB, w); maxB = Mathf.Max(maxB, w); }
            }
            float widthPos = maxA - minA, widthNeg = maxB - minB;
            Vector3 nose = widthPos >= widthNeg ? axis : -axis;
            return Vector3.SignedAngle(nose, Vector3.forward, Vector3.up);
        }
    }
}
