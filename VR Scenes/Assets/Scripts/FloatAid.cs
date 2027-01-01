using System.Collections.Generic;
using MindScene;
using UnityEngine;

namespace Aquaphobia
{
    /// <summary>
    /// The swimming float (kickboard) for the deep-water stages (research brief 6.1 and 6.3: "hold a virtual float").
    /// It lies on the deck beside the steps while "Deep water with a float" is on. The patient takes it by looking at
    /// it and pressing E / the trigger. While holding it they can move into the deep end, where they float with the
    /// head above the water (PlayerController.FloatSupport); they cannot sink or dive.
    /// The float cannot be put down in deep water: it is returned automatically once the patient can stand or
    /// leaves the water, or with E on the deck.
    /// </summary>
    public class FloatAid : MonoBehaviour, IInteractionHandler
    {
        public bool Held { get; private set; }

        AquaphobiaEnvironment env;
        PlayerController player;
        PlayerInteraction interaction;
        GameObject board;
        Collider boardCollider;
        Vector3 restPosition;
        Quaternion restRotation;
        int grabFrame = -1;
        bool wasInWater, closedNoticeShown;

        void Start()
        {
            env = GetComponent<AquaphobiaEnvironment>();
            player = EnvironmentManager.Instance != null && EnvironmentManager.Instance.player != null
                ? EnvironmentManager.Instance.player : FindAnyObjectByType<PlayerController>();
            interaction = FindAnyObjectByType<PlayerInteraction>();
            BuildBoard();
            if (env != null) env.SettingsChanged += Refresh;
            Refresh();
        }

        void OnDestroy()
        {
            if (env != null) env.SettingsChanged -= Refresh;
        }

        void BuildBoard()
        {
            board = new GameObject("Float (kickboard)");
            var body = GameObject.CreatePrimitive(PrimitiveType.Cube);
            body.name = "Board";
            body.transform.SetParent(board.transform, false);
            body.transform.localScale = new Vector3(0.42f, 0.045f, 0.6f);
            var nose = GameObject.CreatePrimitive(PrimitiveType.Cylinder);
            nose.name = "RoundedEnd";
            Destroy(nose.GetComponent<Collider>());
            nose.transform.SetParent(board.transform, false);
            nose.transform.localPosition = new Vector3(0f, 0f, 0.3f);
            nose.transform.localScale = new Vector3(0.42f, 0.0225f, 0.42f);

            var shader = Shader.Find("Universal Render Pipeline/Lit");
            if (shader == null) shader = Shader.Find("Standard");
            var mat = new Material(shader) { name = "FloatFoam" };
            var color = new Color(0.98f, 0.55f, 0.12f);
            if (mat.HasProperty("_BaseColor")) mat.SetColor("_BaseColor", color);
            mat.color = color;
            if (mat.HasProperty("_Smoothness")) mat.SetFloat("_Smoothness", 0.25f);
            body.GetComponent<Renderer>().sharedMaterial = mat;
            nose.GetComponent<Renderer>().sharedMaterial = mat;

            boardCollider = body.GetComponent<Collider>();
            boardCollider.isTrigger = true;   // never blocks walking
            var interactable = body.AddComponent<Interactable>();
            interactable.type = InteractionType.Generic;
            body.AddComponent<FloatAidLink>().owner = this;

            // on the deck beside the top of the steps, along the pool edge
            Vector3 steps = env != null ? env.StepsPosition() : Vector3.zero;
            var water = WaterController.Instance;
            float rim = water != null ? water.rimY : 0f;
            float edgeX = water != null ? water.poolMinXZ.x : steps.x + 0.5f;
            restPosition = new Vector3(edgeX - 0.75f, rim + 0.03f, steps.z - 1.2f);
            restRotation = Quaternion.Euler(0f, 0f, 0f);
            var site = AquaphobiaSite.Current;
            if (site != null)
            {
                restPosition = site.floatRestPosition;
                restPosition.y = AquaphobiaSite.GroundY(restPosition, restPosition.y) + 0.03f;
                restRotation = Quaternion.Euler(site.floatRestEuler);
            }
            board.transform.SetPositionAndRotation(restPosition, restRotation);
        }

        bool Allowed => env != null && env.Settings.deepWaterFloat;

        void Refresh()
        {
            if (board == null) return;
            if (!Allowed && !Held) board.SetActive(false);
            else board.SetActive(true);
            if (!Allowed && Held) closedNoticeShown = false;
        }

        // ------------------------------------------------------------------ interaction

        public string GetPrompt(PlayerController p)
        {
            if (!Allowed || Held) return null;
            return "Take the float";
        }

        public void Interact(PlayerController p)
        {
            if (!Allowed || Held) return;
            Held = true;
            grabFrame = Time.frameCount;
            boardCollider.enabled = false;
            closedNoticeShown = false;
            Haptics.Pulse(0.35f, 0.12f);
            UIManager.Instance?.ShowToast("You are holding the float. With it you can go into the deep water if you want to: " +
                                          "your head stays above the surface. Press E on the deck to put it down.", 8f);
            Telemetry.Send("patient.interaction", new Dictionary<string, object> { { "kind", "held_float" }, { "stage", env.CurrentStageId } });
        }

        void Release(string why)
        {
            if (!Held) return;
            Held = false;
            if (player != null) player.FloatSupport = false;
            board.transform.SetPositionAndRotation(restPosition, restRotation);
            boardCollider.enabled = true;
            if (!Allowed) board.SetActive(false);
            Telemetry.Send("patient.interaction", new Dictionary<string, object>
            {
                { "kind", "released_float" }, { "reason", why }, { "stage", env != null ? env.CurrentStageId : 0 }
            });
        }

        // ------------------------------------------------------------------ per frame

        void LateUpdate()
        {
            if (!Held || player == null) return;
            var cfg = ExposureConfiguration.Active;
            bool inWater = player.InWater;
            float cap = cfg != null && cfg.WaterEntryEffectivelyAllowed ? cfg.maxWadingDepth : 0f;
            bool canStand = !player.IsFloating && player.CurrentDepth <= cap + 0.05f;

            player.FloatSupport = Allowed;

            // the therapist closed the deep water while the patient floats: they keep the float until they can stand
            if (!Allowed)
            {
                if (!inWater || canStand) { Release("deep water closed"); return; }
                if (!closedNoticeShown)
                {
                    closedNoticeShown = true;
                    UIManager.Instance?.ShowToast("Your therapist has closed the deep water. Move back toward the steps; " +
                                                  "you keep the float until you can stand.", 8f);
                }
            }

            if (wasInWater && !inWater) { wasInWater = false; Release("left the water"); UIManager.Instance?.ShowToast("The float is back by the steps.", 3f); return; }
            wasInWater = inWater;

            if (!inWater && GameInput.InteractPressed && Time.frameCount != grabFrame && (interaction == null || interaction.Current == null))
            {
                Release("put down");
                return;
            }

            // carried in front of the chest; on the surface while floating
            Vector3 fwd = player.playerCamera != null ? Vector3.ProjectOnPlane(player.playerCamera.transform.forward, Vector3.up) : player.transform.forward;
            if (fwd.sqrMagnitude < 0.01f) fwd = player.transform.forward;
            fwd.Normalize();
            Vector3 eye = player.playerCamera != null ? player.playerCamera.transform.position : player.EyePosition;
            Vector3 pos = eye + fwd * 0.42f + Vector3.down * 0.5f;
            var water = WaterController.Instance;
            if (water != null && inWater) pos.y = Mathf.Max(pos.y, water.SurfaceY + 0.01f);
            board.transform.position = Vector3.Lerp(board.transform.position, pos, 1f - Mathf.Exp(-12f * Time.deltaTime));
            board.transform.rotation = Quaternion.Slerp(board.transform.rotation, Quaternion.LookRotation(fwd, Vector3.up), 1f - Mathf.Exp(-10f * Time.deltaTime));
        }
    }

    /// <summary>Points the float's interactable child back to its owner (Interactable looks on its own object).</summary>
    public class FloatAidLink : MonoBehaviour, IInteractionHandler
    {
        public FloatAid owner;
        public string GetPrompt(PlayerController player) => owner != null ? owner.GetPrompt(player) : null;
        public void Interact(PlayerController player) { if (owner != null) owner.Interact(player); }
    }
}
