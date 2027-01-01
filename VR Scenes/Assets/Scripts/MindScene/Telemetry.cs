using System.Collections.Generic;
using UnityEngine;

namespace MindScene
{
    /// <summary>
    /// Session events for the therapist dashboard. Every event is written to the local session log first, then
    /// queued for the backend (POST /api/vr/telemetry) when the headset is paired. Offline events are kept and sent
    /// after the connection returns, so the dashboard history stays complete.
    ///
    /// Types must be in the backend's TELEMETRY_TYPES list (Backend/src/scenes/telemetry.ts). Data values must be
    /// strings, numbers, booleans or null.
    /// </summary>
    public static class Telemetry
    {
        public static void Send(string type, Dictionary<string, object> data = null)
        {
            SessionLog.Event("telemetry:" + type, data != null ? MiniJson.Serialize(data) : null);
            var link = GradLink.Instance;
            if (link != null) link.QueueTelemetry(type, data);
        }

        /// <summary>Haptics, telemetry and logs share one place to read the patient's stage, when a scene sets it.</summary>
        public static int CurrentStage
        {
            get
            {
                var env = SessionCommandRouter.Instance != null ? SessionCommandRouter.Instance.Environment : null;
                return env != null ? env.CurrentStageId : 0;
            }
        }
    }

    /// <summary>
    /// Gentle controller vibration through the built-in XR input API (works with any OpenXR controller profile).
    /// Off when the therapist turns "Controller vibration" off, and does nothing without a headset.
    /// </summary>
    public static class Haptics
    {
        public static bool Enabled = true;

        public static void Pulse(float amplitude, float seconds, bool left = true, bool right = true)
        {
            if (!Enabled || !XRRuntime.IsActive) return;
            amplitude = Mathf.Clamp01(amplitude);
            if (left) Send(UnityEngine.XR.XRNode.LeftHand, amplitude, seconds);
            if (right) Send(UnityEngine.XR.XRNode.RightHand, amplitude, seconds);
        }

        static void Send(UnityEngine.XR.XRNode node, float amplitude, float seconds)
        {
            var device = UnityEngine.XR.InputDevices.GetDeviceAtXRNode(node);
            if (!device.isValid) return;
            if (device.TryGetHapticCapabilities(out var caps) && caps.supportsImpulse)
                device.SendHapticImpulse(0u, amplitude, seconds);
        }
    }
}
