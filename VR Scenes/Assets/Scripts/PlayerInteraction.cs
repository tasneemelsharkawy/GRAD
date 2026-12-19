using UnityEngine;

namespace Aquaphobia
{
    /// <summary>
    /// Looks along the camera ray for an Interactable, shows its prompt, and triggers it on E.
    /// Safety barriers and the water volume sit on the "Ignore Raycast" layer, so they never block this ray.
    /// </summary>
    [RequireComponent(typeof(PlayerController))]
    public class PlayerInteraction : MonoBehaviour
    {
        public Camera playerCamera;
        public float interactDistance = 2.8f;

        public Interactable Current { get; private set; }

        PlayerController player;
        Interactable poolSteps;
        string lastPrompt;
        float climbHold;
        const float ClimbHoldSeconds = 0.8f;

        void Awake()
        {
            player = GetComponent<PlayerController>();
            if (playerCamera == null) playerCamera = GetComponentInChildren<Camera>();
            foreach (var interactable in FindObjectsByType<Interactable>())
            {
                if (interactable.type == InteractionType.PoolSteps)
                {
                    poolSteps = interactable;
                    break;
                }
            }
        }

        void Update()
        {
            if (!player.ControlEnabled || playerCamera == null)
            {
                SetCurrent(null);
                return;
            }

            // while a new stage is being offered, E / the trigger only answers that invitation
            var env = AquaphobiaEnvironment.Instance;
            if (env != null && (env.InvitationPending || env.InviteAnsweredFrame == Time.frameCount))
            {
                climbHold = 0f;
                SetCurrent(null);
                return;
            }

            if (player.InWater && poolSteps != null && !string.IsNullOrEmpty(poolSteps.GetPrompt(player)))
            {
                SetCurrent(poolSteps);
                // held, not tapped, so a stray press never takes the patient out of the water
                climbHold = GameInput.InteractHeld ? climbHold + Time.unscaledDeltaTime : 0f;
                if (climbHold >= ClimbHoldSeconds) { climbHold = 0f; poolSteps.Interact(player); }
                return;
            }
            climbHold = 0f;

            Interactable found = null;
            Ray ray = new Ray(playerCamera.transform.position, playerCamera.transform.forward);
            if (Physics.Raycast(ray, out RaycastHit hit, interactDistance, Physics.DefaultRaycastLayers, QueryTriggerInteraction.Collide))
            {
                var candidate = hit.collider.GetComponentInParent<Interactable>();
                if (candidate != null && !string.IsNullOrEmpty(candidate.GetPrompt(player))) found = candidate;
            }
            SetCurrent(found);

            if (Current != null && GameInput.InteractPressed)
                Current.Interact(player);
        }

        void SetCurrent(Interactable i)
        {
            Current = i;
            string prompt = i != null ? "[E]  " + i.GetPrompt(player) : null;
            if (prompt != lastPrompt)
            {
                lastPrompt = prompt;
                if (UIManager.Instance != null) UIManager.Instance.SetPrompt(prompt);
            }
        }

        void OnDisable()
        {
            if (UIManager.Instance != null) UIManager.Instance.SetPrompt(null);
        }
    }
}
