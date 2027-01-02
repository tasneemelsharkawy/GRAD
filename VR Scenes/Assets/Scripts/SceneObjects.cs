using System;
using System.Collections.Generic;
using UnityEngine;

namespace Aquaphobia
{
    /// <summary>
    /// The things in the indoor pool that can be taken away, brought back, recoloured, resized or added while the
    /// session runs (catalog keys with a dot, such as "water.visible"; GRAD Backend/src/scenes/objects.ts).
    /// The state is a dictionary of what differs from the scene as it was built, so applying it twice changes nothing.
    /// Physics never depends on it: the patient's limits at the pool edge stay when the water is hidden.
    /// </summary>
    public class SceneObjects
    {
        public const string WaterVisible = "water.visible";

        static readonly string[] Colors =
            { "ORIGINAL", "WHITE", "GREY", "BLACK", "RED", "ORANGE", "YELLOW", "GREEN", "TURQUOISE", "BLUE", "PURPLE", "PINK", "BROWN", "BEIGE" };
        static readonly string[] Deck = { "NEAR_PATIENT", "LEFT_SIDE", "RIGHT_SIDE", "FAR_END" };
        static readonly string[] DeckOrWater = { "NEAR_PATIENT", "LEFT_SIDE", "RIGHT_SIDE", "FAR_END", "ON_WATER" };

        static readonly string[] Places = { "ORIGINAL", "NEAR_PATIENT", "LEFT_SIDE", "RIGHT_SIDE", "FAR_END" };

        // ------------------------------------------------------------------ what there is

        /// <summary>Key and its allowed values: null = shown or not, "size", "count", or a list of options (the first is the default).</summary>
        static readonly Dictionary<string, object> Known = new Dictionary<string, object>
        {
            { "water.visible", null }, { "water.color", Colors },
            { "walls.color", Colors }, { "ceiling.color", Colors }, { "floor.color", Colors }, { "lights.color", Colors },
            { "loungers.visible", null }, { "loungers.color", Colors }, { "loungers.size", "size" }, { "loungers.place", Places },
            { "plants.visible", null }, { "plants.size", "size" }, { "plants.place", Places }, { "palms.visible", null },
            { "lifebuoys.visible", null }, { "ladders.visible", null }, { "handrails.visible", null }, { "divingBoard.visible", null },
            { "flags.visible", null }, { "signs.visible", null }, { "lines.visible", null },
            { "lifeguardChair.count", "count" }, { "lifeguardChair.place", Deck },
            { "bench.count", "count" }, { "bench.place", Deck },
            { "beachBall.count", "count" }, { "beachBall.place", DeckOrWater },
            { "extraPlants.count", "count" }, { "extraPlants.place", Deck },
            { "extraLoungers.count", "count" }, { "extraLoungers.place", Deck },
            { "extraLifebuoys.count", "count" }, { "extraLifebuoys.place", DeckOrWater },
        };

        /// <summary>Thing -> the object it sits under, and how its parts' names begin.</summary>
        static readonly Dictionary<string, (string parent, string[] names)> Parts = new Dictionary<string, (string, string[])>
        {
            { "walls", ("PoolHall", new[] { "Wall" }) },
            { "ceiling", ("PoolHall", new[] { "Ceiling" }) },
            { "floor", ("PoolHall", new[] { "Deck" }) },
            { "loungers", ("PoolDressing", new[] { "Lounger" }) },
            { "plants", ("PoolDressing", new[] { "PottedPalm" }) },
            { "palms", ("PoolDressing", new[] { "Palm" }) },   // also the bushes outside ("PalmBush")
            { "lifebuoys", ("PoolDressing", new[] { "lifebuoy" }) },
            { "ladders", ("PoolDressing", new[] { "PoolLadder" }) },
            { "handrails", ("PoolDressing", new[] { "Handrail" }) },
            { "divingBoard", ("PoolDressing", new[] { "DivingBoard" }) },
            { "flags", ("AquaticCenter", new[] { "Bunting" }) },
            { "signs", ("Pool", new[] { "DepthPost", "DepthSign", "Text" }) },
            { "lines", ("Pool", new[] { "PoolLane", "DepthStripe" }) },
        };

        /// <summary>Only the indoor pool has these for now.</summary>
        public static bool Available => AquaphobiaSite.Current == null || AquaphobiaSite.Current.slug == AquaphobiaEnvironment.Slug;
        public static bool Knows(string key) => Available && Known.ContainsKey(key);

        static object Default(string key)
        {
            var kind = Known[key];
            return kind == null ? true : kind is string[] options ? options[0] : (string)kind == "size" ? 100.0 : (object)0.0;
        }

        /// <summary>An error the therapist can read, or null.</summary>
        public static string Check(string key, object v)
        {
            var kind = Known[key];
            if (kind == null) return v is bool ? null : $"\"{key}\" must be on or off.";
            if (kind is string[] options)
                return v is string s && Array.IndexOf(options, s) >= 0 ? null : $"\"{key}\" must be one of: {string.Join(", ", options)}.";
            bool isSize = (string)kind == "size";
            double min = isSize ? 50 : 0, max = isSize ? 200 : 4;
            if (!(v is double d) || double.IsNaN(d) || d < min || d > max) return $"\"{key}\" must be a number between {min} and {max}.";
            return isSize || Math.Abs(d - Math.Round(d)) < 1e-6 ? null : $"\"{key}\" must be a whole number.";
        }

        // ------------------------------------------------------------------ state

        static object Get(Dictionary<string, object> state, string key) => state.TryGetValue(key, out object v) ? v : Default(key);

        public static void Set(Dictionary<string, object> state, string key, object value)
        {
            if (value.Equals(Default(key))) state.Remove(key);
            else state[key] = value;
        }

        public static void Fill(Dictionary<string, object> state, Dictionary<string, object> config)
        {
            foreach (var key in Known.Keys) config[key] = Get(state, key);
        }

        public static bool WaterGone(Dictionary<string, object> state) => state.ContainsKey(WaterVisible);

        /// <summary>
        /// Anything new counts as raising, because nobody can judge it beforehand; only going back to the scene as built and
        /// taking the water away don't. Filling the pool again does raise.
        /// </summary>
        public static bool Raises(Dictionary<string, object> from, Dictionary<string, object> to)
        {
            if (WaterGone(from) && !WaterGone(to)) return true;
            foreach (var kv in to)
                if (kv.Key != WaterVisible && !kv.Value.Equals(Get(from, kv.Key))) return true;
            return false;
        }

        /// <summary>The calm state: colours go back to normal, and so does what the patient could hold on to. Water that is gone stays gone.</summary>
        public static void Calm(Dictionary<string, object> state)
        {
            foreach (var key in new List<string>(state.Keys))
                if (key.EndsWith(".color") || key == "lifebuoys.visible" || key == "ladders.visible" || key == "handrails.visible") state.Remove(key);
        }

        // ------------------------------------------------------------------ the scene

        class Part { public Transform transform; public Vector3 scale, position; public Quaternion rotation; public bool active; public Renderer[] renderers; }
        Dictionary<string, List<Part>> parts;
        readonly Dictionary<Light, Color> lamps = new Dictionary<Light, Color>();
        readonly Dictionary<string, GameObject> added = new Dictionary<string, GameObject>();
        readonly Dictionary<string, string> addedAs = new Dictionary<string, string>();
        static readonly int BaseColor = Shader.PropertyToID("_BaseColor");
        static Material plain;

        public void Apply(Dictionary<string, object> state)
        {
            var water = WaterController.Instance;
            if (parts == null)
            {
                if (state.Count == 0) return;   // nothing was ever changed: leave the scene alone
                Find();
            }

            foreach (var group in parts)
            {
                bool show = !Known.ContainsKey(group.Key + ".visible") || (bool)Get(state, group.Key + ".visible");
                float scale = Known.ContainsKey(group.Key + ".size") ? (float)(double)Get(state, group.Key + ".size") / 100f : 1f;
                Color? tint = Known.ContainsKey(group.Key + ".color") ? ColorOf((string)Get(state, group.Key + ".color")) : null;
                string place = Known.ContainsKey(group.Key + ".place") ? (string)Get(state, group.Key + ".place") : "ORIGINAL";
                for (int i = 0; i < group.Value.Count; i++)
                {
                    var part = group.Value[i];
                    if (part.transform == null) continue;
                    Vector3 position = part.position;
                    Quaternion rotation = part.rotation;
                    if (place != "ORIGINAL") Row(place, i, group.Value.Count, ref position, ref rotation);
                    part.transform.SetPositionAndRotation(position, rotation);
                    part.transform.gameObject.SetActive(part.active && show);
                    part.transform.localScale = part.scale * scale;
                    if (!Known.ContainsKey(group.Key + ".color")) continue;
                    foreach (var r in part.renderers) if (r != null) Paint(r, tint);
                }
            }

            if (water != null)
            {
                water.Hidden = WaterGone(state);
                water.Tint = ColorOf((string)Get(state, "water.color"));
            }

            Color? light = ColorOf((string)Get(state, "lights.color"));
            // Strong colours are mixed with white, so that faces and edges stay visible.
            Color lamp = light.HasValue ? Color.Lerp(light.Value, Color.white, 0.25f) : Color.white;
            foreach (var l in lamps) if (l.Key != null) l.Key.color = light.HasValue ? lamp : l.Value;
            if (light.HasValue) RenderSettings.ambientLight *= lamp;   // EnvironmentManager has just set it afresh

            foreach (var key in Known.Keys)
                if (key.EndsWith(".count")) Add(key.Substring(0, key.Length - 6), (int)Math.Round((double)Get(state, key)), (string)Get(state, key.Replace(".count", ".place")), state);
        }

        void Find()
        {
            parts = new Dictionary<string, List<Part>>();
            foreach (var name in Parts.Keys) parts[name] = new List<Part>();
            var scene = EnvironmentManager.Instance != null ? EnvironmentManager.Instance.gameObject.scene : UnityEngine.SceneManagement.SceneManager.GetActiveScene();
            foreach (var root in scene.GetRootGameObjects())
                foreach (var t in root.GetComponentsInChildren<Transform>(true))
                {
                    if (t.parent == null) continue;
                    foreach (var p in Parts)
                    {
                        if (t.parent.name != p.Value.parent || !Array.Exists(p.Value.names, n => t.name.StartsWith(n, StringComparison.Ordinal))) continue;
                        parts[p.Key].Add(new Part { transform = t, scale = t.localScale, position = t.position, rotation = t.rotation, active = t.gameObject.activeSelf, renderers = t.GetComponentsInChildren<Renderer>(true) });
                    }
                    if (t.parent.name == "Lights" && t.name.StartsWith("Hall", StringComparison.Ordinal))
                        foreach (var l in t.GetComponentsInChildren<Light>(true)) lamps[l] = l.color;
                }
        }

        /// <summary>Where the things of a group stand when they were moved together. They were built facing the pool from its left side.</summary>
        static void Row(string place, int i, int count, ref Vector3 at, ref Quaternion turn)
        {
            var w = WaterController.Instance;
            if (w == null) return;
            float along = (i + 0.5f) / count, yaw = 0f, y = at.y;
            float z = Mathf.Lerp(w.poolMinXZ.y, w.poolMaxXZ.y, along), x = Mathf.Lerp(w.poolMinXZ.x, w.poolMaxXZ.x, along);
            switch (place)
            {
                case "LEFT_SIDE": at = new Vector3(w.poolMinXZ.x - 2f, y, z); break;
                case "RIGHT_SIDE": at = new Vector3(w.poolMaxXZ.x + 2f, y, z); yaw = 180f; break;
                case "FAR_END": at = new Vector3(x, y, w.poolMaxXZ.y + 3f); yaw = 90f; break;
                // Both sides of the way to the water, which stays free.
                case "NEAR_PATIENT": at = new Vector3(x + Mathf.Sign(along - 0.5f) * 2f, y, w.poolMinXZ.y - 2.5f); yaw = -90f; break;
            }
            turn = Quaternion.Euler(0f, yaw, 0f) * turn;
        }

        static Color? ColorOf(string name)
        {
            switch (name)
            {
                case "WHITE": return new Color(0.95f, 0.95f, 0.95f);
                case "GREY": return new Color(0.45f, 0.45f, 0.45f);
                case "BLACK": return new Color(0.03f, 0.03f, 0.03f);
                case "RED": return new Color(0.75f, 0.08f, 0.07f);
                case "ORANGE": return new Color(0.95f, 0.42f, 0.08f);
                case "YELLOW": return new Color(0.95f, 0.80f, 0.15f);
                case "GREEN": return new Color(0.15f, 0.55f, 0.20f);
                case "TURQUOISE": return new Color(0.10f, 0.70f, 0.70f);
                case "BLUE": return new Color(0.12f, 0.30f, 0.80f);
                case "PURPLE": return new Color(0.42f, 0.18f, 0.65f);
                case "PINK": return new Color(0.95f, 0.50f, 0.68f);
                case "BROWN": return new Color(0.36f, 0.21f, 0.11f);
                case "BEIGE": return new Color(0.85f, 0.76f, 0.60f);
                default: return null;   // ORIGINAL
            }
        }

        static void Paint(Renderer r, Color? tint)
        {
            if (!tint.HasValue) { r.SetPropertyBlock(null); return; }
            var block = new MaterialPropertyBlock();
            block.SetColor(BaseColor, tint.Value);
            r.SetPropertyBlock(block);
        }

        // ------------------------------------------------------------------ things that are added

        void Add(string name, int count, string place, Dictionary<string, object> state)
        {
            string wanted = count == 0 ? "" : count + place + (place == "ON_WATER" && WaterGone(state) ? "dry" : "");
            addedAs.TryGetValue(name, out string now);
            if (wanted == (now ?? "")) return;
            addedAs[name] = wanted;
            if (added.TryGetValue(name, out var old) && old != null) Discard(old);
            added.Remove(name);
            if (count == 0) return;

            var root = new GameObject("Added " + name);
            added[name] = root;
            int lane = Array.IndexOf(AddedOrder, name);
            for (int i = 0; i < count; i++)
            {
                var thing = Make(name);
                if (thing == null) continue;
                thing.transform.SetParent(root.transform, false);
                Spot(place, i, lane, WaterGone(state), out Vector3 at, out float yaw);
                thing.transform.SetPositionAndRotation(at + Vector3.up * (name == "beachBall" ? (place == "ON_WATER" && !WaterGone(state) ? 0.08f : 0.2f) : name == "extraLifebuoys" ? 0.06f : 0f),
                    Quaternion.Euler(name == "extraLifebuoys" ? -90f : 0f, yaw, 0f));
                // Nothing that is added can block or trap the patient.
                foreach (var c in thing.GetComponentsInChildren<Collider>(true)) Discard(c);
            }
        }

        static readonly string[] AddedOrder = { "beachBall", "extraLifebuoys", "bench", "extraLoungers", "extraPlants", "lifeguardChair" };

        /// <summary>Different things never stand on the same spot: each kind has its own row.</summary>
        static void Spot(string place, int i, int lane, bool dry, out Vector3 at, out float yaw)
        {
            var w = WaterController.Instance;
            Vector2 min = w != null ? w.poolMinXZ : new Vector2(-12f, 0f), max = w != null ? w.poolMaxXZ : new Vector2(12f, 30f);
            float y = w != null ? w.rimY : 0f, middle = (min.x + max.x) / 2f;
            int side = i % 2 == 0 ? 1 : -1, pair = i / 2;
            switch (place)
            {
                case "LEFT_SIDE": at = new Vector3(min.x - 1f - lane % 3 * 0.9f, y, min.y + 2f + i * 2.4f + lane / 3 * 1.2f); yaw = 90f; break;
                case "RIGHT_SIDE": at = new Vector3(max.x + 1f + lane % 3 * 0.9f, y, min.y + 2f + i * 2.4f + lane / 3 * 1.2f); yaw = -90f; break;
                case "FAR_END": at = new Vector3(middle - 4.5f + i * 3f + lane % 2 * 1.5f, y, max.y + 1.2f + lane / 2 * 1.1f); yaw = 180f; break;
                case "ON_WATER":
                    at = new Vector3(middle + side * (1.2f + pair * 1.6f + lane * 0.7f), 0f, min.y + 2.5f + pair * 1.5f + lane);
                    at.y = w == null ? y : dry ? w.GetFloorProfileY(at.z) : w.SurfaceY;
                    yaw = i * 40f;
                    break;
                // In view, beside the way to the water and never on it.
                default: at = new Vector3(middle + side * (2f + pair * 1.5f + lane * 0.35f), y, min.y - 2.6f + lane % 3 * 0.9f); yaw = side * -35f; break;
            }
        }

        GameObject Make(string name)
        {
            switch (name)
            {
                case "extraPlants": return Copy("plants");
                case "extraLoungers": return Copy("loungers");
                case "extraLifebuoys": return Copy("lifebuoys");
                case "bench":
                {
                    var b = new GameObject("Bench");
                    Shape(b, PrimitiveType.Cube, new Vector3(0f, 0.45f, 0f), new Vector3(1.8f, 0.06f, 0.5f), "BROWN");
                    foreach (float x in new[] { -0.7f, 0.7f }) Shape(b, PrimitiveType.Cube, new Vector3(x, 0.21f, 0f), new Vector3(0.05f, 0.42f, 0.4f), "GREY");
                    return b;
                }
                case "lifeguardChair":
                {
                    var c = new GameObject("LifeguardChair");
                    foreach (float x in new[] { -0.4f, 0.4f })
                        foreach (float z in new[] { -0.4f, 0.4f }) Shape(c, PrimitiveType.Cube, new Vector3(x, 0.8f, z), new Vector3(0.07f, 1.6f, 0.07f), "WHITE");
                    Shape(c, PrimitiveType.Cube, new Vector3(0f, 1.63f, 0f), new Vector3(1f, 0.06f, 1f), "WHITE");
                    Shape(c, PrimitiveType.Cube, new Vector3(0f, 2f, 0.05f), new Vector3(0.5f, 0.08f, 0.45f), "RED");
                    Shape(c, PrimitiveType.Cube, new Vector3(0f, 2.4f, -0.2f), new Vector3(0.5f, 0.7f, 0.06f), "RED");
                    for (int step = 1; step < 5; step++) Shape(c, PrimitiveType.Cube, new Vector3(0f, step * 0.33f, 0.42f), new Vector3(0.8f, 0.04f, 0.05f), "WHITE");
                    return c;
                }
                case "beachBall":
                {
                    var ball = new GameObject("BeachBall");
                    Shape(ball, PrimitiveType.Sphere, Vector3.zero, Vector3.one * 0.4f, "YELLOW");
                    Shape(ball, PrimitiveType.Cylinder, Vector3.zero, new Vector3(0.405f, 0.035f, 0.405f), "RED");
                    return ball;
                }
            }
            return null;
        }

        GameObject Copy(string group)
        {
            if (parts[group].Count == 0 || parts[group][0].transform == null) return null;
            var original = parts[group][0];
            var copy = UnityEngine.Object.Instantiate(original.transform.gameObject);
            copy.SetActive(true);
            copy.transform.localScale = original.scale;
            foreach (var r in copy.GetComponentsInChildren<Renderer>(true)) r.SetPropertyBlock(null);
            return copy;
        }

        void Shape(GameObject parent, PrimitiveType type, Vector3 at, Vector3 scale, string color)
        {
            var go = GameObject.CreatePrimitive(type);
            go.transform.SetParent(parent.transform, false);
            go.transform.localPosition = at;
            go.transform.localScale = scale;
            var r = go.GetComponent<Renderer>();
            if (plain == null)
            {
                // A material of the scene, so that its shader is certainly in the build; without its picture.
                var source = parts["walls"].Count > 0 ? parts["walls"][0].renderers[0].sharedMaterial : r.sharedMaterial;
                plain = new Material(source) { name = "Plain", mainTexture = null };
                if (plain.HasProperty("_BumpMap")) { plain.SetTexture("_BumpMap", null); plain.DisableKeyword("_NORMALMAP"); }
            }
            r.sharedMaterial = plain;
            Paint(r, ColorOf(color));
        }

        static void Discard(UnityEngine.Object o)
        {
            if (Application.isPlaying) UnityEngine.Object.Destroy(o); else UnityEngine.Object.DestroyImmediate(o);
        }
    }
}
