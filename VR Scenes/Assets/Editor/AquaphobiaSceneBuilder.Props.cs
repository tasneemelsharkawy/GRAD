using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;

namespace Aquaphobia.EditorTools
{
    public static partial class AquaphobiaSceneBuilder
    {
        // Prefab names (saved to Assets/AquaphobiaGenerated/Prefabs)
        const string PfPlayer = "Player";
        const string PfDoorGlass = "SlidingDoor_Glass";
        const string PfDoorOpaque = "SlidingDoor_Opaque";
        const string PfSteps = "PoolSteps";
        const string PfDepthSign = "DepthSign";
        const string PfRope = "SafetyRope";
        const string PfPoolLight = "PoolLight";
        const string PfBench = "Bench";
        const string PfPalm = "PalmPlant";
        const string PfLifeguard = "LifeguardChair";

        static void CreatePrefabs()
        {
            DestroyAfterSave(CreatePlayer(), PfPlayer);
            DestroyAfterSave(CreateDoor(true), PfDoorGlass);
            DestroyAfterSave(CreateDoor(false), PfDoorOpaque);
            DestroyAfterSave(CreateSteps(), PfSteps);
            DestroyAfterSave(CreateDepthSign(), PfDepthSign);
            DestroyAfterSave(CreateSafetyRope(), PfRope);
            DestroyAfterSave(CreatePoolLight(), PfPoolLight);
            DestroyAfterSave(CreateBench(), PfBench);
            DestroyAfterSave(CreatePalm(), PfPalm);
            DestroyAfterSave(CreateLifeguardChair(), PfLifeguard);
        }

        static void DestroyAfterSave(GameObject go, string prefabName)
        {
            SavePrefab(go, prefabName);
            Object.DestroyImmediate(go);
        }

        // ------------------------------------------------------------------ player

        static GameObject CreatePlayer()
        {
            var root = new GameObject("Player");
            var cc = root.AddComponent<CharacterController>();
            cc.height = 1.8f;
            cc.radius = 0.3f;
            cc.center = new Vector3(0f, 0.9f, 0f);
            cc.stepOffset = 0.36f;    // pool steps rise 0.34 m
            cc.slopeLimit = 45f;
            cc.skinWidth = 0.03f;
            cc.minMoveDistance = 0f;

            var pivot = Empty(root.transform, "CameraPivot", new Vector3(0f, 1.65f, 0f), Vector3.zero);
            var camGo = new GameObject("Camera");
            camGo.tag = "MainCamera";
            camGo.transform.SetParent(pivot.transform, false);
            var cam = camGo.AddComponent<Camera>();
            cam.clearFlags = CameraClearFlags.Skybox;
            cam.fieldOfView = 78f;   // wider view so more of the pool, walls and steps stay in frame
            cam.nearClipPlane = 0.05f;
            cam.farClipPlane = 300f;
            cam.allowHDR = true;
            camGo.AddComponent<AudioListener>();
            var lp = camGo.AddComponent<AudioLowPassFilter>();
            lp.cutoffFrequency = 22000f;
            lp.enabled = false; // EnvironmentManager enables it only while the view is underwater

            var data = cam.GetUniversalAdditionalCameraData();
            data.renderPostProcessing = true;
            data.requiresDepthOption = CameraOverrideOption.On;   // water depth
            data.requiresColorOption = CameraOverrideOption.On;   // water refraction
            data.antialiasing = AntialiasingMode.SubpixelMorphologicalAntiAliasing;

            var pc = root.AddComponent<PlayerController>();
            pc.cameraPivot = pivot.transform;
            pc.playerCamera = cam;
            var pi = root.AddComponent<PlayerInteraction>();
            pi.playerCamera = cam;
            return root;
        }

        // ------------------------------------------------------------------ doors

        /// <summary>
        /// Pocket sliding door (2.4 x 2.4 m opening). The leaf slides into the wall slowly. The pool-hall door is
        /// opaque on purpose: nothing about the pool is visible until the participant opens it.
        /// </summary>
        static GameObject CreateDoor(bool glass)
        {
            var root = new GameObject(glass ? PfDoorGlass : PfDoorOpaque);
            Box(root.transform, "JambL", new Vector3(-1.25f, 1.2f, 0f), new Vector3(0.1f, DoorH, 0.36f), M.Metal, false, false);
            Box(root.transform, "JambR", new Vector3(1.25f, 1.2f, 0f), new Vector3(0.1f, DoorH, 0.36f), M.Metal, false, false);
            Box(root.transform, "Head", new Vector3(0f, DoorH + 0.05f, 0f), new Vector3(2.6f, 0.1f, 0.36f), M.Metal, false, false);

            var leaf = Box(root.transform, "Leaf", new Vector3(0f, 1.2f, 0f), new Vector3(DoorW, DoorH, 0.06f),
                           glass ? M.GlassTinted : M.DoorPanel, true, false, !glass);
            Box(leaf.transform, "HandleA", new Vector3(0.85f, 0f, -0.05f), new Vector3(0.04f, 0.9f, 0.04f), M.Chrome, false, false);
            Box(leaf.transform, "HandleB", new Vector3(0.85f, 0f, 0.05f), new Vector3(0.04f, 0.9f, 0.04f), M.Chrome, false, false);

            // looking at the doorway (open or closed) always finds the door
            var sensor = Empty(root.transform, "Sensor", new Vector3(0f, 1.2f, 0f), Vector3.zero);
            var bc = sensor.AddComponent<BoxCollider>();
            bc.isTrigger = true;
            bc.size = new Vector3(DoorW, DoorH, 0.8f);

            var it = root.AddComponent<Interactable>();
            it.type = InteractionType.Door;
            it.doorLeaf = leaf.transform;
            it.openOffset = new Vector3(DoorW, 0f, 0f);
            it.doorSeconds = 1.8f;
            it.openPrompt = "Open the door";
            it.closePrompt = "Close the door";
            return root;
        }

        // ------------------------------------------------------------------ pool steps

        /// <summary>
        /// Pool entry steps. Local origin = deck level at the pool edge, +Z points into the pool.
        /// 3 broad steps down to the shallow shelf, between two stainless handrails. An invisible gate (Ignore Raycast layer) keeps
        /// the steps closed until the participant unlocks them with E.
        /// </summary>
        static GameObject CreateSteps()
        {
            var root = new GameObject("PoolSteps");
            const float floor = -1.35f, rise = 0.34f, tread = 0.42f, width = 2.6f;

            for (int i = 0; i < 3; i++)
            {
                float top = -rise * (i + 1);
                float h = top - floor;
                var step = Box(root.transform, "Step" + (i + 1), new Vector3(0f, floor + h * 0.5f, tread * i + tread * 0.5f),
                    new Vector3(width, h, tread), M.PoolTile, true, false);
                step.GetComponent<BoxCollider>().sharedMaterial = M.PoolPhysics;
                // contrasting nosing so the step edge is easy to see through the water
                Box(root.transform, "Nosing" + (i + 1), new Vector3(0f, top + 0.006f, tread * i + 0.04f),
                    new Vector3(width, 0.012f, 0.08f), M.LaneLine, false, false);
            }

            foreach (float sx in new[] { -1f, 1f })
            {
                string s = sx < 0 ? "L" : "R";
                float x = sx * (width * 0.5f + 0.1f);
                Box(root.transform, "RailPostDeck_" + s, new Vector3(x, 0.5f, -0.25f), new Vector3(0.05f, 1.0f, 0.05f), M.Chrome, true, false);
                Box(root.transform, "RailPostPool_" + s, new Vector3(x, 0.065f, 1.0f), new Vector3(0.05f, 1.77f, 0.05f), M.Chrome, true, false);
                Box(root.transform, "RailBar_" + s, new Vector3(x, 0.95f, 0.375f), new Vector3(0.05f, 0.05f, 1.25f), M.Chrome, true, false);
            }

            // easy-to-aim interaction zone covering the steps and rails
            var zone = Empty(root.transform, "InteractZone", new Vector3(0f, 0.4f, 0.4f), Vector3.zero);
            var zc = zone.AddComponent<BoxCollider>();
            zc.isTrigger = true;
            zc.size = new Vector3(3.2f, 1.4f, 2.2f);

            // entry gate: invisible, on the Ignore Raycast layer so it never blocks the interaction ray
            var gate = Empty(root.transform, "EntryGate", new Vector3(0f, 0.6f, 0f), Vector3.zero);
            gate.layer = IgnoreRaycastLayer;
            var gc = gate.AddComponent<BoxCollider>();
            gc.size = new Vector3(2.8f, 1.2f, 0.14f);

            var exit = Empty(root.transform, "ExitPoint", new Vector3(0f, 0.05f, -1.0f), Vector3.zero);
            Empty(root.transform, "StepsAnchor", new Vector3(0f, 0f, -0.5f), Vector3.zero);

            var it = root.AddComponent<Interactable>();
            it.type = InteractionType.PoolSteps;
            it.exitPoint = exit.transform;
            return root;
        }

        // ------------------------------------------------------------------ signs

        static GameObject CreateDepthSign()
        {
            var root = new GameObject("DepthSign");
            Box(root.transform, "Foot", new Vector3(0f, 0.03f, 0f), new Vector3(0.6f, 0.06f, 0.4f), M.Metal, true, false);
            Box(root.transform, "Post", new Vector3(0f, 0.6f, 0f), new Vector3(0.06f, 1.2f, 0.06f), M.Metal, false, false);
            Box(root.transform, "Board", new Vector3(0f, 1.4f, 0f), new Vector3(1.2f, 0.75f, 0.05f), M.SignBlue, true, false);
            // characterSize reduced to about two-thirds of the previous values (0.013 and 0.0075) so the lines sit
            // comfortably inside the 1.2 m x 0.75 m board. Adjust here if the sign still reads too large in the editor.
            Text3D(root.transform, "POOL DEPTH", new Vector3(0f, 1.55f, -0.035f), Vector3.zero, 0.0085f, Color.white);
            Text3D(root.transform, "Press E for details", new Vector3(0f, 1.27f, -0.035f), Vector3.zero, 0.005f, new Color(0.8f, 0.95f, 0.97f));

            var it = root.AddComponent<Interactable>();
            it.type = InteractionType.DepthInfo;
            return root;
        }

        // ------------------------------------------------------------------ floating rope (shallow / deep break)

        static GameObject CreateSafetyRope()
        {
            var root = new GameObject("SafetyRope");
            root.AddComponent<FollowWaterSurface>();
            Box(root.transform, "Rope", Vector3.zero, new Vector3(12f, 0.02f, 0.02f), M.RopeWhite, false, false, false);
            for (int i = 0; i < 24; i++)
            {
                float x = -5.75f + i * 0.5f;
                Prim(PrimitiveType.Sphere, root.transform, "Float" + i, new Vector3(x, 0f, 0f), new Vector3(0.2f, 0.2f, 0.2f),
                     i % 2 == 0 ? M.FloatRed : M.RopeWhite, false, false);
            }
            return root;
        }

        // ------------------------------------------------------------------ pool light (underwater niche light)

        /// <summary>Faces local +Z. Placed on the pool walls, pointing into the pool.</summary>
        static GameObject CreatePoolLight()
        {
            var root = new GameObject("PoolLight");
            var lens = Prim(PrimitiveType.Cylinder, root.transform, "Lens", Vector3.zero, new Vector3(0.36f, 0.02f, 0.36f), M.PoolLightGlow, false, false);
            lens.transform.localEulerAngles = new Vector3(90f, 0f, 0f);
            lens.GetComponent<MeshRenderer>().shadowCastingMode = ShadowCastingMode.Off;
            MakeLight(root.transform, "Light", LightType.Point, new Vector3(0f, 0f, 0.35f), Vector3.zero, new Color(1f, 0.94f, 0.84f), 0.5f, 4f);
            return root;
        }

        // ------------------------------------------------------------------ furniture

        static GameObject CreateBench()
        {
            var root = new GameObject("Bench");
            Box(root.transform, "Seat", new Vector3(0f, 0.45f, 0f), new Vector3(0.5f, 0.06f, 1.8f), M.Wood, true, false);
            Box(root.transform, "LegA", new Vector3(0f, 0.21f, -0.7f), new Vector3(0.4f, 0.42f, 0.05f), M.Metal, false, false);
            Box(root.transform, "LegB", new Vector3(0f, 0.21f, 0.7f), new Vector3(0.4f, 0.42f, 0.05f), M.Metal, false, false);
            return root;
        }

        static GameObject CreatePalm()
        {
            var root = new GameObject("PalmPlant");
            Prim(PrimitiveType.Cylinder, root.transform, "Pot", new Vector3(0f, 0.3f, 0f), new Vector3(0.7f, 0.3f, 0.7f), M.PotTerracotta, true, false);
            Prim(PrimitiveType.Cylinder, root.transform, "Trunk", new Vector3(0f, 1.1f, 0f), new Vector3(0.09f, 0.5f, 0.09f), M.WoodDark, false, false);
            for (int k = 0; k < 8; k++)
            {
                var piv = Empty(root.transform, "Frond" + k, new Vector3(0f, 1.6f, 0f), new Vector3(0f, k * 45f, 0f));
                var leaf = Box(piv.transform, "Leaf", new Vector3(0f, -0.12f, 0.6f), new Vector3(0.22f, 0.015f, 1.2f), M.PlantGreen, false, false, false);
                leaf.transform.localEulerAngles = new Vector3(22f, 0f, 0f);
            }
            return root;
        }

        /// <summary>Faces local +Z (toward the pool).</summary>
        static GameObject CreateLifeguardChair()
        {
            var root = new GameObject("LifeguardChair");
            foreach (float x in new[] { -0.4f, 0.4f })
                foreach (float z in new[] { -0.4f, 0.4f })
                    Box(root.transform, "Leg", new Vector3(x, 0.8f, z), new Vector3(0.07f, 1.6f, 0.07f), M.White, true, false);
            Box(root.transform, "Platform", new Vector3(0f, 1.63f, 0f), new Vector3(1.0f, 0.06f, 1.0f), M.White, true, false);
            Box(root.transform, "Seat", new Vector3(0f, 2.0f, 0.05f), new Vector3(0.5f, 0.08f, 0.45f), M.White, false, false);
            Box(root.transform, "Back", new Vector3(0f, 2.4f, -0.2f), new Vector3(0.5f, 0.7f, 0.06f), M.White, false, false);
            foreach (float x in new[] { -0.5f, 0.5f })
                foreach (float z in new[] { -0.5f, 0.5f })
                    Box(root.transform, "CanopyPost", new Vector3(x, 2.6f, z), new Vector3(0.04f, 1.9f, 0.04f), M.Metal, false, false);
            Box(root.transform, "Canopy", new Vector3(0f, 3.58f, 0f), new Vector3(1.5f, 0.06f, 1.5f), M.RedPlastic, false, false);
            for (int i = 0; i < 3; i++)
                Box(root.transform, "LadderStep" + i, new Vector3(0f, 0.5f + i * 0.5f, -0.85f + i * 0.17f), new Vector3(0.8f, 0.05f, 0.28f), M.Metal, true, false);
            return root;
        }
    }
}