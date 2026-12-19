using System.Collections;
using UnityEngine;
using UnityEngine.Events;

namespace Aquaphobia
{
    public enum InteractionType
    {
        Generic,
        Door,
        DepthInfo,
        PoolSteps
    }

    /// <summary>
    /// One reusable interactable. Put it on a prefab root, add a collider on the object (or a child), pick a type.
    ///  - Door:      sliding door, opens and closes slowly.
    ///  - DepthInfo: shows the current shallow/deep depth, water level and wading limit.
    ///  - PoolSteps: on the deck it unlocks/locks the steps (the only way into the water). In the water it lets the
    ///               participant climb out (smooth, short, started by their own button press).
    ///  - Generic:   shows infoMessage and raises onInteract.
    /// </summary>
    /// <summary>Lets a component on a Generic interactable supply its own prompt and action (e.g. the float).</summary>
    public interface IInteractionHandler
    {
        string GetPrompt(PlayerController player);
        void Interact(PlayerController player);
    }

    public class Interactable : MonoBehaviour
    {
        public InteractionType type = InteractionType.Generic;
        public string promptText = "Interact";
        [TextArea] public string infoMessage = "";
        public UnityEvent onInteract;

        [Header("Door")]
        public Transform doorLeaf;
        public Vector3 openOffset = new Vector3(2.4f, 0f, 0f);
        public float doorSeconds = 1.6f;
        public string openPrompt = "Open the door";
        public string closePrompt = "Close the door";

        [Header("Pool steps")]
        public WaterSurfaceTrigger waterTrigger;
        [Tooltip("Where 'climb out' carries the participant (on the deck at the top of the steps).")]
        public Transform exitPoint;

        bool isOpen, moving;
        Vector3 closedLocalPos;

        void Start()
        {
            if (doorLeaf != null) closedLocalPos = doorLeaf.localPosition;
            if (type == InteractionType.PoolSteps && waterTrigger == null)
                waterTrigger = FindAnyObjectByType<WaterSurfaceTrigger>();
        }

        public string GetPrompt(PlayerController player)
        {
            switch (type)
            {
                case InteractionType.Door:
                    if (moving) return null;
                    return isOpen ? closePrompt : openPrompt;
                case InteractionType.DepthInfo:
                    return "Read the depth information";
                case InteractionType.PoolSteps:
                    if (waterTrigger == null) return null;
                    if (player.InWater) return "Hold to climb out of the pool";
                    if (waterTrigger.EntryLockedByConfig) return "Pool steps (water entry is off)";
                    // entry is automatic: standing at the top of the steps, facing the water, opens them
                    return null;
                default:
                    var handler = GetComponent<IInteractionHandler>();
                    return handler != null ? handler.GetPrompt(player) : promptText;
            }
        }

        public void Interact(PlayerController player)
        {
            switch (type)
            {
                case InteractionType.Door: ToggleDoor(player); break;
                case InteractionType.DepthInfo: ShowDepthInfo(); break;
                case InteractionType.PoolSteps: InteractSteps(player); break;
                default:
                    var handler = GetComponent<IInteractionHandler>();
                    if (handler != null) { handler.Interact(player); break; }
                    if (!string.IsNullOrEmpty(infoMessage) && UIManager.Instance != null)
                        UIManager.Instance.ShowToast(infoMessage, 7f);
                    break;
            }
            onInteract?.Invoke();
        }

        // ------------------------------------------------------------------ door

        void ToggleDoor(PlayerController player)
        {
            if (doorLeaf == null || moving) return;
            if (isOpen && Vector3.Distance(player.FeetPosition, transform.position) < 1.4f)
            {
                if (UIManager.Instance != null) UIManager.Instance.ShowToast("Step away from the doorway before closing it.", 3f);
                return;
            }
            StartCoroutine(MoveDoor(!isOpen));
        }

        IEnumerator MoveDoor(bool open)
        {
            moving = true;
            Vector3 from = doorLeaf.localPosition;
            Vector3 to = open ? closedLocalPos + openOffset : closedLocalPos;
            float t = 0f;
            while (t < 1f)
            {
                t += Time.deltaTime / Mathf.Max(0.3f, doorSeconds);
                doorLeaf.localPosition = Vector3.Lerp(from, to, Mathf.SmoothStep(0f, 1f, t));
                yield return null;
            }
            isOpen = open;
            moving = false;
        }

        // ------------------------------------------------------------------ depth information

        void ShowDepthInfo()
        {
            var water = WaterController.Instance;
            var cfg = ExposureConfiguration.Active;
            if (water == null || UIManager.Instance == null) return;
            string msg =
                "POOL DEPTH\n" +
                $"Shallow end: {WaterController.FormatDepth(water.ShallowEndDepth)}\n" +
                $"Deep end: {WaterController.FormatDepth(water.DeepEndDepth)}\n" +
                $"The water surface is {Mathf.Abs(water.SurfaceY - water.rimY) * 100f:0} cm below the pool edge.";
            if (cfg != null && cfg.WaterEntryEffectivelyAllowed)
                msg += $"\nIn this scenario you can wade up to {WaterController.FormatDepth(cfg.maxWadingDepth)}.";
            UIManager.Instance.ShowToast(msg, 10f);
        }

        // ------------------------------------------------------------------ pool steps

        void InteractSteps(PlayerController player)
        {
            if (waterTrigger == null || UIManager.Instance == null) return;

            if (player.InWater)
            {
                Vector3 target = exitPoint != null ? exitPoint.position : player.FeetPosition + Vector3.up * 0.3f;
                UIManager.Instance.ShowToast("Climbing out. You can look around freely.", 3f);
                player.GuidedMoveTo(target, 2.2f);
                return;
            }

            // Entry is automatic (see WaterSurfaceTrigger): standing at the top of the steps opens them.
            // E on the steps does nothing here, so the gate can never be opened by a key press.
        }
    }
}