using System.Text;
using UnityEditor;
using UnityEditor.Build;
using UnityEngine;
using UnityEngine.Rendering;
#if MINDSCENE_XR_MANAGEMENT
using UnityEditor.XR.Management;
using UnityEditor.XR.Management.Metadata;
using UnityEngine.XR.Management;
#endif
#if MINDSCENE_OPENXR
using UnityEditor.XR.OpenXR.Features;
using UnityEngine.XR.OpenXR;
#endif

namespace MindScene.EditorTools
{
    /// <summary>
    /// One-click Meta Quest (standalone) configuration: switches to Android, applies Quest player settings, enables
    /// the OpenXR loader for Android with the Meta Quest feature and Oculus Touch controller profile, and sets
    /// single-pass instanced rendering. Safe to run repeatedly. Every change is listed in the Console.
    /// </summary>
    public static class MetaQuestSetup
    {
        const string XRSettingsFolder = "Assets/XR";

        [MenuItem("MindScene/Configure Meta Quest Build", priority = 0)]
        public static void Configure()
        {
            var log = new StringBuilder("MindScene Meta Quest setup:\n");

            if (EditorUserBuildSettings.activeBuildTarget != BuildTarget.Android)
            {
                if (!EditorUserBuildSettings.SwitchActiveBuildTarget(BuildTargetGroup.Android, BuildTarget.Android))
                {
                    Debug.LogError("MindScene: could not switch to Android. Install 'Android Build Support' (with OpenJDK and SDK/NDK) in Unity Hub, then run this again.");
                    return;
                }
                log.AppendLine("- Switched the build target to Android.");
            }

            var android = NamedBuildTarget.Android;
            PlayerSettings.SetScriptingBackend(android, ScriptingImplementation.IL2CPP);
            PlayerSettings.Android.targetArchitectures = AndroidArchitecture.ARM64;
            if (PlayerSettings.Android.minSdkVersion < AndroidSdkVersions.AndroidApiLevel32)
                PlayerSettings.Android.minSdkVersion = AndroidSdkVersions.AndroidApiLevel32;
            PlayerSettings.SetUseDefaultGraphicsAPIs(BuildTarget.Android, false);
            PlayerSettings.SetGraphicsAPIs(BuildTarget.Android, new[] { GraphicsDeviceType.Vulkan });
            PlayerSettings.colorSpace = ColorSpace.Linear;
            EditorUserBuildSettings.androidBuildSubtarget = MobileTextureSubtarget.ASTC;
            log.AppendLine("- Player settings: IL2CPP, ARM64, min API 32, Vulkan, linear colour, ASTC textures.");

#if MINDSCENE_XR_MANAGEMENT && MINDSCENE_OPENXR
            ConfigureXR(log);
#else
            log.AppendLine("- XR NOT configured: install 'OpenXR Plugin' (com.unity.xr.openxr) and 'XR Plugin Management' " +
                           "from the Package Manager (they are listed in Packages/manifest.json), then run this again.");
#endif
            AssetDatabase.SaveAssets();
            Debug.Log(log.ToString());
        }

#if MINDSCENE_XR_MANAGEMENT && MINDSCENE_OPENXR
        static void ConfigureXR(StringBuilder log)
        {
            if (!EditorBuildSettings.TryGetConfigObject(XRGeneralSettings.settingsKey, out XRGeneralSettingsPerBuildTarget perTarget) || perTarget == null)
            {
                if (!AssetDatabase.IsValidFolder(XRSettingsFolder)) AssetDatabase.CreateFolder("Assets", "XR");
                perTarget = ScriptableObject.CreateInstance<XRGeneralSettingsPerBuildTarget>();
                AssetDatabase.CreateAsset(perTarget, XRSettingsFolder + "/XRGeneralSettingsPerBuildTarget.asset");
                EditorBuildSettings.AddConfigObject(XRGeneralSettings.settingsKey, perTarget, true);
                log.AppendLine("- Created XR Plug-in Management settings.");
            }

            if (!perTarget.HasSettingsForBuildTarget(BuildTargetGroup.Android)) perTarget.CreateDefaultSettingsForBuildTarget(BuildTargetGroup.Android);
            if (!perTarget.HasManagerSettingsForBuildTarget(BuildTargetGroup.Android)) perTarget.CreateDefaultManagerSettingsForBuildTarget(BuildTargetGroup.Android);
            var general = perTarget.SettingsForBuildTarget(BuildTargetGroup.Android);
            general.InitManagerOnStart = true;
            var manager = perTarget.ManagerSettingsForBuildTarget(BuildTargetGroup.Android);
            if (XRPackageMetadataStore.AssignLoader(manager, "UnityEngine.XR.OpenXR.OpenXRLoader", BuildTargetGroup.Android))
                log.AppendLine("- OpenXR loader enabled for Android.");

            FeatureHelpers.RefreshFeatures(BuildTargetGroup.Android);
            var openxr = OpenXRSettings.GetSettingsForBuildTargetGroup(BuildTargetGroup.Android);
            if (openxr == null)
            {
                log.AppendLine("- OpenXR Android settings not found yet. Open Project Settings > XR Plug-in Management once, then run this again.");
                return;
            }
            openxr.renderMode = OpenXRSettings.RenderMode.SinglePassInstanced;
            int enabled = 0;
            foreach (var feature in openxr.GetFeatures())
            {
                string n = feature.GetType().Name;
                // Meta Quest support + Oculus Touch controllers. Matched by type name so no extra assembly is needed.
                if (n == "MetaQuestFeature" || n == "OculusTouchControllerProfile" || n == "MetaQuestTouchPlusControllerProfile")
                {
                    if (!feature.enabled) { feature.enabled = true; enabled++; }
                }
            }
            EditorUtility.SetDirty(openxr);
            EditorUtility.SetDirty(perTarget);
            log.AppendLine($"- OpenXR: single-pass instanced; Meta Quest feature and Touch controller profiles on ({enabled} newly enabled).");
            log.AppendLine("- Check Project Settings > XR Plug-in Management > Project Validation and apply any remaining fixes.");
        }
#endif
    }
}
