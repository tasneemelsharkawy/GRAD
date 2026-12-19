using UnityEngine;

namespace Aquaphobia
{
    /// <summary>
    /// Generates soft environmental sounds in code so the prototype needs no audio assets. Filtered noise and
    /// slow envelopes keep the ambience gentle. Replace the generated clips by assigning recordings on EnvironmentManager.
    /// </summary>
    public static class ProceduralAudio
    {
        const int Rate = 22050;
        const float TwoPi = Mathf.PI * 2f;

        /// <summary>Low ventilation, room tone and distant water reflections in a large indoor pool hall.</summary>
        public static AudioClip IndoorPoolAmbience(float seconds = 8f)
        {
            const float fade = 0.5f;
            int n = (int)((seconds + fade) * Rate);
            var d = new float[n];
            var rng = new System.Random(11);
            float low = 0f, mid = 0f, high = 0f;
            for (int i = 0; i < n; i++)
            {
                float w = (float)(rng.NextDouble() * 2.0 - 1.0);
                float t = i / (float)Rate;
                low += 0.008f * (w - low);
                mid += 0.045f * (w - mid);
                high += 0.22f * (w - high);

                float ventilation = Mathf.Sin(TwoPi * 48f * t) * 0.045f
                    + Mathf.Sin(TwoPi * 96f * t + 0.4f) * 0.018f;
                float roomWash = (mid - low) * (0.65f + 0.12f * Mathf.Sin(TwoPi * 0.17f * t));
                float distantWater = (high - mid) * (0.12f + 0.08f * Mathf.Sin(TwoPi * 0.31f * t + 1.2f));
                d[i] = low * 1.8f + roomWash + distantWater + ventilation;
            }
            return MakeLoop("IndoorPoolAmbience", d, fade);
        }

        /// <summary>
        /// A calm beach: small waves breaking and running up the sand every few seconds (the hiss of the swash, then
        /// the softer draw back), a low sea rumble and a light breeze. Uneven timing so the loop is not noticed.
        /// </summary>
        public static AudioClip SeaAmbience(float seconds = 24f)
        {
            const float fade = 1f;
            int n = (int)((seconds + fade) * Rate);
            var d = new float[n];
            var rng = new System.Random(71);
            float low = 0f, rumble = 0f, mid = 0f, high = 0f, wind = 0f;
            // wave break times (seconds), a little irregular
            var breaks = new System.Collections.Generic.List<float>();
            for (float t = 0.6f; t < seconds + fade; t += 5.2f + (float)rng.NextDouble() * 3.4f) breaks.Add(t);
            for (int i = 0; i < n; i++)
            {
                float w = (float)(rng.NextDouble() * 2.0 - 1.0);
                float t = i / (float)Rate;
                low += 0.004f * (w - low);
                rumble += 0.02f * (w - rumble);
                mid += 0.09f * (w - mid);
                high += 0.35f * (w - high);
                float swash = 0f, draw = 0f;
                foreach (float b in breaks)
                {
                    float u = t - b;
                    if (u < -0.4f || u > 6f) continue;
                    // the crest tips over (short swell), the swash hisses up the sand, then drains back softly
                    float crest = Mathf.Exp(-u * u / 0.08f);
                    float run = u > 0f ? Mathf.SmoothStep(0f, 1f, u / 0.35f) * Mathf.Exp(-u * 0.9f) : 0f;
                    float back = u > 1.4f ? Mathf.SmoothStep(0f, 1f, (u - 1.4f) / 0.8f) * Mathf.Exp(-(u - 1.4f) * 0.8f) : 0f;
                    swash += crest * 0.9f + run;
                    draw += back;
                }
                wind += 0.0015f * ((float)(rng.NextDouble() * 2.0 - 1.0) - wind);
                float breeze = (high - mid) * (0.05f + Mathf.Abs(wind) * 6f);
                d[i] = (mid - rumble) * swash * 0.9f + (high - mid) * draw * 0.45f + rumble * 0.25f + low * 2.2f + breeze;
            }
            return MakeLoop("SeaAmbience", d, fade);
        }

        /// <summary>Compatibility entry point for callers that request generic room ambience.</summary>
        public static AudioClip RoomAmbience(float seconds = 6f)
        {
            return IndoorPoolAmbience(seconds);
        }

        /// <summary>Soft water lapping against the pool edge, with slow, uneven swells.</summary>
        public static AudioClip WaterLapping(float seconds = 8f)
        {
            const float fade = 0.5f;
            int n = (int)((seconds + fade) * Rate);
            var d = new float[n];
            var rng = new System.Random(23);
            float lpHigh = 0f, lpLow = 0f;
            float f1 = 3f / seconds, f2 = 5f / seconds, f3 = 11f / seconds;
            for (int i = 0; i < n; i++)
            {
                float w = (float)(rng.NextDouble() * 2.0 - 1.0);
                lpHigh += 0.22f * (w - lpHigh);
                lpLow += 0.025f * (w - lpLow);
                float band = lpHigh - lpLow;
                float t = i / (float)Rate;
                float env = 0.5f + 0.5f * (0.5f * Mathf.Sin(TwoPi * f1 * t) + 0.35f * Mathf.Sin(TwoPi * f2 * t + 1.3f) + 0.15f * Mathf.Sin(TwoPi * f3 * t + 0.4f));
                env = Mathf.Clamp01(env);
                float lap = Mathf.Pow(env, 3f) * (0.7f + 0.3f * Mathf.Sin(TwoPi * 1.7f * t));
                d[i] = band * (0.08f + lap * 0.65f) + lpLow * 0.08f;
            }
            return MakeLoop("WaterLapping", d, fade);
        }

        /// <summary>Muffled, low underwater bed (used only when the view is below the surface).</summary>
        public static AudioClip Underwater(float seconds = 6f)
        {
            const float fade = 0.5f;
            int n = (int)((seconds + fade) * Rate);
            var d = new float[n];
            var rng = new System.Random(37);
            float lp = 0f, lp2 = 0f;
            for (int i = 0; i < n; i++)
            {
                float w = (float)(rng.NextDouble() * 2.0 - 1.0);
                lp += 0.01f * (w - lp);
                lp2 += 0.004f * (w - lp2);
                float t = i / (float)Rate;
                float rumble = Mathf.Sin(TwoPi * 40f * t) * 0.3f + Mathf.Sin(TwoPi * 62f * t + 1f) * 0.15f;
                float swell = 0.7f + 0.3f * Mathf.Sin(TwoPi * (2f / seconds) * t);
                d[i] = (lp * 6f + lp2 * 10f + rumble * 0.1f) * swell;
            }
            return MakeLoop("Underwater", d, fade);
        }

        /// <summary>Soft, slow-attack wading sound (one shot).</summary>
        public static AudioClip SoftSplash(float seconds = 1.6f)
        {
            int n = (int)(seconds * Rate);
            var d = new float[n];
            var rng = new System.Random(5);
            float lp = 0f;
            for (int i = 0; i < n; i++)
            {
                float t = i / (float)Rate;
                float w = (float)(rng.NextDouble() * 2.0 - 1.0);
                lp += 0.12f * (w - lp);
                float attack = Mathf.SmoothStep(0f, 1f, t / 0.18f);
                float decay = Mathf.Exp(-t * 2.6f);
                d[i] = lp * attack * decay;
            }
            Normalize(d, 0.6f);
            var clip = AudioClip.Create("SoftSplash", n, 1, Rate, false);
            clip.SetData(d, 0);
            return clip;
        }

        static AudioClip MakeLoop(string name, float[] data, float fadeSeconds)
        {
            int nf = (int)(fadeSeconds * Rate);
            int m = data.Length - nf;
            var o = new float[m];
            for (int i = 0; i < m; i++) o[i] = data[i];
            // cross-fade the tail into the head so the loop has no click
            for (int i = 0; i < nf && i < m; i++)
            {
                float t = i / (float)nf;
                o[i] = data[i] * t + data[m + i] * (1f - t);
            }
            Normalize(o, 0.8f);
            var clip = AudioClip.Create(name, m, 1, Rate, false);
            clip.SetData(o, 0);
            return clip;
        }

        static void Normalize(float[] d, float peak)
        {
            float max = 1e-5f;
            for (int i = 0; i < d.Length; i++) max = Mathf.Max(max, Mathf.Abs(d[i]));
            float g = peak / max;
            for (int i = 0; i < d.Length; i++) d[i] *= g;
        }
    }
}
