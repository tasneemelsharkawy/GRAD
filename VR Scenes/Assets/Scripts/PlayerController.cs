using System.Collections;
using UnityEngine;

namespace Aquaphobia
{
    /// <summary>
    /// First-person controller: WASD + mouse look, CharacterController collision and ground detection.
    /// Safety behaviour built in:
    ///  - movement is smoothed, no head-bob, no camera shake, the camera is never moved by the system
    ///    (only by the participant: mouse look, and the optional hold-to-lower-view key)
    ///  - the participant cannot walk deeper than the configured wading depth
    ///  - the participant cannot get closer to the water than the configured distance
    ///  - the underwater view is only available if the therapist enabled it, only while wading, and only while a
    ///    key is held; releasing the key returns the view slowly to standing height.
    /// </summary>
    [RequireComponent(typeof(CharacterController))]
    public class PlayerController : MonoBehaviour
    {
        [Header("References")]
        public Transform cameraPivot;
        public Camera playerCamera;

        [Header("Movement")]
        public float walkSpeed = 2.0f;
        public float sprintMultiplier = 1.4f;
        public float acceleration = 6f;
        public float gravity = -15f;
        [Tooltip("Speed multiplier at about waist depth (wading resistance).")]
        [Range(0.3f, 1f)] public float deepWaterSpeedFactor = 0.55f;

        [Header("Camera")]
        public float standingEyeHeight = 1.65f;
        public float minEyeHeight = 0.5f;
        [Tooltip("Metres per second the view lowers or rises when using the optional underwater view.")]
        public float submergeSpeed = 0.45f;
        public float minSubmergeDepth = 0.75f;
        public float eyeDepthBelowSurface = 0.25f;
        [Tooltip("Safety clamp: largest single-frame look rotation in degrees (prevents jumps after a hitch).")]
        public float maxLookDegreesPerFrame = 25f;
        [Tooltip("Eye height while sitting at the pool edge (exposure stages 4 and 5).")]
        public float sittingEyeHeight = 1.0f;

        [Header("VR comfort (Meta Quest)")]
        [Tooltip("Smooth locomotion speed cap in VR. Kept slow to reduce cybersickness.")]
        public float vrWalkSpeed = 1.2f;
        [Tooltip("Degrees per snap turn on the right thumbstick.")]
        public float snapTurnDegrees = 30f;
        [Tooltip("When the head leans this far past a boundary (min distance, wading limit, wall), HeadOutsideBounds is raised.")]
        public float headBoundaryTolerance = 0.25f;

        public bool ControlEnabled { get; private set; }
        public float CurrentDepth { get; private set; }
        public Vector3 FeetPosition => transform.position;
        public Vector3 EyePosition => cameraPivot != null ? cameraPivot.position : transform.position + Vector3.up * standingEyeHeight;
        public bool InWater => water != null && water.IsPointInWater(transform.position + Vector3.up * 0.05f);
        public bool IsSwimming => swimming;
        /// <summary>
        /// Set while the patient holds the float (stage 10+). It lifts the wading cap so they can move into the deep
        /// end; there they float with the head held above the water and cannot sink or dive.
        /// </summary>
        public bool FloatSupport { get; set; }
        /// <summary>Floating in deep water with the float (as opposed to free swimming in a research configuration).</summary>
        public bool IsFloating => swimming && !FreeSwimmingAllowed;
        bool FreeSwimmingAllowed => ExposureConfiguration.Active != null && ExposureConfiguration.Active.SwimmingEnabled;
        public bool IsGrounded => cc != null && cc.isGrounded;
        /// <summary>Horizontal speed in metres per second (used by the audio director for footsteps and water movement).</summary>
        public float HorizontalSpeed => horizontalVelocity.magnitude;
        /// <summary>True while a headset is rendering (head tracking replaces mouse look).</summary>
        public bool XRMode => MindScene.XRRuntime.IsActive;
        /// <summary>Sitting at the pool edge: lower eye height (set by the exposure stage, never by the system mid-walk).</summary>
        public bool SittingPose { get; private set; }
        /// <summary>VR only: the head has leaned past a limit the body may not cross. Used to dim the view.</summary>
        public bool HeadOutsideBounds { get; private set; }

        CharacterController cc;
        Vector2 xrPivotXZ;          // pivot offset that keeps the tracked head over the body capsule
        float xrHeightOffset;       // makes the virtual eye height independent of seated or standing play
        bool xrCalibrated, snapLatched;
        float xrActiveSeconds;
        WaterController water;
        float yaw, pitch, eyeHeight, verticalVelocity;
        Vector3 horizontalVelocity;
        int ignoreLookFrames;
        bool guided;
        float mouseSensitivity = 1f, invertY = 1f;

        [Header("Swimming (only when the configuration allows it)")]
        public float swimSpeed = 1.6f;
        public float swimVerticalSpeed = 0.8f;
        [Tooltip("Depth at which the participant starts swimming instead of walking.")]
        public float swimEnterDepth = 1.3f;
        [Tooltip("Depth below which the participant walks again.")]
        public float swimExitDepth = 1.0f;
        [Tooltip("While floating, the eyes rest this far below the surface.")]
        public float swimFloatBelowSurface = 0.25f;
        [Tooltip("Floating with the float: how far the eyes stay above the water surface.")]
        public float floatEyeAboveSurface = 0.32f;
        [Tooltip("Diving (top stage only): after this long under the water the patient is brought back up gently.")]
        public float maxUnderwaterSeconds = 20f;
        [Tooltip("Floating with the float: kick speed.")]
        public float floatSpeed = 0.9f;
        bool swimming;
        float underSeconds;
        bool risingToSurface, eyesUnder;

        void Awake()
        {
            cc = GetComponent<CharacterController>();
            if (cameraPivot == null && playerCamera != null) cameraPivot = playerCamera.transform.parent;
            if (playerCamera == null) playerCamera = GetComponentInChildren<Camera>();
            eyeHeight = standingEyeHeight;
            yaw = transform.eulerAngles.y;
        }

        void Start()
        {
            water = WaterController.Instance != null ? WaterController.Instance : FindAnyObjectByType<WaterController>();
            ApplySettings();
        }

        public void ApplySettings()
        {
            mouseSensitivity = PlayerPrefs.GetFloat("aq_mouse", 1f);
            invertY = PlayerPrefs.GetInt("aq_invertY", 0) == 1 ? -1f : 1f;
            if (playerCamera != null) playerCamera.fieldOfView = PlayerPrefs.GetFloat("aq_fov", 78f);
        }

        public void SetControlEnabled(bool enabledControl)
        {
            ControlEnabled = enabledControl;
            if (enabledControl) ignoreLookFrames = 3; // swallow the cursor-lock mouse spike
            if (!enabledControl) horizontalVelocity = Vector3.zero;
        }

        public void SetYaw(float degrees)
        {
            yaw = degrees;
            pitch = 0f;
            ApplyLook();
        }

        /// <summary>Sitting at the pool edge lowers the eye height slowly (same easing as the optional lower view).</summary>
        public void SetSittingPose(bool sitting)
        {
            SittingPose = sitting;
        }

        float BaseEyeHeight => SittingPose ? sittingEyeHeight : standingEyeHeight;

        /// <summary>
        /// VR: measures the current real head height so the virtual eye height is the same whether the patient
        /// sits or stands (seated mode works without extra setup). Called at session start and on emergency exit.
        /// </summary>
        public void RecalibrateXRHeight()
        {
            if (!XRMode || playerCamera == null) return;
            xrHeightOffset = standingEyeHeight - playerCamera.transform.localPosition.y;
            xrCalibrated = true;
            CentreHeadOverBody();
        }

        void CentreHeadOverBody()
        {
            if (!XRMode || playerCamera == null) { xrPivotXZ = Vector2.zero; return; }
            Vector3 cam = playerCamera.transform.localPosition;
            xrPivotXZ = new Vector2(-cam.x, -cam.z);
        }

        public void TeleportTo(Vector3 position, float yawDegrees)
        {
            cc.enabled = false;
            transform.position = position;
            cc.enabled = true;
            horizontalVelocity = Vector3.zero;
            verticalVelocity = 0f;
            eyeHeight = BaseEyeHeight;
            // in VR the real head yaw adds to the body yaw: face the requested direction with the HEAD
            float headYaw = XRMode && playerCamera != null ? playerCamera.transform.localEulerAngles.y : 0f;
            SetYaw(yawDegrees - headYaw);
            CentreHeadOverBody();
            if (cameraPivot != null) cameraPivot.localPosition = PivotLocalPosition();
        }

        Vector3 PivotLocalPosition()
        {
            if (!XRMode) return new Vector3(0f, eyeHeight, 0f);
            // tracked camera supplies the real head height; offset keeps the virtual eye height consistent
            return new Vector3(xrPivotXZ.x, xrHeightOffset + (eyeHeight - standingEyeHeight), xrPivotXZ.y);
        }

        /// <summary>
        /// Smoothly carries the player to a point (used for "climb out"). Started only by the participant's own
        /// button press; look control stays with the participant throughout.
        /// </summary>
        public void GuidedMoveTo(Vector3 target, float seconds)
        {
            if (!guided) StartCoroutine(GuidedRoutine(target, seconds));
        }

        IEnumerator GuidedRoutine(Vector3 target, float seconds)
        {
            guided = true;
            Vector3 start = transform.position;
            cc.enabled = false;
            float t = 0f;
            while (t < 1f)
            {
                t += Time.deltaTime / Mathf.Max(0.5f, seconds);
                transform.position = Vector3.Lerp(start, target, Mathf.SmoothStep(0f, 1f, t));
                yield return null;
            }
            cc.enabled = true;
            horizontalVelocity = Vector3.zero;
            verticalVelocity = 0f;
            guided = false;
        }

        void Update()
        {
            if (water != null)
                CurrentDepth = water.IsInsidePoolXZ(transform.position) ? water.GetDepthAt(transform.position) : 0f;
            else CurrentDepth = 0f;

            // wait a moment after the headset starts so the first tracked pose is real, then calibrate once
            if (XRMode) xrActiveSeconds += Time.unscaledDeltaTime; else xrActiveSeconds = 0f;
            if (XRMode && !xrCalibrated && xrActiveSeconds > 1f) RecalibrateXRHeight();
            if (!XRMode) HeadOutsideBounds = false;

            if (ControlEnabled)
            {
                Look();
                UpdateSwimState();
                if (!guided) Move();
            }
            if (XRMode && !guided) FollowHead();
            UpdateEyeHeight();
        }

        // ------------------------------------------------------------------ VR head follow

        /// <summary>
        /// VR: real-world steps and leaning move the tracked head away from the body capsule. Move the body under the
        /// head through the same ConstrainStep checks used for walking, so the therapist's minimum distance and wading
        /// depth also hold for physical movement. If the head leans past a limit, HeadOutsideBounds is set (the view
        /// dims and the patient is asked to step back); nothing is moved for them.
        /// </summary>
        void FollowHead()
        {
            if (playerCamera == null || cameraPivot == null) return;
            Vector3 cam = playerCamera.transform.localPosition;
            Vector2 offsetLocal = new Vector2(xrPivotXZ.x + cam.x, xrPivotXZ.y + cam.z);
            if (offsetLocal.sqrMagnitude < 0.0004f) { HeadOutsideBounds = false; return; }

            Vector3 wanted = transform.TransformVector(new Vector3(offsetLocal.x, 0f, offsetLocal.y));
            wanted.y = 0f;
            Vector3 before = transform.position;
            Vector3 step = ConstrainStep(wanted);
            if (step.sqrMagnitude > 1e-8f) cc.Move(step);
            Vector3 moved = transform.position - before;
            moved.y = 0f;
            Vector3 movedLocal = transform.InverseTransformVector(moved);
            xrPivotXZ -= new Vector2(movedLocal.x, movedLocal.z);

            HeadOutsideBounds = (wanted - moved).magnitude > headBoundaryTolerance;
        }

        // ------------------------------------------------------------------ look

        void Look()
        {
            if (XRMode)
            {
                // head tracking does the looking; the right stick offers comfortable snap turns (no smooth yaw)
                pitch = 0f;
                float x = GameInput.TurnStick.x;
                if (!snapLatched && Mathf.Abs(x) > 0.7f)
                {
                    snapLatched = true;
                    yaw += Mathf.Sign(x) * snapTurnDegrees;
                }
                else if (Mathf.Abs(x) < 0.3f) snapLatched = false;
                ApplyLook();
                return;
            }
            if (ignoreLookFrames > 0) { ignoreLookFrames--; return; }
            Vector2 d = GameInput.LookDelta * (0.1f * mouseSensitivity);
            d = Vector2.ClampMagnitude(d, maxLookDegreesPerFrame);
            yaw += d.x;
            // natural head range: about 70 degrees up and 60 degrees down (was -80..80, which looked straight down)
            pitch = Mathf.Clamp(pitch - d.y * invertY, -60f, 70f);
            ApplyLook();
        }

        void ApplyLook()
        {
            transform.rotation = Quaternion.Euler(0f, yaw, 0f);
            if (cameraPivot != null) cameraPivot.localRotation = Quaternion.Euler(pitch, 0f, 0f);
        }

        // ------------------------------------------------------------------ move

        void UpdateSwimState()
        {
            var cfg = ExposureConfiguration.Active;
            bool canEnter = water != null && (FreeSwimmingAllowed || FloatSupport);
            // once floating, keep floating until the feet can stand again, even if the float support ends
            if (water == null || !InWater || (!canEnter && !swimming)) { swimming = false; return; }

            bool wasSwimming = swimming;
            if (!swimming && canEnter && CurrentDepth > swimEnterDepth) swimming = true;
            else if (swimming && CurrentDepth < swimExitDepth) swimming = false;

            if (swimming && !wasSwimming && UIManager.Instance != null)
            {
                if (IsFloating)
                {
                    UIManager.Instance.ShowToast("You are floating, holding the float. Your head stays above the water. " +
                                                 "Move back toward the steps whenever you like to stand again.", 7f);
                    MindScene.Telemetry.Send("patient.interaction", new System.Collections.Generic.Dictionary<string, object>
                        { { "kind", "floating_deep" }, { "depth", System.Math.Round(CurrentDepth, 2) } });
                    MindScene.Haptics.Pulse(0.25f, 0.2f);
                }
                else
                {
                    string dive = XRMode ? "the right grip" : "Q";
                    UIManager.Instance.ShowToast($"Deep water. Your head rests above the surface. Hold {dive} to dive under; " +
                                                 "let go and you come back up. Nothing can go wrong under the water.", 8f);
                    MindScene.Telemetry.Send("patient.interaction", new System.Collections.Generic.Dictionary<string, object>
                        { { "kind", "swimming_deep" }, { "depth", System.Math.Round(CurrentDepth, 2) } });
                }
            }
        }

        /// <summary>Free movement in deep water: no gravity, buoyancy, and the eyes stay below the surface.</summary>
        /// <summary>
        /// Floating with the float: no gravity, no up/down control, and the eyes held above the surface. In a headset
        /// the body rises if the patient crouches, so the head never goes under.
        /// </summary>
        void FloatMove()
        {
            horizontalVelocity = Vector3.zero;
            verticalVelocity = 0f;

            Vector2 input = GameInput.Move;
            Vector3 fwd = transform.forward, right = transform.right;
            if (XRMode && playerCamera != null)
            {
                fwd = Vector3.ProjectOnPlane(playerCamera.transform.forward, Vector3.up);
                if (fwd.sqrMagnitude < 0.01f) fwd = transform.forward;
                fwd.Normalize();
                right = Vector3.Cross(Vector3.up, fwd);
            }
            Vector3 wish = right * input.x + fwd * input.y;
            if (wish.sqrMagnitude > 1f) wish.Normalize();
            cc.Move(ConstrainStep(wish * floatSpeed * Time.deltaTime));

            Vector3 p = transform.position;
            float eyeWorld = XRMode && playerCamera != null ? playerCamera.transform.position.y : p.y + eyeHeight;
            float eyeTarget = water.SurfaceY + floatEyeAboveSurface;
            float floorY = water.GetFloorProfileY(p.z) + 0.02f;
            float wantedY = Mathf.Max(floorY, p.y + (eyeTarget - eyeWorld));
            // rise quickly if the head would go under, settle gently otherwise
            float speed = eyeWorld < water.SurfaceY + 0.12f ? 3f : 0.6f;
            p.y = Mathf.MoveTowards(p.y, wantedY, speed * Time.deltaTime);
            transform.position = p;
        }

        /// <summary>
        /// Swimming with diving (top stage only). The head rests above the surface; holding the dive input (Q, Ctrl/C or
        /// the right grip) goes under, Space rises faster, and letting go floats back up. There is no breath limit and
        /// nothing happens under the water; after maxUnderwaterSeconds the patient is brought back up gently.
        /// </summary>
        void SwimMove()
        {
            if (IsFloating) { FloatMove(); return; }
            horizontalVelocity = Vector3.zero;
            verticalVelocity = 0f;

            Vector2 input = GameInput.Move;
            Vector3 fwd = transform.forward, right = transform.right;
            if (XRMode && playerCamera != null)
            {
                fwd = Vector3.ProjectOnPlane(playerCamera.transform.forward, Vector3.up);
                if (fwd.sqrMagnitude < 0.01f) fwd = transform.forward;
                fwd.Normalize();
                right = Vector3.Cross(Vector3.up, fwd);
            }
            Vector3 wish = right * input.x + fwd * input.y;
            if (wish.sqrMagnitude > 1f) wish.Normalize();
            float speed = swimSpeed * (GameInput.SprintHeld ? sprintMultiplier : 1f);

            Vector3 p = transform.position;
            float eyeWorld = XRMode && playerCamera != null ? playerCamera.transform.position.y : p.y + eyeHeight;
            float eyeOffset = eyeWorld - p.y;   // feet to eyes (the headset height in VR)
            float restEye = water.SurfaceY + floatEyeAboveSurface;
            bool under = eyeWorld < water.SurfaceY - 0.02f;

            underSeconds = under ? underSeconds + Time.deltaTime : 0f;
            if (underSeconds > maxUnderwaterSeconds && !risingToSurface)
            {
                risingToSurface = true;
                if (UIManager.Instance != null) UIManager.Instance.ShowToast("Floating back up to the surface. You can dive again afterwards.", 4f);
            }
            if (risingToSurface && !under) risingToSurface = false;

            bool diveHeld = (GameInput.SwimDownHeld || GameInput.SubmergeHeld) && !risingToSurface;
            float vy;
            if (diveHeld) vy = -swimVerticalSpeed;
            else if (GameInput.SwimUpHeld || risingToSurface) vy = swimVerticalSpeed * 1.5f;
            else vy = Mathf.Clamp((restEye - eyeWorld) * 1.5f, -0.6f, 0.6f);   // buoyancy back to resting at the surface
            if (eyeWorld + vy * Time.deltaTime > restEye) vy = Mathf.Min(vy, (restEye - eyeWorld) / Mathf.Max(Time.deltaTime, 0.001f));

            cc.Move(ConstrainStep(wish * speed * Time.deltaTime) + Vector3.up * vy * Time.deltaTime);

            // feet never below the pool floor, head never higher than resting at the surface
            p = transform.position;
            float floorY = water.GetFloorProfileY(p.z) + 0.05f;
            float feetMax = restEye - eyeOffset;
            p.y = Mathf.Clamp(p.y, floorY, Mathf.Max(floorY, feetMax));
            transform.position = p;

            if (under != eyesUnder)
            {
                eyesUnder = under;
                MindScene.Telemetry.Send("patient.interaction", new System.Collections.Generic.Dictionary<string, object>
                    { { "kind", under ? "went_under" : "surfaced" }, { "depth", System.Math.Round(CurrentDepth, 2) } });
                if (under) MindScene.Haptics.Pulse(0.3f, 0.15f);
            }
        }

        void Move()
        {
            if (swimming) { SwimMove(); return; }

            Vector2 input = GameInput.Move;
            Vector3 fwd = transform.forward, right = transform.right;
            if (XRMode && playerCamera != null)
            {
                // VR: the thumbstick moves where the head looks (horizontal only)
                fwd = Vector3.ProjectOnPlane(playerCamera.transform.forward, Vector3.up);
                if (fwd.sqrMagnitude < 0.01f) fwd = transform.forward;
                fwd.Normalize();
                right = Vector3.Cross(Vector3.up, fwd);
            }
            Vector3 wish = right * input.x + fwd * input.y;
            if (wish.sqrMagnitude > 1f) wish.Normalize();

            float speed = XRMode ? vrWalkSpeed : walkSpeed * (GameInput.SprintHeld ? sprintMultiplier : 1f);
            if (InWater) speed *= Mathf.Lerp(1f, deepWaterSpeedFactor, Mathf.InverseLerp(0.2f, 1.3f, CurrentDepth));

            horizontalVelocity = Vector3.MoveTowards(horizontalVelocity, wish * speed, acceleration * Time.deltaTime);

            Vector3 step = ConstrainStep(horizontalVelocity * Time.deltaTime);
            if (step.sqrMagnitude < 1e-10f && wish.sqrMagnitude < 0.0001f) horizontalVelocity = Vector3.zero;

            if (cc.isGrounded && verticalVelocity < 0f) verticalVelocity = -3f; // stick to steps and slopes
            verticalVelocity += gravity * Time.deltaTime;

            cc.Move(step + Vector3.up * (verticalVelocity * Time.deltaTime));
        }

        Vector3 ConstrainStep(Vector3 step)
        {
            if (water == null || step.sqrMagnitude < 1e-10f) return step;
            if (IsStepAllowed(step)) return step;
            Vector3 sx = new Vector3(step.x, 0f, 0f);
            if (IsStepAllowed(sx)) return sx;
            Vector3 sz = new Vector3(0f, 0f, step.z);
            if (IsStepAllowed(sz)) return sz;
            return Vector3.zero;
        }

        bool IsStepAllowed(Vector3 step)
        {
            if (step.sqrMagnitude < 1e-10f) return true;
            var cfg = ExposureConfiguration.Active;
            Vector3 from = transform.position;
            Vector3 to = from + step;

            // 1) therapist-configured minimum distance from the water (applies out of the water only)
            if (cfg != null && cfg.minDistanceFromWater > 0.01f && !InWater)
            {
                float now = water.DistanceToPoolXZ(from);
                float next = water.DistanceToPoolXZ(to);
                if (next < cfg.minDistanceFromWater && next < now) return false;
            }

            // 2) never deeper than the configured wading depth
            if (water.IsInsidePoolXZ(to))
            {
                // with swimming enabled there is no wading cap: the swim state takes over past swimEnterDepth
                float maxDepth = cfg == null ? 0.6f : (cfg.SwimmingEnabled || FloatSupport ? float.MaxValue : cfg.maxWadingDepth);
                // a beach has no steps to close: with water entry off, the patient can stand on the wet sand only
                if (cfg != null && !cfg.WaterEntryEffectivelyAllowed && AquaphobiaSite.Current != null) maxDepth = 0.03f;
                float next = water.GetDepthAt(to);
                if (next > maxDepth && next > CurrentDepth + 0.0001f) return false;
            }
            return true;
        }

        // ------------------------------------------------------------------ camera height (participant-driven only)

        void UpdateEyeHeight()
        {
            if (cameraPivot == null) return;
            var cfg = ExposureConfiguration.Active;
            float target = BaseEyeHeight;

            // Eyes stay at standing height in water. Dropping them to the surface made the water look grey
            // (grazing-angle reflection of the environment), so that change was reverted.
            bool allowed = cfg != null && cfg.immersionMode == CameraImmersionMode.AllowSubmergedView
                           && ControlEnabled && InWater && CurrentDepth >= minSubmergeDepth && !swimming;
            if (allowed && GameInput.SubmergeHeld)
            {
                float desiredWorld = water.SurfaceY - eyeDepthBelowSurface;
                float rel = desiredWorld - transform.position.y;
                target = Mathf.Clamp(rel, minEyeHeight, BaseEyeHeight);
            }

            // unscaled: a stage change made while paused still eases in, and nothing jumps when resuming
            eyeHeight = Mathf.MoveTowards(eyeHeight, target, submergeSpeed * Time.unscaledDeltaTime);
            cameraPivot.localPosition = PivotLocalPosition();
        }
    }
}