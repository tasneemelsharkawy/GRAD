using UnityEngine;
#if ENABLE_INPUT_SYSTEM
using UnityEngine.InputSystem;
#endif

namespace Aquaphobia
{
    /// <summary>
    /// Thin input abstraction. Desktop (keyboard and mouse) and Meta Quest controllers are read side by side,
    /// so the same build can be tested on a PC and run on the headset.
    ///
    /// Quest controller mapping (OpenXR, Oculus Touch profile):
    ///  - Left thumbstick: walk (smooth, comfort-limited speed). Right thumbstick left/right: 30 degree snap turn.
    ///  - Right trigger: interact / press UI buttons. Right grip: optional "lower view" (when the therapist allows it).
    ///  - Left menu button: pause. HOLD the left menu button (or Esc on a keyboard) for one second: emergency exit.
    ///  - B / Y: rate how I feel.
    /// The controller bindings use Input System usages, so this file compiles without any XR package installed.
    /// </summary>
    public static class GameInput
    {
#if ENABLE_INPUT_SYSTEM
        static InputAction xrMove, xrTurn, xrInteract, xrMenu, xrRate, xrSubmerge;
        static bool xrInitialised;

        static void EnsureXRActions()
        {
            if (xrInitialised) return;
            xrInitialised = true;
            xrMove = Make("XRMove", InputActionType.Value, "Vector2", "<XRController>{LeftHand}/{Primary2DAxis}");
            xrTurn = Make("XRTurn", InputActionType.Value, "Vector2", "<XRController>{RightHand}/{Primary2DAxis}");
            xrInteract = Make("XRInteract", InputActionType.Button, "Button", "<XRController>{RightHand}/{TriggerButton}");
            xrMenu = Make("XRMenu", InputActionType.Button, "Button", "<XRController>{LeftHand}/{MenuButton}");
            xrRate = Make("XRRate", InputActionType.Button, "Button", "<XRController>{RightHand}/{SecondaryButton}");
            xrRate.AddBinding("<XRController>{LeftHand}/{SecondaryButton}");
            xrSubmerge = Make("XRSubmerge", InputActionType.Button, "Button", "<XRController>{RightHand}/{GripButton}");
        }

        static InputAction Make(string name, InputActionType type, string controlType, string binding)
        {
            var a = new InputAction(name, type, binding, expectedControlType: controlType);
            a.Enable();
            return a;
        }

        // by ref: the field is read only after EnsureXRActions has created it (passing it by value read null on first use)
        static bool XRPressed(ref InputAction a) { EnsureXRActions(); return a.WasPressedThisFrame(); }
        static bool XRHeld(ref InputAction a) { EnsureXRActions(); return a.IsPressed(); }

        public static Vector2 Move
        {
            get
            {
                Vector2 v = Vector2.zero;
                var k = Keyboard.current;
                if (k != null)
                {
                    v.x = (k.dKey.isPressed ? 1f : 0f) - (k.aKey.isPressed ? 1f : 0f);
                    v.y = (k.wKey.isPressed ? 1f : 0f) - (k.sKey.isPressed ? 1f : 0f);
                }
                EnsureXRActions();
                Vector2 stick = xrMove.ReadValue<Vector2>();
                if (stick.magnitude > 0.15f) v += stick; // dead zone: no drift from a resting thumb
                return Vector2.ClampMagnitude(v, 1f);
            }
        }

        /// <summary>Right thumbstick, used for snap turning in VR.</summary>
        public static Vector2 TurnStick { get { EnsureXRActions(); return xrTurn.ReadValue<Vector2>(); } }

        /// <summary>Mouse movement in approximate pixels this frame.</summary>
        public static Vector2 LookDelta => Mouse.current != null ? Mouse.current.delta.ReadValue() : Vector2.zero;
        public static bool InteractPressed =>
            (Keyboard.current != null && Keyboard.current.eKey.wasPressedThisFrame) || XRPressed(ref xrInteract);
        public static bool InteractHeld =>
            (Keyboard.current != null && Keyboard.current.eKey.isPressed) || XRHeld(ref xrInteract);
        public static bool PausePressed =>
            (Keyboard.current != null && Keyboard.current.escapeKey.wasPressedThisFrame) || XRPressed(ref xrMenu);
        /// <summary>Held state of the pause input: holding it for a second is the emergency exit.</summary>
        public static bool EmergencyHeld =>
            (Keyboard.current != null && Keyboard.current.escapeKey.isPressed) || XRHeld(ref xrMenu);
        public static bool RatePressed =>
            (Keyboard.current != null && Keyboard.current.rKey.wasPressedThisFrame) || XRPressed(ref xrRate);
        public static bool StatsPressed => Keyboard.current != null && Keyboard.current.f3Key.wasPressedThisFrame;
        public static bool SprintHeld => Keyboard.current != null && Keyboard.current.leftShiftKey.isPressed;
        public static bool SubmergeHeld =>
            (Keyboard.current != null && (Keyboard.current.leftCtrlKey.isPressed || Keyboard.current.cKey.isPressed))
            || XRHeld(ref xrSubmerge);
        /// <summary>Swimming: rise (Space) and dive (Q). Not mapped in VR: swimming is a desktop-only research option.</summary>
        public static bool SwimUpHeld => Keyboard.current != null && Keyboard.current.spaceKey.isPressed;
        public static bool SwimDownHeld => Keyboard.current != null && Keyboard.current.qKey.isPressed;
#else
        public static Vector2 Move
        {
            get
            {
                float x = (Input.GetKey(KeyCode.D) ? 1f : 0f) - (Input.GetKey(KeyCode.A) ? 1f : 0f);
                float y = (Input.GetKey(KeyCode.W) ? 1f : 0f) - (Input.GetKey(KeyCode.S) ? 1f : 0f);
                return Vector2.ClampMagnitude(new Vector2(x, y), 1f);
            }
        }

        public static Vector2 TurnStick => Vector2.zero;
        public static Vector2 LookDelta => new Vector2(Input.GetAxisRaw("Mouse X"), Input.GetAxisRaw("Mouse Y")) * 10f;
        public static bool InteractPressed => Input.GetKeyDown(KeyCode.E);
        public static bool InteractHeld => Input.GetKey(KeyCode.E);
        public static bool PausePressed => Input.GetKeyDown(KeyCode.Escape);
        public static bool EmergencyHeld => Input.GetKey(KeyCode.Escape);
        public static bool RatePressed => Input.GetKeyDown(KeyCode.R);
        public static bool StatsPressed => Input.GetKeyDown(KeyCode.F3);
        public static bool SprintHeld => Input.GetKey(KeyCode.LeftShift);
        public static bool SubmergeHeld => Input.GetKey(KeyCode.LeftControl) || Input.GetKey(KeyCode.C);
        public static bool SwimUpHeld => Input.GetKey(KeyCode.Space);
        public static bool SwimDownHeld => Input.GetKey(KeyCode.Q);
#endif
    }
}
