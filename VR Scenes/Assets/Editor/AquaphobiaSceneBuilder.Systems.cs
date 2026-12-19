using System.Collections.Generic;
using UnityEditor;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;

namespace Aquaphobia.EditorTools
{
    /// <summary>
    /// Lighting, post-processing volumes, the environment manager, player, feedback, UI and the therapist
    /// configuration presets. BuildLightingAndVolumes runs first and returns the environment manager;
    /// BuildSystems then wires everything together.
    /// </summary>
    public static partial class AquaphobiaSceneBuilder
    {
        // ------------------------------------------------------------------ lighting and post-processing

        static EnvironmentManager BuildLightingAndVolumes()
        {
            // ---- lights
            var lights = Group("Lights", sRoot);
            var warm = new Color(1f, 0.86f, 0.72f);

            sSun = MakeLight(lights, "Sun", LightType.Directional, Vector3.zero, new Vector3(50f, -30f, 0f),
                             new Color(1f, 0.95f, 0.88f), SunLux, 0f);
            sSun.shadows = LightShadows.Soft;
            RenderSettings.sun = sSun;
            RenderSettings.ambientMode = AmbientMode.Flat;
            // grey fill so interiors are never pitch black (black ambient left the walls unlit)
            RenderSettings.ambientLight = new Color(0.50f, 0.55f, 0.60f);

            // ceiling lights match the light panels placed in Architecture.cs
            foreach (float x in new[] { -4.5f, 0f, 4.5f })
                foreach (float z in new[] { -37f, -29f })
                    sRoomLights.Add(MakeLight(lights, "ReceptionLight", LightType.Point,
                                              new Vector3(x, RecH - 0.5f, z), Vector3.zero, warm, 1.6f, 10f));

            foreach (float z in new[] { -22f, -14f, -8f })
                sRoomLights.Add(MakeLight(lights, "CorridorLight", LightType.Point,
                                          new Vector3(0f, CorH - 0.5f, z), Vector3.zero, warm, 1.2f, 8f));

            foreach (float x in new[] { -10f, 0f, 10f })
                foreach (float z in new[] { 0f, 8f, 16f, 24f, 32f })
                    sRoomLights.Add(MakeLight(lights, "HallLight", LightType.Point,
                                              new Vector3(x, HallH - 1f, z), Vector3.zero, warm, 1.4f, 14f));

            // ---- post-processing: above-water and underwater looks, blended by UnderwaterEffectController
            var post = Group("PostProcessing", sRoot);

            var aboveProfile = MakeVolumeProfile("Profile_AboveWater", false);
            var underProfile = MakeVolumeProfile("Profile_Underwater", true);

            var aboveVolume = Group("AboveWaterVolume", post).gameObject.AddComponent<Volume>();
            aboveVolume.isGlobal = true;
            aboveVolume.priority = 0f;
            aboveVolume.weight = 1f;
            aboveVolume.sharedProfile = aboveProfile;

            var underVolume = Group("UnderwaterVolume", post).gameObject.AddComponent<Volume>();
            underVolume.isGlobal = true;
            underVolume.priority = 1f;
            underVolume.weight = 0f;
            underVolume.sharedProfile = underProfile;

            var underwater = Group("UnderwaterEffects", post).gameObject.AddComponent<UnderwaterEffectController>();
            underwater.aboveWaterVolume = aboveVolume;
            underwater.underwaterVolume = underVolume;
            underwater.underwaterLights = sPoolLights.ToArray();

            // ---- environment manager (wired up in BuildSystems)
            var env = Group("Managers", sRoot).gameObject.AddComponent<EnvironmentManager>();
            env.underwater = underwater;
            return env;
        }

        static VolumeProfile MakeVolumeProfile(string name, bool underwater)
        {
            var profile = ScriptableObject.CreateInstance<VolumeProfile>();
            AssetDatabase.CreateAsset(profile, BuilderAssets.Root + "/Profiles/" + name + ".asset");

            var bloom = profile.Add<Bloom>(true);
            bloom.intensity.Override(underwater ? 0.05f : 0.02f);
            bloom.threshold.Override(1f);

            var vignette = profile.Add<Vignette>(true);
            vignette.intensity.Override(underwater ? 0.45f : 0.2f);
            vignette.smoothness.Override(0.5f);

            var colour = profile.Add<ColorAdjustments>(true);
            colour.postExposure.Override(0f);
            colour.saturation.Override(underwater ? -10f : 0f);
            colour.colorFilter.Override(underwater ? new Color(0.78f, 0.88f, 1f) : Color.white);

            var tone = profile.Add<Tonemapping>(true);
            tone.mode.Override(TonemappingMode.ACES);

            return profile;
        }

        // ------------------------------------------------------------------ player, managers and UI

        static void BuildSystems(PoolParts pool, EnvironmentManager env)
        {
            // therapist configuration presets (created once, never overwritten); the reference shallow-water view is the default
            env.configuration = CreateConfigurations();

            // player
            var player = Spawn(PfPlayer, sRoot, new Vector3(0f, 0f, -36f), 0f).GetComponent<PlayerController>();

            // the trigger takes the player's transform; PlayerController's transform sits at the feet, so no offset
            pool.Trigger.player = player.transform;
            pool.Trigger.feetOffset = 0f;

            // start anchors, indexed by StartLocation:
            // Reception, ChangingCorridor, PoolHallEntrance, PoolsideFar, PoolEdge, PoolSteps
            var anchorsRoot = Group("StartAnchors", sRoot);
            var anchors = new[]
            {
                Empty(anchorsRoot, "Start_Reception", new Vector3(0f, 0f, -36f), Vector3.zero).transform,
                Empty(anchorsRoot, "Start_ChangingCorridor", new Vector3(0f, 0f, -16f), Vector3.zero).transform,
                Empty(anchorsRoot, "Start_PoolHallEntrance", new Vector3(0f, 0f, -2.5f), Vector3.zero).transform,
                Empty(anchorsRoot, "Start_PoolsideFar", new Vector3(0f, 0f, 36f), new Vector3(0f, 180f, 0f)).transform,
                Empty(anchorsRoot, "Start_PoolEdge", new Vector3(0f, 0f, 3.5f), Vector3.zero).transform,
                Empty(anchorsRoot, "Start_PoolSteps", new Vector3(0f, 0f, 2f), Vector3.zero).transform,
                Empty(anchorsRoot, "Start_ShallowWater", new Vector3(-4.45f, -1.35f, 8f), new Vector3(0f, -8f, 0f)).transform,
            };

            // areas reported by EnvironmentManager as the participant's current zone
            env.zones = new[]
            {
                new EnvironmentManager.AreaZone { name = "Reception", center = new Vector3(0f, 1.5f, -33f), size = new Vector3(18f, 3f, 14f) },
                new EnvironmentManager.AreaZone { name = "Changing corridor", center = new Vector3(0f, 1.5f, -16f), size = new Vector3(7f, 3f, 20f) },
                new EnvironmentManager.AreaZone { name = "Pool hall", center = new Vector3(0f, 4.5f, 16f), size = new Vector3(32f, 9f, 44f) },
            };

            // lights the therapist can dim
            var dimmable = new List<Light>(sRoomLights);
            dimmable.AddRange(sPoolLights);

            // environment manager wiring
            env.water = pool.Water;
            env.waterTrigger = pool.Trigger;
            env.player = player;
            env.waterAudioPosition = pool.Water.transform;
            env.startAnchors = anchors;
            env.dimmableLights = dimmable.ToArray();

            // feedback (session records) and UI
            var feedback = env.gameObject.AddComponent<FeedbackManager>();

            // sound layer: indoor pool ambience, footsteps, water movement, splashes, swimming strokes and underwater mix
            env.gameObject.AddComponent<AquaphobiaAudioDirector>();

            var ui = Group("UI", sRoot).gameObject.AddComponent<UIManager>();
            ui.player = player;
            ui.environment = env;
            ui.feedback = feedback;
            ui.water = pool.Water;
        }
    }
}