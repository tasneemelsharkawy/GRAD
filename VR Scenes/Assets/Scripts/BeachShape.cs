using UnityEngine;

namespace Aquaphobia
{
    /// <summary>
    /// The shape of the beach scene (aquaphobia-sea), in one place so the generated sand, the wading limits and
    /// the wave run-up all agree. World layout: the shoreline runs along X near z = 0 (exactly at z = 0 by the
    /// wading area, then curving out to sea towards the headlands, see ShoreOffset), the sea is +Z, the beach -Z.
    ///  - z 0 to -6: the beach slopes up to 0.54 m; the boardwalk lies at z -6 to -8.5;
    ///  - behind it dunes rise to 2-3 m and hide what is inland;
    ///  - under water the seabed follows SeaFloor (0.25 m at 4 m out ... 1.25 m at 18 m, then it drops away);
    ///  - rocky headlands at |x| > 70 close the bay on both sides and run out into the sea.
    /// </summary>
    public static class BeachShape
    {
        /// <summary>x = world Z (metres out from the shoreline), y = seabed height. Also WaterController.floorProfile.</summary>
        public static readonly Vector2[] SeaFloor =
        {
            new Vector2(0f, 0f), new Vector2(4f, -0.25f), new Vector2(9f, -0.55f), new Vector2(13f, -0.9f),
            new Vector2(18f, -1.25f), new Vector2(19.5f, -1.32f), new Vector2(24f, -2.6f), new Vector2(40f, -5.5f),
            new Vector2(120f, -14f), new Vector2(400f, -26f), new Vector2(1300f, -34f)
        };

        public const float BoardwalkFrontZ = -6f;
        public const float BoardwalkBackZ = -8.5f;
        public const float BoardwalkTopY = 0.62f;
        public const float HeadlandX = 70f;

        /// <summary>
        /// Where the shoreline is at x (world Z). The bay is a cove: the waterline curves out to sea towards the
        /// headlands, with a few gentle bays and points along the way. Exactly 0 around the wading area (|x| < 8)
        /// so the wading depths stay as tuned. Never negative (the sea's surface mesh starts at z = 0).
        /// Mirrored in AquaWater.shader (ShoreCurve).
        /// </summary>
        public static float ShoreOffset(float x)
        {
            float u = Mathf.Clamp(x / HeadlandX, -1.3f, 1.3f);
            float t = Mathf.Clamp01((Mathf.Abs(x) - 8f) / 22f);
            float wobble = (Mathf.Sin(x * 0.083f + 0.7f) + 1.5f * Mathf.Sin(x * 0.031f + 2.1f) + 2.5f) * 0.6f * (t * t * (3f - 2f * t));
            return 9f * u * u + wobble;
        }

        public static float SeaFloorY(float z)
        {
            if (z <= SeaFloor[0].x) return SeaFloor[0].y;
            for (int i = 1; i < SeaFloor.Length; i++)
            {
                if (z <= SeaFloor[i].x)
                {
                    float t = Mathf.InverseLerp(SeaFloor[i - 1].x, SeaFloor[i].x, z);
                    return Mathf.Lerp(SeaFloor[i - 1].y, SeaFloor[i].y, t);
                }
            }
            return SeaFloor[SeaFloor.Length - 1].y;
        }

        /// <summary>Ground height (sand, seabed, dunes, headlands) at a point.</summary>
        public static float HeightAt(float x, float z)
        {
            float y;
            float shore = ShoreOffset(x);
            if (z >= shore)
            {
                float out_ = z - shore;
                y = SeaFloorY(out_);
                // gentle sand ripples only beyond standing depth, so the wading limits stay exact
                if (out_ > 20f) y += (Mathf.PerlinNoise(x * 0.11f + 3f, z * 0.11f) - 0.5f) * Mathf.Min(1f, (out_ - 20f) / 20f) * 0.8f;
            }
            else
            {
                float d = -z;
                // the beach slopes from the waterline up to the boardwalk (wider where the shore curves out)
                if (d <= 6f) y = 0.54f * (shore - z) / (shore + 6f);
                else if (d <= 9f) y = 0.54f + (d - 6f) * 0.01f;   // nearly flat under the boardwalk
                else
                {
                    float duneHeight = Mathf.Lerp(1.4f, 2.6f, Mathf.PerlinNoise(x * 0.045f, 7.3f));
                    y = 0.57f + duneHeight * Mathf.SmoothStep(0f, 1f, (d - 9f) / 7f)
                        + (Mathf.PerlinNoise(x * 0.18f, d * 0.18f) - 0.5f) * 0.5f * Mathf.Clamp01((d - 10f) / 4f);
                }
                // fine unevenness in the dry sand (none on the wet sand by the water)
                y += (Mathf.PerlinNoise(x * 0.9f + 11f, z * 0.9f) - 0.5f) * 0.05f * Mathf.Clamp01((shore - z - 2.5f) / 2f);
            }
            return y + HeadlandRise(x, z);
        }

        /// <summary>Rocky headlands closing the bay at both ends; they run out into the sea.</summary>
        public static float HeadlandRise(float x, float z)
        {
            float ax = Mathf.Abs(x);
            if (ax < HeadlandX - 2f) return 0f;
            float reach = Mathf.Lerp(90f, 160f, Mathf.PerlinNoise(x * 0.01f, 1.7f));   // how far out to sea they run
            float alongShore = 1f - Mathf.SmoothStep(0f, 1f, (z - reach) / 60f);
            float rise = Mathf.SmoothStep(0f, 1f, (ax - HeadlandX) / 35f) * 26f * alongShore;
            float rough = (Mathf.PerlinNoise(x * 0.09f, z * 0.09f) - 0.5f) * 6f + (Mathf.PerlinNoise(x * 0.3f, z * 0.3f) - 0.5f) * 1.5f;
            return Mathf.Max(0f, rise + rough * Mathf.Clamp01(rise / 4f));
        }

        public static bool IsRock(float x, float z) => HeadlandRise(x, z) > 0.6f;
    }
}
