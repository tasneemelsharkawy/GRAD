using UnityEngine;
using UnityEngine.Events;
using UnityEngine.UI;

namespace Aquaphobia
{
    /// <summary>
    /// Small helpers for building runtime UI with the same calm palette as UIManager. Elements are created under
    /// UIManager.RootCanvas, so in a headset they appear on the same world-space panel as the menus.
    /// </summary>
    public static class UiKit
    {
        public static readonly Color PanelColor = new Color(0.04f, 0.10f, 0.12f, 0.92f);
        public static readonly Color ButtonColor = new Color(0.13f, 0.38f, 0.43f, 1f);
        public static readonly Color AccentColor = new Color(0.30f, 0.72f, 0.76f, 1f);
        public static readonly Color TextColor = new Color(0.88f, 0.96f, 0.96f, 1f);
        public static readonly Color MutedText = new Color(0.62f, 0.76f, 0.78f, 1f);

        static Font font;
        static Sprite circle;

        public static Font Font
        {
            get
            {
                if (font == null)
                    font = UIManager.Instance != null && UIManager.Instance.UiFont != null
                        ? UIManager.Instance.UiFont
                        : Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
                return font;
            }
        }

        /// <summary>A soft-edged white disc, generated once (no asset needed).</summary>
        public static Sprite Circle
        {
            get
            {
                if (circle != null) return circle;
                const int n = 128;
                var tex = new Texture2D(n, n, TextureFormat.RGBA32, false) { wrapMode = TextureWrapMode.Clamp, name = "MindSceneCircle" };
                var px = new Color32[n * n];
                float r = n * 0.5f;
                for (int y = 0; y < n; y++)
                    for (int x = 0; x < n; x++)
                    {
                        float d = Vector2.Distance(new Vector2(x + 0.5f, y + 0.5f), new Vector2(r, r));
                        byte a = (byte)(Mathf.Clamp01((r - d) / 3f) * 255f);
                        px[y * n + x] = new Color32(255, 255, 255, a);
                    }
                tex.SetPixels32(px);
                tex.Apply();
                circle = Sprite.Create(tex, new Rect(0, 0, n, n), new Vector2(0.5f, 0.5f), 100f);
                return circle;
            }
        }

        public static RectTransform Panel(Transform parent, string name, Vector2 anchor, Vector2 pos, Vector2 size, Color? color = null)
        {
            var go = new GameObject(name, typeof(RectTransform), typeof(Image));
            var rt = (RectTransform)go.transform;
            rt.SetParent(parent, false);
            rt.anchorMin = rt.anchorMax = rt.pivot = anchor;
            rt.anchoredPosition = pos;
            rt.sizeDelta = size;
            var img = go.GetComponent<Image>();
            img.color = color ?? PanelColor;
            img.raycastTarget = true;
            return rt;
        }

        public static Text Label(Transform parent, string text, int size, Vector2 anchorMin, Vector2 anchorMax, TextAnchor align,
            Color? color = null, FontStyle style = FontStyle.Normal)
        {
            var go = new GameObject("Text", typeof(RectTransform), typeof(Text));
            var rt = (RectTransform)go.transform;
            rt.SetParent(parent, false);
            rt.anchorMin = anchorMin;
            rt.anchorMax = anchorMax;
            rt.offsetMin = new Vector2(24f, 12f);
            rt.offsetMax = new Vector2(-24f, -12f);
            var t = go.GetComponent<Text>();
            t.font = Font;
            t.text = text;
            t.fontSize = size;
            t.alignment = align;
            t.color = color ?? TextColor;
            t.fontStyle = style;
            t.horizontalOverflow = HorizontalWrapMode.Wrap;
            t.verticalOverflow = VerticalWrapMode.Overflow;
            t.raycastTarget = false;
            return t;
        }

        public static Button Button(Transform parent, string label, UnityAction onClick, Vector2 anchor, Vector2 pos, Vector2 size, int fontSize = 24)
        {
            var go = new GameObject(label + " Button", typeof(RectTransform), typeof(Image), typeof(Button));
            var rt = (RectTransform)go.transform;
            rt.SetParent(parent, false);
            rt.anchorMin = rt.anchorMax = rt.pivot = anchor;
            rt.anchoredPosition = pos;
            rt.sizeDelta = size;
            var img = go.GetComponent<Image>();
            img.color = ButtonColor;
            var b = go.GetComponent<Button>();
            b.targetGraphic = img;
            var colors = b.colors;
            colors.highlightedColor = new Color(1.25f, 1.25f, 1.25f, 1f);
            colors.pressedColor = new Color(0.8f, 0.8f, 0.8f, 1f);
            b.colors = colors;
            if (onClick != null) b.onClick.AddListener(onClick);
            var t = Label(go.transform, label, fontSize, Vector2.zero, Vector2.one, TextAnchor.MiddleCenter);
            var trt = (RectTransform)t.transform;
            trt.offsetMin = new Vector2(6f, 2f);
            trt.offsetMax = new Vector2(-6f, -2f);
            return b;
        }

        public static Image Disc(Transform parent, string name, Vector2 anchor, Vector2 pos, float diameter, Color color)
        {
            var go = new GameObject(name, typeof(RectTransform), typeof(Image));
            var rt = (RectTransform)go.transform;
            rt.SetParent(parent, false);
            rt.anchorMin = rt.anchorMax = rt.pivot = anchor;
            rt.anchoredPosition = pos;
            rt.sizeDelta = new Vector2(diameter, diameter);
            var img = go.GetComponent<Image>();
            img.sprite = Circle;
            img.color = color;
            img.raycastTarget = false;
            return img;
        }
    }
}
