using System.Collections.Generic;

namespace MindScene
{
    /// <summary>
    /// Implemented once per therapy scene (Aquaphobia, Acrophobia, Social Anxiety, ...). The router calls it after
    /// the session-wide safety checks.
    ///
    /// To add a new environment: create its scene, add its entry to the backend scene catalog, add a MonoBehaviour
    /// implementing this interface (and ISessionHost), and call SessionCommandRouter.Register in Start.
    /// </summary>
    public interface ITherapyEnvironment
    {
        string EnvironmentId { get; }
        /// <summary>The backend catalog slug this scene implements, e.g. "aquaphobia-poolside".</summary>
        string SceneSlug { get; }
        string DisplayName { get; }
        IReadOnlyList<StageInfo> Stages { get; }
        int CurrentStageId { get; }
        /// <summary>Why the configuration last changed (therapist, plan, patient_exit, emergency_stop, patient, ...).</summary>
        string LastChangeReason { get; }

        /// <summary>
        /// Checks a whole change set against the scene, without changing anything. planMode = the session plan
        /// received at pairing (stage-derived settings resolve to the more cautious value instead of failing).
        /// raisesIntensity = at least one change makes the exposure harder.
        /// </summary>
        bool ValidateChanges(IReadOnlyList<ParameterChange> changes, bool planMode, out bool raisesIntensity, out string error);

        /// <summary>Applies a change set that passed ValidateChanges. Returns a confirmation for the therapist.</summary>
        string ApplyChanges(IReadOnlyList<ParameterChange> changes, bool planMode, string reason);

        /// <summary>The settings the scene is ACTUALLY running with, keyed like the catalog.</summary>
        void FillConfig(Dictionary<string, object> config);

        /// <summary>Scene-specific parts of the state report (patient location, depth, ...).</summary>
        void FillState(SceneState state);

        /// <summary>The planned session length from the dashboard (minutes).</summary>
        void OnSessionLinked(int plannedMinutes);

        /// <summary>
        /// Emergency: move to the calmest configuration of this scene immediately (no authorization, no network).
        /// Calling it twice must be harmless. reason: patient_exit (menu button) or emergency_stop (from the server);
        /// it becomes LastChangeReason.
        /// </summary>
        void EnterSafeState(string reason);
    }
}
