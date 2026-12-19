using UnityEngine;

namespace Aquaphobia
{
    /// <summary>
    /// Extra sound effects generated in code: footsteps (dry and wet), splashes, breathing cues, water movement,
    /// the pool-hall echo bed and muffled underwater knocks. Same approach as ProceduralAudio, so no audio files
    /// are needed. They are simple stand-ins; replace any of them with recorded clips later through the
    /// AquaphobiaAudioDirector fields if you have better recordings.
    /// </summary>
    public static class ProceduralSfx
    {
        const int SampleRate = 22050;

        public static AudioClip Footstep(bool wet, int variation = 0)
        {
            float dur = wet ? 0.24f : 0.15f;
            var d = new float[Samples(dur)];
            var rnd = new System.Random((wet ? 1103 : 701) + variation * 7919);
            float lp = 0f;
            for (int i = 0; i < d.Length; i++)
            {
                float t = i / (float)SampleRate;
                float thump = Mathf.Sin(2f * Mathf.PI * Mathf.Lerp(105f, 48f, t / dur) * t) * Mathf.Exp(-t * (wet ? 24f : 34f));
                float x = Noise(rnd);
                lp += Alpha(wet ? 3000f : 1200f) * (x - lp);
                float sole = lp * Mathf.Exp(-t * (wet ? 20f : 42f));
                float slap = wet ? (x - lp * 0.45f) * Mathf.Exp(-t * 17f) * 0.28f : 0f;
                float impact = Mathf.Exp(-t * (wet ? 48f : 65f)) * (0.08f + (float)rnd.NextDouble() * 0.08f);
                d[i] = (thump * 0.75f + sole * 0.42f + slap + impact) * 0.85f;
            }
            return Clip(wet ? $"SfxFootstepWet{variation}" : $"SfxFootstepDry{variation}", d);
        }

        /// <summary>A splash: a noisy wash followed by a few small bubble chirps. size scales the loudness.</summary>
        public static AudioClip Splash(float size = 1f, int variation = 0)
        {
            var d = new float[Samples(1.6f)];
            var rnd = new System.Random(3001 + variation * 7919);
            float lp = 0f;
            for (int i = 0; i < d.Length; i++)
            {
                float t = i / (float)SampleRate;
                float x = Noise(rnd);
                lp += Alpha(4000f) * (x - lp);
                float hp = x - lp;
                float attack = 1f - Mathf.Exp(-t * 110f);
                float wash = Mathf.Exp(-t * 2.8f);
                float droplets = Mathf.Exp(-Mathf.Max(0f, t - 0.12f) * 3.7f);
                float body = Mathf.Sin(2f * Mathf.PI * Mathf.Lerp(115f, 62f, Mathf.Clamp01(t / 0.3f)) * t) * Mathf.Exp(-t * 8f);
                d[i] = (hp * 0.75f * wash + lp * 0.24f * droplets + body * 0.18f) * attack * size;
            }
            for (int b = 0; b < 12; b++)
            {
                float start = 0.06f + (float)rnd.NextDouble() * 1.0f;
                float freq = 420f + (float)rnd.NextDouble() * 1150f;
                AddChirp(d, start, freq, 0.04f + (float)rnd.NextDouble() * 0.06f, 0.1f * size);
            }
            return Clip($"SfxSplash{variation}", d);
        }

        public static AudioClip WaterEntry(int variation = 0)
        {
            return Splash(1f, variation);
        }

        public static AudioClip WaterExit(int variation = 0)
        {
            return Splash(0.45f, variation);
        }

        /// <summary>A short arm-pull swish and surface slap for each swimming stroke.</summary>
        public static AudioClip SwimmingStroke(int variation = 0)
        {
            var d = new float[Samples(0.85f)];
            var rnd = new System.Random(5003 + variation * 7919);
            float low = 0f, high = 0f;
            for (int i = 0; i < d.Length; i++)
            {
                float t = i / (float)SampleRate;
                float noise = Noise(rnd);
                low += Alpha(850f) * (noise - low);
                high += Alpha(3600f) * (noise - high);
                float entry = Mathf.Exp(-Mathf.Max(0f, t - 0.04f) * 18f);
                float pull = Mathf.Sin(Mathf.PI * Mathf.Clamp01((t - 0.12f) / 0.55f));
                float body = Mathf.Sin(2f * Mathf.PI * 92f * t) * Mathf.Exp(-t * 7f);
                d[i] = (high * 0.18f * entry + low * 0.3f * pull + body * 0.12f) * Mathf.Exp(-t * 2.4f);
            }
            AddChirp(d, 0.28f, 690f + (float)rnd.NextDouble() * 350f, 0.055f, 0.06f);
            return Clip($"SfxSwimmingStroke{variation}", d);
        }

        /// <summary>Soft, slowly swelling water bed that loops. Its level is driven by the audio director.</summary>
        public static AudioClip WaterMovement(float seconds = 6f)
        {
            var d = new float[Samples(seconds)];
            var rnd = new System.Random(21);
            float brown = 0f;
            for (int i = 0; i < d.Length; i++)
            {
                float t = i / (float)SampleRate;
                float noise = Noise(rnd);
                brown = Mathf.Clamp(brown * 0.9985f + noise * 0.05f, -1f, 1f);
                float swell = 0.55f + 0.3f * Mathf.Sin(2f * Mathf.PI * 2f * t / seconds)
                    + 0.15f * Mathf.Sin(2f * Mathf.PI * 3f * t / seconds + 1.1f);
                float ripple = noise * 0.08f * Mathf.Sin(2f * Mathf.PI * 4.5f * t);
                d[i] = (brown * 1.5f + ripple) * swell;
            }
            return LoopClip("SfxWaterMovement", d, 0.6f);
        }

        /// <summary>Reverberant hall bed: filtered noise with a few room echoes and a faint building hum.</summary>
        public static AudioClip PoolHall(float seconds = 10f)
        {
            var d = new float[Samples(seconds)];
            var rnd = new System.Random(5);
            float lp = 0f;
            for (int i = 0; i < d.Length; i++)
            {
                lp += Alpha(700f) * (Noise(rnd) - lp);
                d[i] = lp * 0.5f;
            }

            // echoes wrap around the loop, so the bed stays seamless
            var dry = (float[])d.Clone();
            AddCircular(d, dry, Samples(0.23f), 0.45f);
            AddCircular(d, dry, Samples(0.51f), 0.28f);
            AddCircular(d, dry, Samples(0.97f), 0.15f);

            // 62 Hz divides the loop length exactly, so the hum also loops cleanly
            for (int i = 0; i < d.Length; i++)
                d[i] += Mathf.Sin(2f * Mathf.PI * 62f * i / SampleRate) * 0.04f;

            return LoopClip("SfxPoolHall", d, 0.5f);
        }

        /// <summary>
        /// Soft guidance tone for breathing: rising for an inhale, falling for an exhale. Fades in and out
        /// so it never clicks.
        /// </summary>
        public static AudioClip BreathCue(bool inhale, float seconds = 3.5f)
        {
            var d = new float[Samples(seconds)];
            float phase = 0f;
            for (int i = 0; i < d.Length; i++)
            {
                float u = i / (float)(d.Length - 1);
                float f = inhale ? Mathf.Lerp(220f, 330f, u) : Mathf.Lerp(330f, 196f, u);
                phase += 2f * Mathf.PI * f / SampleRate;
                float env = Mathf.Sin(Mathf.PI * u);
                d[i] = Mathf.Sin(phase) * env * env * 0.5f;
            }
            return Clip(inhale ? "SfxBreathIn" : "SfxBreathOut", d);
        }

        /// <summary>A low, muffled knock, as if heard through the water.</summary>
        public static AudioClip Knock()
        {
            var d = new float[Samples(0.5f)];
            var rnd = new System.Random(31);
            float lp = 0f;
            for (int i = 0; i < d.Length; i++)
            {
                float t = i / (float)SampleRate;
                lp += Alpha(500f) * (Noise(rnd) - lp);
                d[i] = (Mathf.Sin(2f * Mathf.PI * 140f * t) * 0.9f + lp * 0.4f) * Mathf.Exp(-t * 14f) * 0.8f;
            }
            return Clip("SfxUnderwaterKnock", d);
        }

        // ------------------------------------------------------------------ helpers

        static int Samples(float seconds) => Mathf.Max(1, Mathf.RoundToInt(seconds * SampleRate));

        /// <summary>Steady rain on a roof and windows: soft filtered noise with scattered drops (a loop).</summary>
        public static AudioClip Rain(float seconds = 8f)
        {
            var d = new float[Samples(seconds)];
            var rnd = new System.Random(4242);
            float lp = 0f, lp2 = 0f;
            for (int i = 0; i < d.Length; i++)
            {
                float x = Noise(rnd);
                lp += Alpha(2400f) * (x - lp);
                lp2 += Alpha(380f) * (x - lp2);
                d[i] = lp * 0.16f + lp2 * 0.22f;
            }
            int drops = (int)(seconds * 55f);
            for (int k = 0; k < drops; k++)
            {
                float start = (float)rnd.NextDouble() * (seconds - 0.05f);
                AddChirp(d, start, 900f + (float)rnd.NextDouble() * 2600f, 0.03f, 0.04f + (float)rnd.NextDouble() * 0.05f);
            }
            return LoopClip("SfxRain", d, 0.8f);
        }

        static float Alpha(float cutoffHz) => 1f - Mathf.Exp(-2f * Mathf.PI * cutoffHz / SampleRate);

        static float Noise(System.Random rnd) => (float)(rnd.NextDouble() * 2.0 - 1.0);

        static void AddChirp(float[] d, float start, float freq, float dur, float amp)
        {
            int s0 = (int)(start * SampleRate);
            int n = Samples(dur);
            for (int i = 0; i < n && s0 + i < d.Length; i++)
            {
                float t = i / (float)SampleRate;
                d[s0 + i] += Mathf.Sin(2f * Mathf.PI * freq * t) * Mathf.Exp(-t * 35f) * amp;
            }
        }

        static void AddCircular(float[] d, float[] src, int delay, float gain)
        {
            for (int i = 0; i < src.Length; i++)
                d[(i + delay) % src.Length] += src[i] * gain;
        }

        static AudioClip Clip(string name, float[] data)
        {
            for (int i = 0; i < data.Length; i++) data[i] = Mathf.Clamp(data[i], -1f, 1f);
            var clip = AudioClip.Create(name, data.Length, 1, SampleRate, false);
            clip.SetData(data, 0);
            return clip;
        }

        /// <summary>Crossfades the tail into the head so the loop has no audible seam.</summary>
        static AudioClip LoopClip(string name, float[] data, float fadeSeconds)
        {
            int fade = Mathf.Min(Samples(fadeSeconds), data.Length / 2);
            int n = data.Length - fade;
            for (int i = 0; i < fade; i++)
            {
                float w = i / (float)fade;
                data[i] = data[i] * w + data[n + i] * (1f - w);
            }
            var trimmed = new float[n];
            System.Array.Copy(data, trimmed, n);
            return Clip(name, trimmed);
        }
    }
}
