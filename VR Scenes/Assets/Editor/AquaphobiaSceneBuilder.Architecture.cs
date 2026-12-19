// Place in: Assets/Editor/AquaphobiaSceneBuilder.cs
// IMPORTANT: only ONE file in your project may define the class AquaphobiaSceneBuilder.
// Replace your existing builder file with this one (or delete the old one).
//
// Run:  Tools > Build Aquaphobia Scene   (use a NEW EMPTY scene for best results)
//
// Requires: URP project, TextMeshPro Essentials imported.
// Generated materials / textures / meshes are saved in Assets/Aquaphobia/Generated

using System.Collections.Generic;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;
using UnityEngine.UI;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;
using TMPro;

namespace Aquaphobia.EditorTools
{
    public static partial class AquaphobiaSceneBuilder
    {
        // ------------------------------------------------------------------
        // SETTINGS YOU MAY WANT TO TWEAK
        // ------------------------------------------------------------------
        const string GenDir = "Assets/Aquaphobia/Generated";
        const float SunLux = 1.5f;            // URP directional intensity (unitless): bright daylight through the west windows
        const bool AddWaterControllerToPlayer = false;

        // ------------------------------------------------------------------
        // LAYOUT CONSTANTS (metres, deck level = 0)
        // ------------------------------------------------------------------
        const float WallT = 0.2f;
        const float RecH = 4.5f, CorH = 3.0f, HallH = 9.0f;
        const float DoorW = 2.4f, DoorH = 2.6f;

        const float RecX0 = -9f, RecX1 = 9f, RecZ0 = -42f, RecZ1 = -28f;
        const float CorHalfW = 2.5f, CorZ0 = -28f, CorZ1 = -8f;
        const float HallX0 = -16f, HallX1 = 16f, HallZ0 = -8f, HallZ1 = 36f;

        static readonly Vector2 PoolMin = new Vector2(-12f, 0f);
        static readonly Vector2 PoolMax = new Vector2(12f, 30f);
        const float PoolDepth = 1.2f;
        const float WaterY = -0.08f;
        const float FloorTop = WaterY - PoolDepth;   // top surface of the pool floor

        // ------------------------------------------------------------------
        // MATERIALS
        // ------------------------------------------------------------------
        static Material M_Grass, M_Asphalt, M_WoodDark, M_PlantGreen, M_WallPlaster,
            M_WallTile, M_WallTileAccent, M_DeckTile, M_PoolTile, M_PoolPlain, M_Navy,
            M_Ceiling, M_Beam, M_Glass, M_DoorGlass, M_FrameDark, M_Metal, M_Wood,
            M_StoneTop, M_LockerBlue, M_LockerGrey, M_LightPanel, M_Water, M_Rope,
            M_BuntNavy, M_BuntLight, M_BuntWhite, M_LifeRing, M_Lounger, M_Pot;

        static Sprite S_Round, S_Circle;
        static readonly Dictionary<string, Material> tiled = new Dictionary<string, Material>();

        // ------------------------------------------------------------------
        // MAIN MENU COMMAND
        // ------------------------------------------------------------------
        [MenuItem("Tools/Build Aquaphobia Scene")]
        public static void BuildScene()
        {
            EnsureFolders();
            tiled.Clear();

            var existing = GameObject.Find("AquaphobiaRoot");
            if (existing != null) Object.DestroyImmediate(existing);

            var root = new GameObject("AquaphobiaRoot");
            Undo.RegisterCreatedObjectUndo(root, "Build Aquaphobia Scene");

            CreateMaterials();

            BuildExterior(root.transform);
            BuildReception(root.transform);
            BuildCorridor(root.transform);
            BuildPoolHall(root.transform);
            BuildPoolAndWater(root.transform);
            BuildProps(root.transform);
            BuildBunting(root.transform);
            BuildLighting(root.transform);
            BuildUI(root.transform);
            BuildPlayer(root.transform);

            // Build in a clean/duplicated scene. Existing scene cameras, lights and volumes are switched off.
            DisableLeftovers(root);
            AssetDatabase.SaveAssets();
            EditorSceneManager.MarkSceneDirty(SceneManager.GetActiveScene());
            Debug.Log("Aquaphobia URP Scene Generation Complete! Check the AquaWater shader and player scripts before Play mode.");
        }

        // ------------------------------------------------------------------
        // 1. EXTERIOR
        // ------------------------------------------------------------------
        static void BuildExterior(Transform root)
        {
            var g = Group("Exterior", root);
            const float grassTop = -0.12f;
            const float footX0 = -16.3f, footX1 = 16.3f, footZ0 = -40.3f, footZ1 = 38.3f, extent = 150f;
            float grassY = grassTop - 0.05f;

            Box(g, "GrassNorth", new Vector3(0f, grassY, (-extent + footZ0) * 0.5f), new Vector3(2f * extent, 0.1f, footZ0 + extent), M_Grass);
            Box(g, "GrassSouth", new Vector3(0f, grassY, (footZ1 + extent) * 0.5f), new Vector3(2f * extent, 0.1f, extent - footZ1), M_Grass);
            Box(g, "GrassWest", new Vector3((-extent + footX0) * 0.5f, grassY, (footZ0 + footZ1) * 0.5f), new Vector3(footX0 + extent, 0.1f, footZ1 - footZ0), M_Grass);
            Box(g, "GrassEast", new Vector3((footX1 + extent) * 0.5f, grassY, (footZ0 + footZ1) * 0.5f), new Vector3(extent - footX1, 0.1f, footZ1 - footZ0), M_Grass);
            Box(g, "CarPark", new Vector3(0f, -0.13f, -52f), new Vector3(30f, 0.1f, 22f), M_Asphalt);

            // Trees seen through the west windows (two crowns per tree for a fuller canopy)
            for (int i = 0; i < 7; i++)
            {
                float z = -4f + i * 6.5f;
                float x = -21f - (i % 2) * 2f;
                Prim(PrimitiveType.Cylinder, g, "TreeTrunk" + i, new Vector3(x, 2.1f, z), new Vector3(0.42f, 2.1f, 0.42f), M_WoodDark);
                Prim(PrimitiveType.Sphere, g, "TreeCrown" + i, new Vector3(x, 5.1f, z), new Vector3(3.2f, 3.8f, 3.0f), M_PlantGreen);
                Prim(PrimitiveType.Sphere, g, "TreeCrownB" + i, new Vector3(x + 0.6f, 6.2f, z - 0.5f), new Vector3(2.4f, 2.6f, 2.2f), M_PlantGreen);
            }
        }

        // ------------------------------------------------------------------
        // 2. RECEPTION & CORRIDOR
        // ------------------------------------------------------------------
        static void BuildReception(Transform root)
        {
            var g = Group("Reception", root);
            float w = RecX1 - RecX0, len = RecZ1 - RecZ0;
            float cx = (RecX0 + RecX1) * 0.5f, cz = (RecZ0 + RecZ1) * 0.5f;

            Box(g, "Floor", new Vector3(cx, -0.05f, cz), new Vector3(w, 0.1f, len), M_Wood);
            Box(g, "Ceiling", new Vector3(cx, RecH, cz), new Vector3(w, WallT, len), M_Ceiling);
            Box(g, "WallW", new Vector3(RecX0, RecH * 0.5f, cz), new Vector3(WallT, RecH, len), M_WallPlaster);
            Box(g, "WallE", new Vector3(RecX1, RecH * 0.5f, cz), new Vector3(WallT, RecH, len), M_WallPlaster);
            Box(g, "WallFront", new Vector3(cx, RecH * 0.5f, RecZ0), new Vector3(w, RecH, WallT), M_Glass);
            // back wall with a doorway into the changing corridor (glass sliding door)
            WallZOpen(g, "WallBack", RecZ1, RecX0, RecX1, RecH, -1.25f, 1.25f, DoorH + 0.1f, M_WallPlaster);
            Spawn(PfDoorGlass, g, new Vector3(0f, 0f, RecZ1), 0f);

            Box(g, "DeskBody", new Vector3(0f, 0.5f, -34f), new Vector3(4f, 1f, 0.9f), M_Wood);
            Box(g, "DeskTop", new Vector3(0f, 1.02f, -34f), new Vector3(4.1f, 0.04f, 1f), M_StoneTop);
        }

        static void BuildCorridor(Transform root)
        {
            var g = Group("ChangingCorridor", root);
            float len = CorZ1 - CorZ0, cz = (CorZ0 + CorZ1) * 0.5f;

            var floor = Box(g, "Floor", new Vector3(0f, -0.05f, cz), new Vector3(CorHalfW * 2f, 0.1f, len), M_DeckTile);
            Tile(floor, M_DeckTile, 'y');
            Box(g, "Ceiling", new Vector3(0f, CorH, cz), new Vector3(CorHalfW * 2f, WallT, len), M_Ceiling);
            Box(g, "WallL", new Vector3(-CorHalfW, CorH * 0.5f, cz), new Vector3(WallT, CorH, len), M_WallPlaster);
            Box(g, "WallR", new Vector3(CorHalfW, CorH * 0.5f, cz), new Vector3(WallT, CorH, len), M_WallPlaster);
        }

        // ------------------------------------------------------------------
        // 3. POOL HALL SHELL
        // ------------------------------------------------------------------
        static void BuildPoolHall(Transform root)
        {
            var g = Group("PoolHall", root);
            float w = HallX1 - HallX0, len = HallZ1 - HallZ0, cz = (HallZ0 + HallZ1) * 0.5f;
            float px0 = PoolMin.x, px1 = PoolMax.x, pz0 = PoolMin.y, pz1 = PoolMax.y;

            // --- Deck (tiled) ---
            void Deck(string n, Vector3 p, Vector3 s)
            {
                var o = Box(g, n, p, s, M_DeckTile);
                Tile(o, M_DeckTile, 'y');
            }
            Deck("DeckFront", new Vector3(0f, -0.05f, (HallZ0 + pz0) * 0.5f), new Vector3(w, 0.1f, pz0 - HallZ0));
            Deck("DeckBack", new Vector3(0f, -0.05f, (pz1 + HallZ1) * 0.5f), new Vector3(w, 0.1f, HallZ1 - pz1));
            Deck("DeckLeft", new Vector3((HallX0 + px0) * 0.5f, -0.05f, (pz0 + pz1) * 0.5f), new Vector3(px0 - HallX0, 0.1f, pz1 - pz0));
            Deck("DeckRight", new Vector3((px1 + HallX1) * 0.5f, -0.05f, (pz0 + pz1) * 0.5f), new Vector3(HallX1 - px1, 0.1f, pz1 - pz0));

            // Navy pool edge trim (coping) on the deck
            Box(g, "TrimN", new Vector3(0f, 0.012f, pz0 - 0.15f), new Vector3(w * 0 + (px1 - px0) + 0.6f, 0.024f, 0.3f), M_Navy);
            Box(g, "TrimS", new Vector3(0f, 0.012f, pz1 + 0.15f), new Vector3((px1 - px0) + 0.6f, 0.024f, 0.3f), M_Navy);
            Box(g, "TrimW", new Vector3(px0 - 0.15f, 0.012f, (pz0 + pz1) * 0.5f), new Vector3(0.3f, 0.024f, pz1 - pz0), M_Navy);
            Box(g, "TrimE", new Vector3(px1 + 0.15f, 0.012f, (pz0 + pz1) * 0.5f), new Vector3(0.3f, 0.024f, pz1 - pz0), M_Navy);

            // --- West window wall ---
            const float windowSill = 0.9f, windowHead = 7.1f;
            Box(g, "WindowSill", new Vector3(HallX0, windowSill * 0.5f, cz), new Vector3(WallT, windowSill, len), M_WallPlaster);
            Box(g, "WindowHead", new Vector3(HallX0, (windowHead + HallH) * 0.5f, cz), new Vector3(WallT, HallH - windowHead, len), M_WallPlaster);
            var glass = Box(g, "WindowGlass", new Vector3(HallX0, (windowHead + windowSill) * 0.5f, cz), new Vector3(0.1f, windowHead - windowSill, len), M_Glass);
            glass.GetComponent<Renderer>().shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off;
            Object.DestroyImmediate(glass.GetComponent<Collider>());

            for (int i = 1; i < 10; i++)
            {
                float z = HallZ0 + i * len / 10f;
                Box(g, "Mullion" + i, new Vector3(HallX0, (windowHead + windowSill) * 0.5f, z), new Vector3(0.2f, windowHead - windowSill, 0.18f), M_FrameDark);
            }
            Box(g, "TransomLow", new Vector3(HallX0, 3.0f, cz), new Vector3(0.2f, 0.14f, len), M_FrameDark);
            Box(g, "TransomHigh", new Vector3(HallX0, 5.0f, cz), new Vector3(0.2f, 0.14f, len), M_FrameDark);

            // --- Other walls (plaster) ---
            Box(g, "WallE", new Vector3(HallX1, HallH * 0.5f, cz), new Vector3(WallT, HallH, len), M_WallPlaster);
            Box(g, "WallFar", new Vector3(0f, HallH * 0.5f, HallZ1), new Vector3(w, HallH, WallT), M_WallPlaster);
            // entrance wall with a doorway from the corridor (opaque door: the pool is hidden until it is opened)
            WallZOpen(g, "WallEntrance", HallZ0, HallX0, HallX1, HallH, -1.25f, 1.25f, DoorH + 0.1f, M_WallPlaster);
            Spawn(PfDoorOpaque, g, new Vector3(0f, 0f, HallZ0), 0f);

            // --- Navy tile wainscot (the dark band at the bottom of the walls) ---
            float inset = WallT * 0.5f + 0.02f;
            var wsW = Box(g, "WainscotW", new Vector3(HallX0 + inset, 0.45f, cz), new Vector3(0.04f, 0.9f, len), M_WallTileAccent);
            Tile(wsW, M_WallTileAccent, 'x');
            var wsE = Box(g, "WainscotE", new Vector3(HallX1 - inset, 0.6f, cz), new Vector3(0.04f, 1.2f, len), M_WallTileAccent);
            Tile(wsE, M_WallTileAccent, 'x');
            var wsF = Box(g, "WainscotFar", new Vector3(0f, 0.6f, HallZ1 - inset), new Vector3(w, 1.2f, 0.04f), M_WallTileAccent);
            Tile(wsF, M_WallTileAccent, 'z');
            float wsSide = HallX1 - 1.25f;   // wainscot each side of the 2.5 m doorway
            var wsNL = Box(g, "WainscotEntranceL", new Vector3((HallX0 - 1.25f) * 0.5f, 0.6f, HallZ0 + inset), new Vector3(wsSide, 1.2f, 0.04f), M_WallTileAccent);
            Tile(wsNL, M_WallTileAccent, 'z');
            var wsNR = Box(g, "WainscotEntranceR", new Vector3((HallX1 + 1.25f) * 0.5f, 0.6f, HallZ0 + inset), new Vector3(wsSide, 1.2f, 0.04f), M_WallTileAccent);
            Tile(wsNR, M_WallTileAccent, 'z');

            // --- Ceiling, steel beams, light panels, ducts ---
            Box(g, "Ceiling", new Vector3(0f, HallH, cz), new Vector3(w, WallT, len), M_Ceiling);
            float[] panelX = { -9f, -4.5f, 0f, 4.5f, 9f };
            for (int i = 0; i < 9; i++)
            {
                float z = HallZ0 + 3f + i * 4.8f;
                Box(g, "Beam" + i, new Vector3(0f, HallH - 0.45f, z), new Vector3(w - 0.4f, 0.5f, 0.35f), M_Beam);
                for (int k = 0; k < panelX.Length; k++)
                    Box(g, "LightPanel" + i + "_" + k, new Vector3(panelX[k], HallH - 0.725f, z), new Vector3(0.7f, 0.05f, 0.7f), M_LightPanel);
            }

            // --- Real ceiling light sources (the emissive panels above do not light the room on their own).
            // Every other row, three per row: 15 lights. Intensity is inverse-square, so they sit just below the panels
            // and use a moderate value; raise it if the walls are still dark, lower it if the ceiling blows out.
            for (int i = 0; i < 9; i += 2)
            {
                float z = HallZ0 + 3f + i * 4.8f;
                for (int k = 0; k < panelX.Length; k += 2)
                {
                    var lg = new GameObject("CeilingLight" + i + "_" + k);
                    lg.transform.SetParent(g, false);
                    lg.transform.localPosition = new Vector3(panelX[k], HallH - 1.4f, z);
                    var cl = lg.AddComponent<Light>();
                    cl.type = LightType.Point;
                    cl.color = new Color(1f, 0.97f, 0.92f);
                    cl.intensity = 12f;
                    cl.range = 16f;
                    cl.shadows = LightShadows.None;
                }
            }

            Rod(g, "DuctBig", new Vector3(9.5f, 8.0f, HallZ0 + 1f), new Vector3(9.5f, 8.0f, HallZ1 - 1f), 0.5f, M_Metal);
            Rod(g, "DuctSmall", new Vector3(-8.5f, 8.2f, HallZ0 + 1f), new Vector3(-8.5f, 8.2f, HallZ1 - 1f), 0.3f, M_Metal);

            // --- Wall sconces ---
            for (int i = 0; i < 4; i++)
            {
                float z = 6f + i * 8f;
                Box(g, "SconceE" + i, new Vector3(HallX1 - 0.2f, 4.5f, z), new Vector3(0.15f, 0.4f, 0.25f), M_LightPanel);
            }
            for (int i = 0; i < 5; i++)
            {
                float x = -12f + i * 6f;
                Box(g, "SconceFar" + i, new Vector3(x, 4.5f, HallZ1 - 0.2f), new Vector3(0.25f, 0.4f, 0.15f), M_LightPanel);
            }

            // --- Doors on the far wall + life rings ---
            float doorZ = HallZ1 - WallT * 0.5f - 0.05f;
            float[] doorX = { -6f, 4f, 10f };
            for (int i = 0; i < doorX.Length; i++)
            {
                Box(g, "DoorFrame" + i, new Vector3(doorX[i], DoorH * 0.5f, doorZ), new Vector3(DoorW, DoorH, 0.1f), M_FrameDark);
                var leaf = Box(g, "DoorGlass" + i, new Vector3(doorX[i], DoorH * 0.5f, doorZ - 0.06f), new Vector3(DoorW - 0.4f, DoorH - 0.3f, 0.02f), M_DoorGlass);
                Object.DestroyImmediate(leaf.GetComponent<Collider>());
            }
            var torus = Save(MakeTorus(0.28f, 0.07f), "Mesh_Torus", "asset");
            float[] ringX = { -8.2f, 2.0f };
            for (int i = 0; i < ringX.Length; i++)
            {
                var ring = new GameObject("LifeRing" + i);
                ring.transform.SetParent(g);
                ring.transform.position = new Vector3(ringX[i], 1.6f, HallZ1 - WallT * 0.5f - 0.08f);
                ring.AddComponent<MeshFilter>().sharedMesh = torus;
                ring.AddComponent<MeshRenderer>().sharedMaterial = M_LifeRing;
            }

            // --- "AQUATIC CENTER" logo on the east wall ---
            var logo = new GameObject("Logo_AquaticCenter");
            logo.transform.SetParent(g);
            logo.transform.position = new Vector3(HallX1 - WallT * 0.5f - 0.04f, 4.2f, 27f);
            logo.transform.rotation = Quaternion.Euler(0f, 90f, 0f);
            var tmp = logo.AddComponent<TextMeshPro>();
            tmp.text = "AQUATIC CENTER";
            tmp.fontSize = 6f;
            tmp.fontStyle = FontStyles.Bold;
            tmp.alignment = TextAlignmentOptions.Center;
            tmp.color = new Color(0.12f, 0.32f, 0.58f);
            tmp.rectTransform.sizeDelta = new Vector2(8f, 1.5f);
            var wave = new GameObject("Logo_Wave");
            wave.transform.SetParent(g);
            wave.transform.position = new Vector3(HallX1 - WallT * 0.5f - 0.04f, 5.3f, 27f);
            wave.transform.rotation = Quaternion.Euler(0f, 90f, 0f);
            var tmpW = wave.AddComponent<TextMeshPro>();
            tmpW.text = "~~~";
            tmpW.fontSize = 10f;
            tmpW.fontStyle = FontStyles.Bold;
            tmpW.alignment = TextAlignmentOptions.Center;
            tmpW.color = new Color(0.12f, 0.45f, 0.75f);
            tmpW.rectTransform.sizeDelta = new Vector2(4f, 1.5f);
        }

        // ------------------------------------------------------------------
        // 4. POOL BASIN, STEPS, LANES, WATER
        // ------------------------------------------------------------------
        static void BuildPoolAndWater(Transform root)
        {
            var g = Group("PoolBasin", root);
            float w = PoolMax.x - PoolMin.x, len = PoolMax.y - PoolMin.y;
            float cx = (PoolMin.x + PoolMax.x) * 0.5f, cz = (PoolMin.y + PoolMax.y) * 0.5f;

            float wallBottom = FloorTop - 0.1f;
            float wallH = -wallBottom;
            float wallY = wallBottom + wallH * 0.5f;

            // Floor + walls (walls sit just outside the opening so the inside is exactly 20 x 25)
            var floor = Box(g, "PoolFloor", new Vector3(cx, FloorTop - 0.05f, cz), new Vector3(w + 0.2f, 0.1f, len + 0.2f), M_PoolTile);
            Tile(floor, M_PoolTile, 'y');
            var wN = Box(g, "PoolWallN", new Vector3(cx, wallY, PoolMin.y - 0.05f), new Vector3(w + 0.2f, wallH, 0.1f), M_PoolTile);
            Tile(wN, M_PoolTile, 'z');
            var wS = Box(g, "PoolWallS", new Vector3(cx, wallY, PoolMax.y + 0.05f), new Vector3(w + 0.2f, wallH, 0.1f), M_PoolTile);
            Tile(wS, M_PoolTile, 'z');
            var wW = Box(g, "PoolWallW", new Vector3(PoolMin.x - 0.05f, wallY, cz), new Vector3(0.1f, wallH, len), M_PoolTile);
            Tile(wW, M_PoolTile, 'x');
            var wE = Box(g, "PoolWallE", new Vector3(PoolMax.x + 0.05f, wallY, cz), new Vector3(0.1f, wallH, len), M_PoolTile);
            Tile(wE, M_PoolTile, 'x');

            // Lane lines on the pool floor
            for (int i = 1; i < 4; i++)
                Box(g, "LaneLine" + i, new Vector3(PoolMin.x + i * (w / 4f), FloorTop + 0.006f, cz), new Vector3(0.25f, 0.012f, len - 2f), M_Navy);

            // Caustic light on the pool floor: an additive overlay just above the floor, drawn under the water surface
            var causticTex = MakeCausticTexture("Tex_Caustics");
            var causticMat = MakeAdditiveMat("PoolCaustics", causticTex, new Color(0.35f, 0.40f, 0.40f, 1f), new Vector2(w / 4f, len / 4f));
            var caustic = GameObject.CreatePrimitive(PrimitiveType.Plane);
            caustic.name = "PoolCaustics";
            caustic.transform.SetParent(g);
            caustic.transform.position = new Vector3(cx, FloorTop + 0.02f, cz);
            caustic.transform.localScale = new Vector3(w / 10f, 1f, len / 10f);
            Object.DestroyImmediate(caustic.GetComponent<Collider>());
            var causticRenderer = caustic.GetComponent<Renderer>();
            causticRenderer.sharedMaterial = causticMat;
            causticRenderer.shadowCastingMode = ShadowCastingMode.Off;
            causticRenderer.receiveShadows = false;

            // Steps along the west wall (3 steps, highest nearest the wall)
            const float tread = 0.5f, stepLen = 6f, stepCz = 3.5f, stepH = 0.3f;
            for (int i = 0; i < 3; i++)
            {
                float top = WaterY - (i + 1) * stepH;      // -0.38, -0.68, -0.98
                float h = top - FloorTop;
                float width = (i + 1) * tread;

                Box(g, "StepCore" + i, new Vector3(PoolMin.x + width * 0.5f, FloorTop + h * 0.5f, stepCz), new Vector3(width, h, stepLen), M_PoolPlain);

                var t = Box(g, "StepTread" + i, new Vector3(PoolMin.x + i * tread + tread * 0.5f, top + 0.005f, stepCz), new Vector3(tread, 0.01f, stepLen - 0.02f), M_PoolTile);
                Tile(t, M_PoolTile, 'y');
                Object.DestroyImmediate(t.GetComponent<Collider>());

                var r = Box(g, "StepRiser" + i, new Vector3(PoolMin.x + width + 0.005f, top - stepH * 0.5f, stepCz), new Vector3(0.01f, stepH, stepLen - 0.02f), M_PoolTile);
                Tile(r, M_PoolTile, 'x');
                Object.DestroyImmediate(r.GetComponent<Collider>());
            }

            // Handrails at both ends of the steps
            float x0 = PoolMin.x + 0.2f, x2 = PoolMin.x + 3 * tread - 0.2f;
            float[] railZ = { stepCz - stepLen * 0.5f + 0.1f, stepCz + stepLen * 0.5f - 0.1f };
            for (int i = 0; i < railZ.Length; i++)
            {
                float z = railZ[i];
                Rod(g, "RailPostA" + i, new Vector3(x0, WaterY - stepH, z), new Vector3(x0, 1.0f, z), 0.025f, M_Metal);
                Rod(g, "RailSlope" + i, new Vector3(x0, 1.0f, z), new Vector3(x2, 0.1f, z), 0.025f, M_Metal);
                Rod(g, "RailPostB" + i, new Vector3(x2, 0.1f, z), new Vector3(x2, WaterY - 3 * stepH, z), 0.025f, M_Metal);
            }

            // ------------------------------------------------------------------
            // URP water surface. The custom Aquaphobia/AquaWater shader supplies the visible
            // water appearance; this trigger volume is used for water/depth detection.
            // Keep the surface at the waterline so the camera starts just above it.
            // ------------------------------------------------------------------
            var waterObj = GameObject.CreatePrimitive(PrimitiveType.Plane);
            waterObj.name = "WaterSurface";
            waterObj.transform.SetParent(g);
            waterObj.transform.position = new Vector3(cx, WaterY, cz);
            waterObj.transform.localScale = new Vector3(w / 10f, 1f, len / 10f);
            var wr = waterObj.GetComponent<Renderer>();
            wr.sharedMaterial = M_Water;
            wr.shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off;
            Object.DestroyImmediate(waterObj.GetComponent<Collider>());
            var trigger = waterObj.AddComponent<BoxCollider>();
            trigger.isTrigger = true;
            trigger.size = new Vector3(10f, PoolDepth, 10f);                 // local units (plane = 10 x 10)
            trigger.center = new Vector3(0f, -PoolDepth * 0.5f, 0f);
            waterObj.AddComponent<WaterController>();
        }

        // ------------------------------------------------------------------
        // 5. PROPS (plants, loungers)
        // ------------------------------------------------------------------
        static void BuildProps(Transform root)
        {
            var g = Group("Props", root);

            float[] plantZ = { 4f, 12f, 20f, 28f, 34f };
            for (int i = 0; i < plantZ.Length; i++)
                Plant(g, new Vector3(-15.0f, 0f, plantZ[i]));
            Plant(g, new Vector3(15.0f, 0f, 3f));
            Plant(g, new Vector3(15.0f, 0f, 33f));

            float[] loungerZ = { 8f, 10f, 12.5f, 16f, 18f, 20.5f, 24f, 26f };
            for (int i = 0; i < loungerZ.Length; i++)
                Lounger(g, new Vector3(-12.8f, 0f, loungerZ[i]));
        }

        static void Plant(Transform g, Vector3 p)
        {
            Prim(PrimitiveType.Cylinder, g, "Pot", p + new Vector3(0f, 0.3f, 0f), new Vector3(0.55f, 0.3f, 0.55f), M_Pot);
            Prim(PrimitiveType.Sphere, g, "Leaves", p + new Vector3(0f, 1.1f, 0f), new Vector3(1.0f, 1.2f, 1.0f), M_PlantGreen);
            Prim(PrimitiveType.Sphere, g, "Leaves2", p + new Vector3(0.15f, 1.6f, 0.1f), new Vector3(0.7f, 0.8f, 0.7f), M_PlantGreen);
        }

        static void Lounger(Transform g, Vector3 p)
        {
            Box(g, "LoungerSeat", p + new Vector3(0f, 0.32f, 0.4f), new Vector3(0.7f, 0.08f, 1.1f), M_Lounger);
            var back = Prim(PrimitiveType.Cube, g, "LoungerBack", p + new Vector3(0f, 0.55f, -0.45f), new Vector3(0.7f, 0.08f, 0.9f), M_Lounger);
            back.transform.localEulerAngles = new Vector3(-35f, 0f, 0f);
            Box(g, "LoungerLegL", p + new Vector3(-0.3f, 0.14f, 0.1f), new Vector3(0.05f, 0.28f, 1.7f), M_Metal);
            Box(g, "LoungerLegR", p + new Vector3(0.3f, 0.14f, 0.1f), new Vector3(0.05f, 0.28f, 1.7f), M_Metal);
        }

        // ------------------------------------------------------------------
        // 6. BUNTING (flag strand across the hall)
        // ------------------------------------------------------------------
        static void BuildBunting(Transform root)
        {
            var g = Group("Bunting", root);
            var flagMesh = Save(MakeFlagMesh(), "Mesh_Flag", "asset");

            float z = 22f, y = 6.2f;
            float x0 = HallX0 + 0.5f, x1 = HallX1 - 0.5f;
            Rod(g, "Rope", new Vector3(x0, y, z), new Vector3(x1, y, z), 0.015f, M_Rope);

            Material[] pattern = { M_BuntNavy, M_BuntWhite, M_BuntLight, M_BuntWhite };
            int n = Mathf.FloorToInt((x1 - x0) / 0.7f);
            for (int i = 0; i < n; i++)
            {
                var f = new GameObject("Flag" + i);
                f.transform.SetParent(g);
                f.transform.position = new Vector3(x0 + 0.35f + i * 0.7f, y - 0.01f, z);
                f.AddComponent<MeshFilter>().sharedMesh = flagMesh;
                f.AddComponent<MeshRenderer>().sharedMaterial = pattern[i % pattern.Length];
            }
        }

        // ------------------------------------------------------------------
        // 7. LIGHTING, SKY, FOG, EXPOSURE
        // ------------------------------------------------------------------
        static void BuildLighting(Transform root)
        {
            var g = Group("Lighting", root);

            // Sun: travels west -> east so it shines through the west windows
            var sunObj = new GameObject("Sun");
            sunObj.transform.SetParent(g);
            sunObj.transform.rotation = Quaternion.Euler(35f, 70f, 0f);
            var sun = sunObj.AddComponent<Light>();
            sun.type = LightType.Directional;
            sun.color = new Color(1f, 0.95f, 0.88f);
            sun.shadows = LightShadows.Soft;
            sun.intensity = SunLux;   // was hardcoded to 0.3f, so SunLux had no effect

            // Ambient fill from the white walls and ceiling. Without this the room only gets what the sun reaches.
            RenderSettings.ambientMode = AmbientMode.Flat;
            RenderSettings.ambientLight = new Color(0.50f, 0.55f, 0.60f);

            // Global volume
            var volObj = new GameObject("Global Volume");
            volObj.transform.SetParent(g);
            var vol = volObj.AddComponent<Volume>();
            vol.isGlobal = true;

            var profile = ScriptableObject.CreateInstance<VolumeProfile>();

            // Neutral keeps the bright, high-key look; ACES darkens and desaturates mid-tones
            var tone = profile.Add<Tonemapping>();
            tone.mode.Override(TonemappingMode.Neutral);

            var bloom = profile.Add<Bloom>();
            bloom.intensity.Override(0.05f);
            var color = profile.Add<ColorAdjustments>();
            color.postExposure.Override(0.3f);

            // Light haze only; the photo is clear, so keep fog thin and pale
            RenderSettings.fog = true;
            RenderSettings.fogColor = new Color(0.75f, 0.85f, 0.92f);
            RenderSettings.fogMode = FogMode.Exponential;
            RenderSettings.fogDensity = 0.003f;

            // Persist the profile + its components as an asset so the scene keeps them
            Save(profile, "Aquaphobia_GlobalProfile", "asset");
            foreach (var c in profile.components)
                AssetDatabase.AddObjectToAsset(c, profile);
            vol.sharedProfile = profile;
        }

        // ------------------------------------------------------------------
        // 8. UI (matches the reference image)
        // ------------------------------------------------------------------
        static void BuildUI(Transform root)
        {
            var g = Group("UI", root);

            S_Round = MakeSprite("UI_Round", 64, 20);
            S_Circle = MakeSprite("UI_Circle", 64, 32);

            var canvasGo = new GameObject("Canvas", typeof(RectTransform), typeof(Canvas), typeof(CanvasScaler), typeof(GraphicRaycaster));
            canvasGo.transform.SetParent(g, false);
            var canvas = canvasGo.GetComponent<Canvas>();
            canvas.renderMode = RenderMode.ScreenSpaceOverlay;
            var scaler = canvasGo.GetComponent<CanvasScaler>();
            scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;
            scaler.referenceResolution = new Vector2(1920f, 1080f);
            scaler.screenMatchMode = CanvasScaler.ScreenMatchMode.MatchWidthOrHeight;
            scaler.matchWidthOrHeight = 0.5f;
            Transform c = canvasGo.transform;

            Color panel = new Color(0.07f, 0.11f, 0.18f, 0.78f);

            // Top-left: "Depth: 1.2 m"
            var tl = NewRect(c, "DepthTop", new Vector2(0f, 1f), new Vector2(0f, 1f), new Vector2(30f, -30f), new Vector2(250f, 64f));
            UIImage(tl, S_Round, panel);
            UIText(tl, "Text", "Depth: 1.2 m", 30f, TextAlignmentOptions.Center, FontStyles.Bold);

            // Top-center: prompt
            var prompt = NewRect(c, "Prompt", new Vector2(0.5f, 1f), new Vector2(0.5f, 1f), new Vector2(0f, -30f), new Vector2(520f, 64f));
            UIImage(prompt, S_Round, panel);
            UIText(prompt, "Text", "Press E to exit the pool", 30f, TextAlignmentOptions.Center, FontStyles.Normal);

            // Top-right: pause button
            var pause = NewRect(c, "PauseButton", new Vector2(1f, 1f), new Vector2(1f, 1f), new Vector2(-40f, -30f), new Vector2(72f, 72f));
            var pauseImg = UIImage(pause, S_Circle, panel);
            var pauseBtn = pause.gameObject.AddComponent<Button>();
            pauseBtn.targetGraphic = pauseImg;
            for (int i = 0; i < 2; i++)
            {
                var bar = NewRect(pause, "Bar" + i, new Vector2(0.5f, 0.5f), new Vector2(0.5f, 0.5f), new Vector2(i == 0 ? -9f : 9f, 0f), new Vector2(8f, 28f));
                var bi = bar.gameObject.AddComponent<Image>();
                bi.color = Color.white;
                bi.raycastTarget = false;
            }

            // Bottom-left: depth panel
            var dp = NewRect(c, "DepthPanel", new Vector2(0f, 0f), new Vector2(0f, 0f), new Vector2(40f, 40f), new Vector2(340f, 110f));
            UIImage(dp, S_Round, panel);
            var icon = NewRect(dp, "Icon", new Vector2(0f, 0.5f), new Vector2(0f, 0.5f), new Vector2(14f, 0f), new Vector2(82f, 82f));
            UIImage(icon, S_Circle, new Color(0.1f, 0.3f, 0.6f, 1f));
            UIText(icon, "Wave", "~", 56f, TextAlignmentOptions.Center, FontStyles.Bold);

            var depthRt = NewRect(dp, "DepthUI", new Vector2(0f, 0f), new Vector2(0f, 0f), new Vector2(104f, 6f), new Vector2(226f, 98f));
            var depthText = depthRt.gameObject.AddComponent<TextMeshProUGUI>();
            depthText.text = "<size=46><b>1.2 m</b></size>\nCurrent Depth";
            depthText.fontSize = 26f;
            depthText.alignment = TextAlignmentOptions.Center;
            depthText.color = Color.white;
            depthText.raycastTarget = false;

            // Bottom-right: feedback panel
            var fp = NewRect(c, "FeedbackPanel", new Vector2(1f, 0f), new Vector2(1f, 0f), new Vector2(-40f, 40f), new Vector2(440f, 150f));
            UIImage(fp, S_Round, panel);
            UIText(fp, "Title", "How are you feeling?", 26f, TextAlignmentOptions.Left, FontStyles.Normal,
                new Vector2(24f, 90f), new Vector2(-24f, -10f));

            string[] faces = { ":)", ":|", ":(", ":'(" };
            string[] names = { "Feel_Happy", "Feel_Neutral", "Feel_Sad", "Feel_Distressed" };
            for (int i = 0; i < 4; i++)
            {
                var b = NewRect(fp, names[i], new Vector2(0f, 0f), new Vector2(0f, 0f), new Vector2(38f + i * 98f, 16f), new Vector2(70f, 70f));
                var bImg = UIImage(b, S_Circle, new Color(1f, 1f, 1f, 0.18f));
                var btn = b.gameObject.AddComponent<Button>();
                btn.targetGraphic = bImg;
                UIText(b, "Face", faces[i], 34f, TextAlignmentOptions.Center, FontStyles.Bold);
            }
            // NOTE: hook these 4 buttons to your FeedbackManager (Button > OnClick) in the Inspector.

            // Event system (needed for the buttons)
            var es = new GameObject("EventSystem", typeof(UnityEngine.EventSystems.EventSystem));
            es.transform.SetParent(g, false);
            var inputModule = System.Type.GetType("UnityEngine.InputSystem.UI.InputSystemUIInputModule, Unity.InputSystem");
            if (inputModule != null) es.AddComponent(inputModule);
            else es.AddComponent<UnityEngine.EventSystems.StandaloneInputModule>();
        }

        // ------------------------------------------------------------------
        // 9. PLAYER & LINKS
        // ------------------------------------------------------------------
        static void BuildPlayer(Transform root)
        {
            var g = Group("Player", root);

            var player = new GameObject("Player");
            player.transform.SetParent(g);
            player.tag = "Player";

            const float capsuleH = 1.8f;
            const float eyeY = -0.05f;                                   // camera just above the waterline
            float playerY = FloorTop + capsuleH * 0.5f + 0.02f;          // standing on the pool floor
            player.transform.position = new Vector3(-7f, playerY, 3f);   // in the pool, near the steps
            player.transform.rotation = Quaternion.identity;             // facing +Z, along the lanes

            var rb = player.AddComponent<Rigidbody>();
            rb.useGravity = false;
            rb.constraints = RigidbodyConstraints.FreezeRotation;

            var col = player.AddComponent<CapsuleCollider>();
            col.height = capsuleH;
            col.radius = 0.3f;

            var camObj = new GameObject("Main Camera");
            camObj.transform.SetParent(player.transform);
            camObj.transform.localPosition = new Vector3(0f, eyeY - playerY, 0f);
            camObj.transform.localRotation = Quaternion.identity;
            camObj.tag = "MainCamera";
            var cam = camObj.AddComponent<Camera>();
            cam.nearClipPlane = 0.05f;
            cam.farClipPlane = 300f;
            cam.fieldOfView = 70f;
            // Solid sky colour behind the windows: the exterior has no skybox geometry to show otherwise
            cam.clearFlags = CameraClearFlags.SolidColor;
            cam.backgroundColor = new Color(0.55f, 0.75f, 0.92f);
            camObj.AddComponent<AudioListener>();

            player.AddComponent<PlayerController>();
            if (AddWaterControllerToPlayer) player.AddComponent<WaterController>();

            player.AddComponent<DepthMarker>();
        }

        // ------------------------------------------------------------------
        // Disable leftover lights / volumes / cameras from the old scene
        //
        // NOTE: Object.FindObjectsByType<T>(FindObjectsSortMode) is obsolete in
        // recent Unity versions (CS0618). To stay warning-free on every Unity
        // version, we walk the active scene's root objects instead. Behaviour is
        // identical to the old call: only ACTIVE objects are found, and anything
        // that lives under our own AquaphobiaRoot is left alone.
        // ------------------------------------------------------------------
        static void DisableLeftovers(GameObject root)
        {
            var lights = new List<Light>();
            var volumes = new List<Volume>();
            var cams = new List<Camera>();

            var sceneRoots = SceneManager.GetActiveScene().GetRootGameObjects();
            for (int i = 0; i < sceneRoots.Length; i++)
            {
                var r = sceneRoots[i];
                if (r == root) continue;                 // never touch what we just built

                // includeInactive = false -> matches the old FindObjectsByType default
                lights.AddRange(r.GetComponentsInChildren<Light>(false));
                volumes.AddRange(r.GetComponentsInChildren<Volume>(false));
                cams.AddRange(r.GetComponentsInChildren<Camera>(false));
            }

            foreach (var l in lights)
                if (l.type == LightType.Directional && !l.transform.IsChildOf(root.transform)) Off(l.gameObject);
            foreach (var v in volumes)
                if (!v.transform.IsChildOf(root.transform)) Off(v.gameObject);
            foreach (var c in cams)
                if (!c.transform.IsChildOf(root.transform)) Off(c.gameObject);
        }

        static void Off(GameObject go)
        {
            if (!go.activeSelf) return;
            go.SetActive(false);
            Debug.Log("Disabled leftover object from the old scene: " + go.name, go);
        }

        // ------------------------------------------------------------------
        // MATERIALS
        // ------------------------------------------------------------------
        static void CreateMaterials()
        {
            // Brighter, closer to the photo: light grey deck with light grout, bright aqua pool tile with white grout
            var texDeck = MakeTileTexture("Tex_DeckTile", new Color(0.82f, 0.84f, 0.84f), new Color(0.72f, 0.74f, 0.76f));
            var texPool = MakeTileTexture("Tex_PoolTile", new Color(0.25f, 0.70f, 0.82f), new Color(0.88f, 0.95f, 0.97f), 4, 256, 0.05f);
            var texNavy = MakeTileTexture("Tex_NavyTile", new Color(0.07f, 0.14f, 0.30f), new Color(0.20f, 0.28f, 0.42f));

            M_Grass = MakeMat("Grass", new Color(0.2f, 0.5f, 0.1f), 0.1f);
            M_Asphalt = MakeMat("Asphalt", new Color(0.2f, 0.2f, 0.2f), 0.2f);
            M_WoodDark = MakeMat("WoodDark", new Color(0.3f, 0.15f, 0.05f), 0.2f);
            M_PlantGreen = MakeMat("PlantGreen", new Color(0.1f, 0.4f, 0.1f), 0.2f);
            M_WallPlaster = MakeMat("WallPlaster", new Color(0.94f, 0.94f, 0.92f), 0.15f);
            M_WallTile = MakeMat("WallTile", new Color(0.8f, 0.85f, 0.9f), 0.3f);
            M_WallTileAccent = MakeMat("WallTileAccent", Color.white, 0.6f, 0f, texNavy);
            M_DeckTile = MakeMat("DeckTile", Color.white, 0.65f, 0f, texDeck);
            M_PoolTile = MakeMat("PoolTile", Color.white, 0.85f, 0f, texPool);
            M_PoolPlain = MakeMat("PoolPlain", new Color(0.2f, 0.62f, 0.78f), 0.85f);
            M_Navy = MakeMat("Navy", new Color(0.06f, 0.13f, 0.30f), 0.6f);
            M_Ceiling = MakeMat("Ceiling", new Color(0.55f, 0.57f, 0.60f), 0.2f);
            M_Beam = MakeMat("Beam", new Color(0.18f, 0.20f, 0.22f), 0.5f, 0.6f);
            M_Glass = MakeMat("Glass", new Color(0.7f, 0.85f, 0.95f, 0.12f), 0.95f, 0f, null, true);
            M_DoorGlass = MakeMat("DoorGlass", new Color(0.08f, 0.10f, 0.13f), 0.9f);
            M_FrameDark = MakeMat("FrameDark", new Color(0.14f, 0.16f, 0.19f), 0.5f, 0.5f);
            M_Metal = MakeMat("Metal", new Color(0.75f, 0.75f, 0.78f), 0.8f, 1f);
            M_Wood = MakeMat("Wood", new Color(0.6f, 0.4f, 0.2f), 0.3f);
            M_StoneTop = MakeMat("StoneTop", new Color(0.2f, 0.2f, 0.2f), 0.7f);
            M_LockerBlue = MakeMat("LockerBlue", new Color(0.2f, 0.3f, 0.6f), 0.4f);
            M_LockerGrey = MakeMat("LockerGrey", new Color(0.5f, 0.5f, 0.5f), 0.4f);
            M_LightPanel = MakeMat("LightPanel", Color.white, 0.2f, 0f, null, false, 20f);
            // Lighter, more transparent turquoise so the tiles and caustics show through, as in the photo
            M_Water = MakeMat("Water", new Color(0.20f, 0.72f, 0.82f, 0.25f), 0.98f, 0f, null, true, 0f, true);
            M_Rope = MakeMat("Rope", new Color(0.9f, 0.9f, 0.9f), 0.2f);
            M_BuntNavy = MakeMat("BuntNavy", new Color(0.08f, 0.25f, 0.55f), 0.2f);
            M_BuntLight = MakeMat("BuntLight", new Color(0.45f, 0.72f, 0.95f), 0.2f);
            M_BuntWhite = MakeMat("BuntWhite", new Color(0.95f, 0.95f, 0.95f), 0.2f);
            M_LifeRing = MakeMat("LifeRing", new Color(0.85f, 0.10f, 0.10f), 0.5f);
            M_Lounger = MakeMat("Lounger", new Color(0.25f, 0.27f, 0.30f), 0.3f);
            M_Pot = MakeMat("Pot", new Color(0.85f, 0.85f, 0.80f), 0.3f);

            M.PoolTile = M_PoolTile;
            M.LaneLine = MakeMat("LaneLine", new Color(0.04f, 0.12f, 0.2f), 0.35f);
            M.CopingStone = M_DeckTile;
            var waterShader = Shader.Find("Aquaphobia/AquaWater");
            if (waterShader == null)
                throw new System.InvalidOperationException("Aquaphobia/AquaWater shader is required to build the pool.");
            M.Water = Save(new Material(waterShader) { name = "PoolWater" }, "PoolWater", "mat");
            var waterAlbedo = AssetDatabase.LoadAssetAtPath<Texture2D>(WaterAlbedoPath);
            if (waterAlbedo != null)
            {
                var importer = AssetImporter.GetAtPath(WaterAlbedoPath) as TextureImporter;
                if (importer != null &&
                    (importer.maxTextureSize != 4096 || importer.wrapMode != TextureWrapMode.Repeat ||
                     !importer.mipmapEnabled || importer.anisoLevel != 8))
                {
                    importer.maxTextureSize = 4096;
                    importer.wrapMode = TextureWrapMode.Repeat;
                    importer.mipmapEnabled = true;
                    importer.anisoLevel = 8;
                    importer.SaveAndReimport();
                    waterAlbedo = AssetDatabase.LoadAssetAtPath<Texture2D>(WaterAlbedoPath);
                }
                M.Water.SetTexture("_WaterAlbedo", waterAlbedo);
                M.Water.SetFloat("_AlbedoStrength", 0.22f);
            }
            else
            {
                Debug.LogWarning("Aquaphobia: pool water albedo not found at " + WaterAlbedoPath + ".");
            }
            M.Metal = M_Metal;
            M.WallTileAccent = M_WallTileAccent;
            M.Drain = M_Metal;
            M.Chrome = M_Metal;
            M.GlassTinted = M_Glass;
            M.DoorPanel = M_DoorGlass;
            M.SignBlue = M_Navy;
            M.RopeWhite = M_Rope;
            M.FloatRed = M_LifeRing;
            M.PoolLightGlow = M_LightPanel;
            M.Wood = M_Wood;
            M.PotTerracotta = M_Pot;
            M.WoodDark = M_WoodDark;
            M.PlantGreen = M_PlantGreen;
            M.White = MakeMat("White", Color.white, 0.25f);
            M.RedPlastic = MakeMat("RedPlastic", new Color(0.8f, 0.04f, 0.03f), 0.4f);
            M.PoolPhysics = new PhysicsMaterial("Wet_Pool_Tile")
            {
                staticFriction = 0.16f,
                dynamicFriction = 0.10f,
                frictionCombine = PhysicsMaterialCombine.Minimum,
                bounceCombine = PhysicsMaterialCombine.Minimum
            };
            Save(M.PoolPhysics, "Wet_Pool_Tile", "physicMaterial");
        }

        static Material MakeMat(string name, Color color, float smooth = 0.4f, float metallic = 0f,
            Texture tex = null, bool transparent = false, float emissiveNits = 0f, bool doubleSided = false)
        {
            Shader shader = Shader.Find("Universal Render Pipeline/Lit");
            if (shader == null)
                throw new System.InvalidOperationException(
                    "Universal Render Pipeline/Lit shader is required to build Aquaphobia materials.");

            var mat = new Material(shader) { name = name };
            mat.SetColor("_BaseColor", color);
            mat.SetColor("_Color", color);
            mat.SetFloat("_Smoothness", smooth);
            mat.SetFloat("_Metallic", metallic);
            if (tex != null)
            {
                mat.SetTexture("_BaseMap", tex);
                mat.SetTexture("_MainTex", tex);
            }
            if (transparent)
            {
                mat.SetFloat("_Surface", 1f);
                mat.SetFloat("_Blend", 0f);
                mat.SetFloat("_SrcBlend", (float)BlendMode.SrcAlpha);
                mat.SetFloat("_DstBlend", (float)BlendMode.OneMinusSrcAlpha);
                mat.SetFloat("_SrcBlendAlpha", (float)BlendMode.One);
                mat.SetFloat("_DstBlendAlpha", (float)BlendMode.OneMinusSrcAlpha);
                mat.SetFloat("_ZWrite", 0f);
                mat.SetOverrideTag("RenderType", "Transparent");
                mat.EnableKeyword("_SURFACE_TYPE_TRANSPARENT");
                mat.renderQueue = (int)RenderQueue.Transparent;
                mat.SetShaderPassEnabled("ShadowCaster", false);
            }
            if (doubleSided) mat.SetFloat("_Cull", 0f);
            if (emissiveNits > 0f)
            {
                mat.EnableKeyword("_EMISSION");
                mat.SetColor("_EmissionColor", color * emissiveNits);
            }
            return Save(mat, name, "mat");
        }

        // Additive, unlit material for light effects such as caustics. Tiled by 'tiling' repeats across the surface.
        static Material MakeAdditiveMat(string name, Texture tex, Color tint, Vector2 tiling)
        {
            Shader shader = Shader.Find("Universal Render Pipeline/Unlit");
            if (shader == null)
                throw new System.InvalidOperationException("Universal Render Pipeline/Unlit shader is required for caustics.");

            var mat = new Material(shader) { name = name };
            mat.SetTexture("_BaseMap", tex);
            mat.SetTextureScale("_BaseMap", tiling);
            mat.SetColor("_BaseColor", tint);
            mat.SetFloat("_Surface", 1f);
            mat.SetFloat("_SrcBlend", (float)BlendMode.One);
            mat.SetFloat("_DstBlend", (float)BlendMode.One);
            mat.SetFloat("_ZWrite", 0f);
            mat.EnableKeyword("_SURFACE_TYPE_TRANSPARENT");
            mat.renderQueue = (int)RenderQueue.Transparent;
            return Save(mat, name, "mat");
        }

        // Per-object tiling: makes tile squares the same size on every surface.
        // face: 'y' = horizontal surface (floors, treads), 'x' = wall facing +/-X, 'z' = wall facing +/-Z
        static void Tile(GameObject go, Material baseMat, char face, float repeatMeters = 1f)
        {
            Vector3 s = go.transform.localScale;
            float u, v;
            if (face == 'y') { u = s.x; v = s.z; }
            else if (face == 'x') { u = s.z; v = s.y; }
            else { u = s.x; v = s.y; }

            float tu = Mathf.Max(0.05f, Mathf.Round(u / repeatMeters * 100f) / 100f);
            float tv = Mathf.Max(0.05f, Mathf.Round(v / repeatMeters * 100f) / 100f);
            var inv = System.Globalization.CultureInfo.InvariantCulture;
            string key = baseMat.name + "_" + tu.ToString("0.##", inv) + "x" + tv.ToString("0.##", inv);

            if (!tiled.TryGetValue(key, out var m))
            {
                m = new Material(baseMat) { name = key };
                m.SetTextureScale("_BaseMap", new Vector2(tu, tv));
                Save(m, key, "mat");
                tiled[key] = m;
            }
            go.GetComponent<Renderer>().sharedMaterial = m;
        }

        // ------------------------------------------------------------------
        // PROCEDURAL ASSETS
        // ------------------------------------------------------------------
        static Texture2D MakeTileTexture(string name, Color tile, Color grout, int cells = 4, int size = 256, float variation = 0.04f)
        {
            var tex = new Texture2D(size, size, TextureFormat.RGBA32, true, false) { name = name };
            var px = new Color32[size * size];
            int cell = size / cells;
            int groutPx = Mathf.Max(2, size / 128);
            for (int y = 0; y < size; y++)
            {
                for (int x = 0; x < size; x++)
                {
                    bool isGrout = (x % cell) < groutPx || (y % cell) < groutPx;
                    float n = (Hash(x / cell, y / cell) - 0.5f) * 2f * variation;
                    Color c = isGrout ? grout : new Color(tile.r * (1f + n), tile.g * (1f + n), tile.b * (1f + n), 1f);
                    px[y * size + x] = c;
                }
            }
            tex.SetPixels32(px);
            tex.wrapMode = TextureWrapMode.Repeat;
            tex.filterMode = FilterMode.Trilinear;
            tex.anisoLevel = 8;
            tex.Apply(true);
            return Save(tex, name, "asset");
        }

        // Tileable caustic pattern: bright network along the edges of a Voronoi cell layout (the look of light
        // refracted through moving water). Grey-scale, meant to be used additively.
        static Texture2D MakeCausticTexture(string name, int size = 256, int cells = 6)
        {
            var rng = new System.Random(7);
            var pts = new Vector2[cells * cells];
            for (int j = 0; j < cells; j++)
                for (int i = 0; i < cells; i++)
                    pts[j * cells + i] = new Vector2(
                        (i + (float)rng.NextDouble()) / cells,
                        (j + (float)rng.NextDouble()) / cells);

            var tex = new Texture2D(size, size, TextureFormat.RGBA32, true, false) { name = name };
            var px = new Color32[size * size];
            for (int y = 0; y < size; y++)
            {
                for (int x = 0; x < size; x++)
                {
                    var p = new Vector2((x + 0.5f) / size, (y + 0.5f) / size);
                    float f1 = 9f, f2 = 9f;
                    foreach (var q in pts)
                    {
                        // wrap the distance so the texture tiles seamlessly
                        float dx = p.x - q.x, dy = p.y - q.y;
                        dx -= Mathf.Round(dx);
                        dy -= Mathf.Round(dy);
                        float d = Mathf.Sqrt(dx * dx + dy * dy);
                        if (d < f1) { f2 = f1; f1 = d; }
                        else if (d < f2) f2 = d;
                    }
                    // bright where the two nearest cell distances are almost equal, i.e. on cell edges
                    float edge = 1f - Mathf.Clamp01((f2 - f1) / 0.05f);
                    byte v = (byte)(Mathf.Pow(edge, 3f) * 255f);
                    px[y * size + x] = new Color32(v, v, v, 255);
                }
            }
            tex.SetPixels32(px);
            tex.wrapMode = TextureWrapMode.Repeat;
            tex.filterMode = FilterMode.Bilinear;
            tex.Apply(true);
            return Save(tex, name, "asset");
        }

        static float Hash(int x, int y)
        {
            unchecked
            {
                int h = x * 73856093 ^ y * 19349663;
                h = (h ^ (h >> 13)) * 1274126177;
                return ((h & 0x7fffffff) % 1000) / 1000f;
            }
        }

        // Torus around the local Z axis (a ring that lies flat against a wall)
        static Mesh MakeTorus(float R, float r, int seg = 32, int sides = 12)
        {
            var verts = new Vector3[(seg + 1) * (sides + 1)];
            var norms = new Vector3[verts.Length];
            var uvs = new Vector2[verts.Length];
            var tris = new List<int>();

            for (int i = 0; i <= seg; i++)
            {
                float a = i / (float)seg * Mathf.PI * 2f;
                float ca = Mathf.Cos(a), sa = Mathf.Sin(a);
                for (int j = 0; j <= sides; j++)
                {
                    float b = j / (float)sides * Mathf.PI * 2f;
                    float cb = Mathf.Cos(b), sb = Mathf.Sin(b);
                    int idx = i * (sides + 1) + j;
                    var n = new Vector3(ca * cb, sa * cb, sb);
                    verts[idx] = new Vector3(ca * R, sa * R, 0f) + n * r;
                    norms[idx] = n;
                    uvs[idx] = new Vector2(i / (float)seg * 4f, j / (float)sides);
                }
            }
            for (int i = 0; i < seg; i++)
            {
                for (int j = 0; j < sides; j++)
                {
                    int a = i * (sides + 1) + j;
                    int b = a + sides + 1;
                    tris.Add(a); tris.Add(b); tris.Add(a + 1);
                    tris.Add(a + 1); tris.Add(b); tris.Add(b + 1);
                }
            }
            var m = new Mesh { name = "Torus" };
            m.vertices = verts;
            m.normals = norms;
            m.uv = uvs;
            m.triangles = tris.ToArray();
            m.RecalculateBounds();
            return m;
        }

        // Double-sided triangular flag in the local XY plane, hanging down from the origin
        static Mesh MakeFlagMesh()
        {
            var m = new Mesh { name = "Flag" };
            var A = new Vector3(-0.25f, 0f, 0f);
            var B = new Vector3(0.25f, 0f, 0f);
            var C = new Vector3(0f, -0.45f, 0f);
            m.vertices = new[] { A, B, C, A, B, C };
            m.normals = new[]
            {
                Vector3.back, Vector3.back, Vector3.back,
                Vector3.forward, Vector3.forward, Vector3.forward
            };
            m.uv = new[]
            {
                new Vector2(0, 1), new Vector2(1, 1), new Vector2(0.5f, 0),
                new Vector2(0, 1), new Vector2(1, 1), new Vector2(0.5f, 0)
            };
            m.triangles = new[] { 0, 1, 2, 3, 5, 4 };
            m.RecalculateBounds();
            return m;
        }

        // Rounded-rectangle / circle sprite (9-sliced) for the UI
        static Sprite MakeSprite(string name, int size, int radius)
        {
            string rel = GenDir + "/" + name + ".png";
            string abs = System.IO.Path.GetFullPath(System.IO.Path.Combine(Application.dataPath, "..", rel));
            string directory = System.IO.Path.GetDirectoryName(abs);
            if (!System.IO.Directory.Exists(directory))
                System.IO.Directory.CreateDirectory(directory);

            var tex = new Texture2D(size, size, TextureFormat.RGBA32, false);
            var px = new Color32[size * size];
            for (int y = 0; y < size; y++)
            {
                for (int x = 0; x < size; x++)
                {
                    float fx = x + 0.5f, fy = y + 0.5f;
                    float cx = Mathf.Clamp(fx, radius, size - radius);
                    float cy = Mathf.Clamp(fy, radius, size - radius);
                    float d = Vector2.Distance(new Vector2(fx, fy), new Vector2(cx, cy));
                    byte a = (byte)(Mathf.Clamp01(radius - d + 0.5f) * 255f);
                    px[y * size + x] = new Color32(255, 255, 255, a);
                }
            }
            tex.SetPixels32(px);
            System.IO.File.WriteAllBytes(abs, tex.EncodeToPNG());
            Object.DestroyImmediate(tex);

            AssetDatabase.ImportAsset(rel, ImportAssetOptions.ForceUpdate);
            var imp = (TextureImporter)AssetImporter.GetAtPath(rel);
            imp.textureType = TextureImporterType.Sprite;
            int border = Mathf.Min(radius, size / 2 - 1);
            imp.spriteBorder = new Vector4(border, border, border, border);
            imp.alphaIsTransparency = true;
            imp.mipmapEnabled = false;
            imp.SaveAndReimport();
            return AssetDatabase.LoadAssetAtPath<Sprite>(rel);
        }

        // ------------------------------------------------------------------
        // ASSET HELPERS
        // ------------------------------------------------------------------
        static void EnsureFolders()
        {
            if (!AssetDatabase.IsValidFolder("Assets/Aquaphobia"))
                AssetDatabase.CreateFolder("Assets", "Aquaphobia");
            if (!AssetDatabase.IsValidFolder(GenDir))
                AssetDatabase.CreateFolder("Assets/Aquaphobia", "Generated");
        }

        static T Save<T>(T obj, string name, string ext) where T : Object
        {
            string path = GenDir + "/" + name + "." + ext;
            if (AssetDatabase.LoadAssetAtPath<T>(path) != null)
            {
                AssetDatabase.DeleteAsset(path);
            }
            AssetDatabase.CreateAsset(obj, path);
            return obj;
        }

        // ------------------------------------------------------------------
        // SCENE HELPERS
        // ------------------------------------------------------------------
        static Transform Group(string name, Transform parent)
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent);
            return go.transform;
        }

        // Creates a primitive with a material and consistent parent/world placement.
        static GameObject Prim(PrimitiveType type, Transform parent, string name, Vector3 pos, Vector3 scale, Material mat)
        {
            var go = GameObject.CreatePrimitive(type);
            go.name = name;
            go.transform.SetParent(parent, true);
            go.transform.position = pos;
            go.transform.localScale = scale;

            var renderer = go.GetComponent<Renderer>();
            if (renderer != null) renderer.sharedMaterial = mat;
            return go;
        }

        static GameObject Box(Transform parent, string name, Vector3 pos, Vector3 scale, Material mat)
        {
            var go = GameObject.CreatePrimitive(PrimitiveType.Cube);
            go.name = name;
            go.transform.SetParent(parent);
            go.transform.position = pos;
            go.transform.localScale = scale;
            go.GetComponent<Renderer>().sharedMaterial = mat;
            return go;
        }

        // Cylinder between two points
        static GameObject Rod(Transform parent, string name, Vector3 a, Vector3 b, float radius, Material mat)
        {
            var go = GameObject.CreatePrimitive(PrimitiveType.Cylinder);
            go.name = name;
            go.transform.SetParent(parent);
            Vector3 d = b - a;
            go.transform.position = (a + b) * 0.5f;
            go.transform.rotation = Quaternion.FromToRotation(Vector3.up, d.normalized);
            go.transform.localScale = new Vector3(radius * 2f, d.magnitude * 0.5f, radius * 2f);
            go.GetComponent<Renderer>().sharedMaterial = mat;
            return go;
        }

        // ------------------------------------------------------------------
        // UI HELPERS
        // ------------------------------------------------------------------
        static RectTransform NewRect(Transform parent, string name, Vector2 anchor, Vector2 pivot, Vector2 pos, Vector2 size)
        {
            var go = new GameObject(name, typeof(RectTransform));
            go.transform.SetParent(parent, false);
            var rt = (RectTransform)go.transform;
            rt.anchorMin = rt.anchorMax = anchor;
            rt.pivot = pivot;
            rt.anchoredPosition = pos;
            rt.sizeDelta = size;
            return rt;
        }

        static Image UIImage(RectTransform rt, Sprite sprite, Color color)
        {
            var img = rt.gameObject.AddComponent<Image>();
            img.sprite = sprite;
            img.type = Image.Type.Sliced;
            img.color = color;
            return img;
        }

        static TextMeshProUGUI UIText(Transform parent, string name, string text, float size,
            TextAlignmentOptions align, FontStyles style, Vector2 offMin = default(Vector2), Vector2 offMax = default(Vector2))
        {
            var rt = NewRect(parent, name, new Vector2(0.5f, 0.5f), new Vector2(0.5f, 0.5f), Vector2.zero, Vector2.zero);
            rt.anchorMin = Vector2.zero;
            rt.anchorMax = Vector2.one;
            rt.offsetMin = offMin;
            rt.offsetMax = offMax;
            var t = rt.gameObject.AddComponent<TextMeshProUGUI>();
            t.text = text;
            t.fontSize = size;
            t.alignment = align;
            t.fontStyle = style;
            t.color = Color.white;
            t.raycastTarget = false;
            return t;
        }
    }
}