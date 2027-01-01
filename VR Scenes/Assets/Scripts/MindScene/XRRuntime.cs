using System.Collections.Generic;
using UnityEngine;
using UnityEngine.XR;

namespace MindScene
{
    /// <summary>
    /// Reports whether a head-mounted display is rendering. Uses only the built-in XR module, so it compiles and
    /// returns false when no XR plug-in (OpenXR) is installed or the app runs on a desktop.
    /// </summary>
    public static class XRRuntime
    {
        static readonly List<XRDisplaySubsystem> displays = new List<XRDisplaySubsystem>();
        static int cachedFrame = -1;
        static bool cachedActive;

        public static bool IsActive
        {
            get
            {
                if (cachedFrame == Time.frameCount) return cachedActive;
                cachedFrame = Time.frameCount;
                cachedActive = false;
                SubsystemManager.GetSubsystems(displays);
                foreach (var d in displays)
                    if (d != null && d.running) { cachedActive = true; break; }
                return cachedActive;
            }
        }
    }
}
