using System;
using System.Collections;
using UnityEngine;
using UnityEngine.UI;

namespace MindScene
{
    /// <summary>
    /// Gentle full-view fade and dim, used for every system-initiated change of position (emergency exit, moving
    /// the patient back to a safer stage). Works on a desktop and in a headset: a Screen Space - Camera canvas a few
    /// centimetres in front of the eyes renders in both eyes. Uses unscaled time so it also runs while paused.
    /// </summary>
    public class ScreenFader : MonoBehaviour
    {
        public static ScreenFader Instance { get; private set; }

        static readonly Color FadeColour = new Color(0.03f, 0.07f, 0.08f, 1f);

        Canvas canvas;
        Image image;
        float fade, dim;
        Coroutine running;

        /// <summary>Returns the fader, creating it on first use.</summary>
        public static ScreenFader Ensure()
        {
            if (Instance != null) return Instance;
            var go = new GameObject("MindScene ScreenFader");
            return go.AddComponent<ScreenFader>();
        }

        public bool IsFading => running != null;

        void Awake()
        {
            Instance = this;
            canvas = gameObject.AddComponent<Canvas>();
            canvas.renderMode = RenderMode.ScreenSpaceCamera;
            canvas.planeDistance = 0.08f;
            canvas.sortingOrder = 32000;
            var imgGo = new GameObject("Fade", typeof(RectTransform), typeof(Image));
            imgGo.transform.SetParent(transform, false);
            var rt = (RectTransform)imgGo.transform;
            rt.anchorMin = Vector2.zero;
            rt.anchorMax = Vector2.one;
            rt.offsetMin = new Vector2(-200f, -200f);
            rt.offsetMax = new Vector2(200f, 200f);
            image = imgGo.GetComponent<Image>();
            image.raycastTarget = false;
            Apply();
        }

        void OnDestroy()
        {
            if (Instance == this) Instance = null;
        }

        void LateUpdate()
        {
            if (canvas.worldCamera == null || !canvas.worldCamera.isActiveAndEnabled) canvas.worldCamera = Camera.main;
        }

        /// <summary>Partial dim (0..1) layered under any fade. Used when the head leans past a boundary.</summary>
        public void SetDim(float alpha)
        {
            dim = Mathf.Clamp01(alpha);
            Apply();
        }

        /// <summary>Fades out, runs the action while the view is covered, then fades back in.</summary>
        public void FadeOutIn(Action whileCovered, float fadeSeconds = 0.8f, float holdSeconds = 0.3f)
        {
            if (running != null) StopCoroutine(running);
            running = StartCoroutine(FadeRoutine(whileCovered, fadeSeconds, holdSeconds));
        }

        IEnumerator FadeRoutine(Action whileCovered, float fadeSeconds, float holdSeconds)
        {
            yield return FadeTo(1f, fadeSeconds);
            try { whileCovered?.Invoke(); }
            catch (Exception e) { Debug.LogException(e); }
            float t = 0f;
            while (t < holdSeconds) { t += Time.unscaledDeltaTime; yield return null; }
            yield return FadeTo(0f, fadeSeconds);
            running = null;
        }

        IEnumerator FadeTo(float target, float seconds)
        {
            float start = fade;
            float t = 0f;
            seconds = Mathf.Max(0.05f, seconds);
            while (t < 1f)
            {
                t += Time.unscaledDeltaTime / seconds;
                fade = Mathf.Lerp(start, target, Mathf.SmoothStep(0f, 1f, t));
                Apply();
                yield return null;
            }
        }

        void Apply()
        {
            if (image == null) return;
            float a = Mathf.Max(fade, dim);
            image.color = new Color(FadeColour.r, FadeColour.g, FadeColour.b, a);
            image.enabled = a > 0.001f;
        }
    }
}
