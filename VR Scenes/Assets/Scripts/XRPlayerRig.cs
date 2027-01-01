using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.UI;
#if ENABLE_INPUT_SYSTEM
using UnityEngine.InputSystem;
using UnityEngine.InputSystem.UI;
using UnityEngine.InputSystem.XR;
#endif

namespace Aquaphobia
{
    /// <summary>
    /// Turns the desktop player into a Meta Quest player when a headset is running (MindScene.XRRuntime.IsActive):
    ///  - head tracking on the camera (TrackedPoseDriver, position and rotation, updated before render)
    ///  - simple tracked hands, so the patient can see their hands and reach toward the water
    ///  - hand-water contact (exposure stage 5, "touching the water"): soft splash sound and a session event
    ///  - the code-built UI moves to a world-space panel that lazily follows the head and is clicked with the
    ///    right controller ray and trigger
    ///  - the view dims if the head leans past a limit (minimum distance, wading depth, walls)
    /// On a desktop nothing changes. Added automatically by MindScene.MindSceneBootstrap.
    /// </summary>
    [RequireComponent(typeof(PlayerController))]
    public class XRPlayerRig : MonoBehaviour
    {
        [Tooltip("Distance of the UI panel from the eyes in VR, in metres.")]
        public float uiDistance = 1.9f;
        [Tooltip("World size of one UI reference pixel. 1920 px * 0.0009 = a 1.7 m wide panel.")]
        public float uiScale = 0.0009f;
        [Tooltip("The panel re-centres in front of the patient when they look further away than this (degrees).")]
        public float uiRecentreAngle = 40f;

        /// <summary>World positions of the tracked hands (valid when HandsTracked).</summary>
        public Vector3 LeftHandPosition => left != null ? left.position : Vector3.zero;
        public Vector3 RightHandPosition => right != null ? right.position : Vector3.zero;
        public bool HandsTracked { get; private set; }
        public static XRPlayerRig Instance { get; private set; }
        /// <summary>Shows the pointer ray during the exposure while a patient panel (SUDS, comfort) is open.</summary>
        public static bool RayRequested;

        PlayerController player;
        Transform left, right;
        bool configured, leftInWater, rightInWater, uiPlaced;
        LineRenderer ray;
        float dimAlpha;
        AudioClip splash;
#if ENABLE_INPUT_SYSTEM
        InputAction lPos, lRot, rPos, rRot, uiClick;
#endif

        void Awake()
        {
            Instance = this;
            player = GetComponent<PlayerController>();
        }

        void OnDestroy()
        {
            if (Instance == this) Instance = null;
        }

        void Update()
        {
            if (!MindScene.XRRuntime.IsActive || player.playerCamera == null) return;
            if (!configured) Configure();
            UpdateHands();
            UpdateUIPanel();
            UpdateBoundaryDim();
        }

        // ------------------------------------------------------------------ setup

        void Configure()
        {
            configured = true;
            var cam = player.playerCamera;
            cam.nearClipPlane = 0.05f;
#if ENABLE_INPUT_SYSTEM
            var tpd = cam.GetComponent<TrackedPoseDriver>();
            if (tpd == null) tpd = cam.gameObject.AddComponent<TrackedPoseDriver>();
            tpd.trackingType = TrackedPoseDriver.TrackingType.RotationAndPosition;
            tpd.updateType = TrackedPoseDriver.UpdateType.UpdateAndBeforeRender;
            tpd.positionInput = new InputActionProperty(MakeAction("HMDPos", "Vector3", "<XRHMD>/centerEyePosition"));
            tpd.rotationInput = new InputActionProperty(MakeAction("HMDRot", "Quaternion", "<XRHMD>/centerEyeRotation"));

            lPos = MakeAction("LeftPos", "Vector3", "<XRController>{LeftHand}/devicePosition");
            lRot = MakeAction("LeftRot", "Quaternion", "<XRController>{LeftHand}/deviceRotation");
            rPos = MakeAction("RightPos", "Vector3", "<XRController>{RightHand}/devicePosition");
            rRot = MakeAction("RightRot", "Quaternion", "<XRController>{RightHand}/deviceRotation");
#endif
            Transform origin = player.cameraPivot != null ? player.cameraPivot : cam.transform.parent;
            left = MakeHand("LeftHand", origin);
            right = MakeHand("RightHand", origin);
            ray = MakeRay(right);
            splash = ProceduralAudio.SoftSplash();

            ConfigureUI(cam, origin);
            // height calibration happens in PlayerController once tracking has settled, and again at session start
        }

#if ENABLE_INPUT_SYSTEM
        static InputAction MakeAction(string name, string controlType, string binding)
        {
            var a = new InputAction(name, InputActionType.Value, binding, expectedControlType: controlType);
            a.Enable();
            return a;
        }
#endif

        static Transform MakeHand(string name, Transform parent)
        {
            var root = new GameObject(name).transform;
            root.SetParent(parent, false);
            // a soft, neutral hand shape: palm plus a rounded tip, no colliders (never blocks movement or rays)
            var palm = GameObject.CreatePrimitive(PrimitiveType.Sphere);
            palm.name = "Palm";
            Destroy(palm.GetComponent<Collider>());
            palm.transform.SetParent(root, false);
            palm.transform.localScale = new Vector3(0.075f, 0.03f, 0.095f);
            palm.transform.localPosition = new Vector3(0f, -0.01f, 0.02f);
            var mat = new Material(Shader.Find("Universal Render Pipeline/Lit") ?? Shader.Find("Standard"));
            mat.color = new Color(0.86f, 0.72f, 0.62f, 1f);
            palm.GetComponent<Renderer>().sharedMaterial = mat;
            return root;
        }

        static LineRenderer MakeRay(Transform hand)
        {
            var go = new GameObject("UIRay");
            go.transform.SetParent(hand, false);
            var lr = go.AddComponent<LineRenderer>();
            lr.useWorldSpace = false;
            lr.positionCount = 2;
            lr.SetPosition(0, Vector3.zero);
            lr.SetPosition(1, Vector3.forward * 3f);
            lr.widthMultiplier = 0.004f;
            var m = new Material(Shader.Find("Universal Render Pipeline/Unlit") ?? Shader.Find("Unlit/Color"));
            m.color = new Color(0.55f, 0.9f, 0.95f, 1f);
            lr.sharedMaterial = m;
            lr.shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off;
            lr.enabled = false;
            return lr;
        }

        void ConfigureUI(Camera cam, Transform trackingOrigin)
        {
            var ui = UIManager.Instance;
            if (ui == null || ui.RootCanvas == null) return;
            var canvas = ui.RootCanvas;
            canvas.renderMode = RenderMode.WorldSpace;
            canvas.worldCamera = cam;
            var rt = (RectTransform)canvas.transform;
            rt.sizeDelta = new Vector2(1920f, 1080f);
            rt.localScale = Vector3.one * uiScale;
#if ENABLE_INPUT_SYSTEM
            if (canvas.GetComponent<TrackedDeviceRaycaster>() == null) canvas.gameObject.AddComponent<TrackedDeviceRaycaster>();
            var module = FindAnyObjectByType<InputSystemUIInputModule>();
            if (module != null)
            {
                module.trackedDevicePosition = InputActionReference.Create(rPos);
                module.trackedDeviceOrientation = InputActionReference.Create(rRot);
                uiClick = new InputAction("UIClick", InputActionType.PassThrough, "<Mouse>/leftButton", expectedControlType: "Button");
                uiClick.AddBinding("<XRController>{RightHand}/{TriggerButton}");
                uiClick.Enable();
                module.leftClick = InputActionReference.Create(uiClick);
                module.xrTrackingOrigin = trackingOrigin;
            }
#endif
        }

        // ------------------------------------------------------------------ per frame

        void UpdateHands()
        {
#if ENABLE_INPUT_SYSTEM
            bool tracked = lPos.activeControl != null || rPos.activeControl != null;
            HandsTracked = tracked;
            left.gameObject.SetActive(lPos.activeControl != null);
            right.gameObject.SetActive(rPos.activeControl != null);
            left.localPosition = lPos.ReadValue<Vector3>();
            left.localRotation = lRot.ReadValue<Quaternion>();
            right.localPosition = rPos.ReadValue<Vector3>();
            right.localRotation = rRot.ReadValue<Quaternion>();
#endif
            var water = WaterController.Instance;
            if (water == null || !HandsTracked) return;
            CheckHand(left, ref leftInWater, water, "left");
            CheckHand(right, ref rightInWater, water, "right");
        }

        void CheckHand(Transform hand, ref bool wasInWater, WaterController water, string side)
        {
            if (!hand.gameObject.activeSelf) { wasInWater = false; return; }
            bool inWater = water.IsPointInWater(hand.position);
            if (inWater == wasInWater) return;
            wasInWater = inWater;
            if (!inWater) return;
            var cfg = ExposureConfiguration.Active;
            float vol = cfg != null && cfg.environmentalSoundsEnabled ? Mathf.Clamp01(cfg.waterSoundVolume * 1.5f) : 0f;
            if (splash != null && vol > 0f) AudioSource.PlayClipAtPoint(splash, hand.position, vol);
            MindScene.SessionLog.Event("HandTouchedWater", side + " hand");
            MindScene.Haptics.Pulse(0.4f, 0.12f, side == "left", side == "right");
            var edge = FindAnyObjectByType<EdgeSeatExperience>();
            if (edge != null) edge.ReportTouch(side);
            else MindScene.Telemetry.Send("patient.interaction", new System.Collections.Generic.Dictionary<string, object>
                { { "kind", "touched_water" }, { "hand", side }, { "stage", MindScene.Telemetry.CurrentStage } });
        }

        void UpdateUIPanel()
        {
            var ui = UIManager.Instance;
            if (ui == null || ui.RootCanvas == null || ui.RootCanvas.renderMode != RenderMode.WorldSpace) return;
            Transform head = player.playerCamera.transform;
            Transform panel = ui.RootCanvas.transform;
            bool menuOpen = ui.State != UIState.Playing;

            Vector3 flat = Vector3.ProjectOnPlane(head.forward, Vector3.up);
            if (flat.sqrMagnitude < 0.01f) flat = Vector3.ProjectOnPlane(head.up, Vector3.up);
            flat.Normalize();
            Vector3 target = head.position + flat * uiDistance + Vector3.down * 0.15f;

            Vector3 toPanel = panel.position - head.position;
            float angle = Vector3.Angle(Vector3.ProjectOnPlane(toPanel, Vector3.up), flat);
            if (!uiPlaced || angle > uiRecentreAngle || Mathf.Abs(toPanel.magnitude - uiDistance) > 0.6f)
            {
                // slow glide, never a snap that the eye has to chase
                float k = uiPlaced ? 1f - Mathf.Exp(-3f * Time.unscaledDeltaTime) : 1f;
                panel.position = Vector3.Lerp(panel.position, target, k);
                panel.rotation = Quaternion.LookRotation(panel.position - head.position, Vector3.up);
                if (Vector3.Distance(panel.position, target) < 0.05f) uiPlaced = true;
            }
            if (ray != null) ray.enabled = (menuOpen || RayRequested) && right.gameObject.activeSelf;
        }

        void UpdateBoundaryDim()
        {
            float target = player.HeadOutsideBounds ? 0.75f : 0f;
            dimAlpha = Mathf.MoveTowards(dimAlpha, target, Time.unscaledDeltaTime * 1.5f);
            MindScene.ScreenFader.Ensure().SetDim(dimAlpha);
            if (player.HeadOutsideBounds && dimAlpha > 0.7f && UIManager.Instance != null)
                UIManager.Instance.ShowToast("Please take a small step back. You can move again from here.", 2f);
        }
    }
}
