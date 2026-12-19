using System;
using UnityEngine;

namespace Aquaphobia
{
    /// <summary>
    /// Defines the pool's water VOLUME (a trigger box from the pool floor up to the live surface height) and
    /// reports when the player enters or leaves it. It also owns the steps gate: an invisible collider that keeps
    /// the participant out of the pool until the steps open.
    /// The steps open automatically: standing at the top of the steps, facing the water, for about a second.
    /// No key press is needed, and the steps lock again once the participant walks well away.
    /// Detection is polled against the volume bounds (deterministic, works with CharacterController).
    ///
    /// The player is referenced as a plain Transform, so this script does not depend on PlayerController.
    /// Assign the player's transform in the Inspector, or leave it empty to use the object tagged "Player".
    /// The transform's position is the capsule centre; feetOffset is how far below that the feet are.
    /// </summary>
    [RequireComponent(typeof(BoxCollider))]
    public class WaterSurfaceTrigger : MonoBehaviour
    {
        [Tooltip("The player's transform. Left empty, the object tagged 'Player' is used.")]
        public Transform player;
        [Tooltip("Distance from the player's transform (capsule centre) down to the feet. 0.9 for a 1.8 m capsule.")]
        public float feetOffset = 0.9f;

        [Tooltip("Invisible colliders blocking the steps while entry is locked.")]
        public Collider[] entryGateColliders;
        [Tooltip("Reference point at the top of the steps (used to open and re-lock the gate).")]
        public Transform stepsAnchor;
        public float relockDistance = 3.5f;
        public float relockDelaySeconds = 4f;

        [Header("Entry (no key press)")]
        [Tooltip("How close to the top of the steps the participant must stand to open them.")]
        public float openDistance = 1.2f;
        [Tooltip("Seconds of standing at the top of the steps, facing the water, before they open.")]
        public float openDwellSeconds = 1.0f;

        public event Action PlayerEnteredWater;
        public event Action PlayerExitedWater;
        public event Action<bool> EntryPermittedChanged;

        public bool PlayerInWater { get; private set; }
        public bool EntryPermitted { get; private set; }
        /// <summary>Set by EnvironmentManager from the therapist configuration.</summary>
        public bool EntryLockedByConfig { get; set; }
        public Bounds Volume { get; private set; }

        /// <summary>Feet position of the player, derived from the transform and feetOffset.</summary>
        Vector3 FeetPosition => player.position - Vector3.up * feetOffset;

        BoxCollider box;
        WaterController water;
        float awayTimer;
        float dwellTimer;

        void Awake()
        {
            box = GetComponent<BoxCollider>();
            box.isTrigger = true;
            gameObject.layer = 2; // Ignore Raycast so it never blocks interaction rays
        }

        void Start()
        {
            water = WaterController.Instance != null ? WaterController.Instance : FindAnyObjectByType<WaterController>();
            if (player == null)
            {
                var tagged = GameObject.FindGameObjectWithTag("Player");
                if (tagged != null) player = tagged.transform;
            }
            if (water != null) water.LevelChanged += RefitVolume;
            RefitVolume();
            ApplyGate(false);
        }

        void OnDestroy()
        {
            if (water != null) water.LevelChanged -= RefitVolume;
        }

        void RefitVolume()
        {
            if (water == null) return;
            float floor = float.MaxValue;
            foreach (var p in water.floorProfile) floor = Mathf.Min(floor, p.y);
            float top = water.SurfaceY;
            Vector3 min = new Vector3(water.poolMinXZ.x, floor, water.poolMinXZ.y);
            Vector3 max = new Vector3(water.poolMaxXZ.x, top, water.poolMaxXZ.y);
            var b = new Bounds();
            b.SetMinMax(min, max);
            Volume = b;

            // the trigger sits at world origin with identity transform (set by the scene builder)
            transform.position = Vector3.zero;
            transform.rotation = Quaternion.identity;
            box.center = b.center;
            box.size = b.size;
        }

        void Update()
        {
            if (player == null || water == null) return;

            bool inWater = water.IsPointInWater(FeetPosition + Vector3.up * 0.05f);
            if (inWater != PlayerInWater)
            {
                PlayerInWater = inWater;
                if (inWater) PlayerEnteredWater?.Invoke(); else PlayerExitedWater?.Invoke();
            }
            if (PlayerInWater && !EntryPermitted) SetEntryPermitted(true);

            // Open the steps when the participant stands at the top of them, facing the water, for a moment.
            if (!EntryPermitted && !EntryLockedByConfig && !PlayerInWater && stepsAnchor != null)
            {
                dwellTimer = IsAtStepsFacingWater() ? dwellTimer + Time.deltaTime : 0f;
                if (dwellTimer >= openDwellSeconds)
                {
                    dwellTimer = 0f;
                    SetEntryPermitted(true);
                    if (UIManager.Instance != null)
                        UIManager.Instance.ShowToast("The steps are open. Walk down when you are ready. You can turn back at any time.", 6f);
                }
            }
            else dwellTimer = 0f;

            // Re-lock the steps only when the participant is out of the water and clearly away from them.
            if (EntryPermitted && !PlayerInWater && stepsAnchor != null)
            {
                float d = Vector3.Distance(FeetPosition, stepsAnchor.position);
                if (d > relockDistance) awayTimer += Time.deltaTime; else awayTimer = 0f;
                if (awayTimer > relockDelaySeconds) { awayTimer = 0f; SetEntryPermitted(false); }
            }
            else awayTimer = 0f;
        }

        bool IsAtStepsFacingWater()
        {
            Vector3 feet = FeetPosition;
            if (Vector3.Distance(feet, stepsAnchor.position) > openDistance) return false;
            Vector3 toWater = Volume.center - feet;
            toWater.y = 0f;
            if (toWater.sqrMagnitude < 0.01f) return false;
            return Vector3.Dot(player.forward, toWater.normalized) > 0.5f;
        }

        /// <summary>Unlock or lock the steps. Returns false (with a reason) if it is not allowed right now.</summary>
        public bool TrySetEntryPermitted(bool permitted, out string reason)
        {
            reason = null;
            if (permitted && EntryLockedByConfig)
            {
                reason = "Water entry is switched off for this scenario.";
                return false;
            }
            if (!permitted && PlayerInWater)
            {
                reason = "The steps stay open while you are in the water.";
                return false;
            }
            SetEntryPermitted(permitted);
            return true;
        }

        void SetEntryPermitted(bool permitted)
        {
            bool changed = permitted != EntryPermitted;
            EntryPermitted = permitted;
            ApplyGate(permitted);
            if (changed) EntryPermittedChanged?.Invoke(permitted);
        }

        void ApplyGate(bool open)
        {
            if (entryGateColliders == null) return;
            foreach (var c in entryGateColliders) if (c != null) c.enabled = !open;
        }

        void OnDrawGizmosSelected()
        {
            Gizmos.color = new Color(0.2f, 0.7f, 1f, 0.25f);
            Gizmos.DrawCube(Volume.center, Volume.size);
        }
    }
}