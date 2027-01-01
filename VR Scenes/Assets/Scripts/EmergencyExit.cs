using UnityEngine;

namespace Aquaphobia
{
    /// <summary>
    /// The patient's emergency exit: hold Esc, or the left controller's menu button, for one second.
    /// (A short press still just pauses.) Runs entirely on the headset and does not depend on the network, the
    /// therapist dashboard or any command validation. Added automatically by MindScene.MindSceneBootstrap.
    /// </summary>
    public class EmergencyExit : MonoBehaviour
    {
        [Tooltip("How long the exit input must be held.")]
        public float holdSeconds = 1f;

        float held;
        bool firedThisHold;

        void Update()
        {
            var ui = UIManager.Instance;
            bool sessionActive = ui != null &&
                                 (ui.State == UIState.Playing || ui.State == UIState.Paused || ui.State == UIState.Rating);
            if (!sessionActive || !GameInput.EmergencyHeld)
            {
                held = 0f;
                firedThisHold = false;
                return;
            }

            held += Time.unscaledDeltaTime; // works while paused (timeScale 0)
            if (firedThisHold) return;
            if (held >= 0.35f && held < holdSeconds)
                ui.ShowToast("Keep holding to leave the exercise...", 0.5f);
            if (held >= holdSeconds)
            {
                firedThisHold = true;
                var router = MindScene.SessionCommandRouter.Instance;
                if (router == null || !router.PatientEmergencyExit())
                    ui.PauseForEmergency("You have left the exercise. You are safe. Take your time.");
            }
        }
    }
}
