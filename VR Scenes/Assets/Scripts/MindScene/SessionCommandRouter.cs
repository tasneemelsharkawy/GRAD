using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace MindScene
{
    /// <summary>
    /// Session control the scene provides to the router (pause, resume, stop, patient check-ins).
    /// Implemented by the scene's adapter (for Aquaphobia: AquaphobiaEnvironment, which drives UIManager).
    /// </summary>
    public interface ISessionHost
    {
        string SessionStateName { get; }   // NotStarted, Running, Paused, Stopped
        bool IsPaused { get; }
        bool PausedByPatient { get; }
        int LastSuds { get; }              // 0-100, -1 = none
        float LastSudsSessionSeconds { get; }
        float ActiveExposureSeconds { get; }
        void PauseFromTherapist();
        void ResumeFromTherapist();
        void StopFromTherapist(string reason);
        void PauseForEmergency(string message);
        void ShowPatientMessage(string message, float seconds);
    }

    /// <summary>
    /// The single entry point for scene changes, whether they come from the therapist dashboard (GradLink), the
    /// session plan, or the editor console. Session-wide safety rules, checked before a scene applies anything:
    ///  1. A change set is validated as a whole by the scene and applied completely or not at all.
    ///  2. Anything that raises exposure intensity is refused while the patient has paused or used the exit, while
    ///     the session is paused or stopped, and when the command may have queued during a disconnection.
    ///     (The backend only delivers commands the therapist approved; AI proposals need that approval first.)
    ///  3. Lowering exposure, pausing and stopping are always allowed.
    ///  4. After the patient's emergency exit nothing can raise intensity until the PATIENT chooses to continue.
    /// The patient's emergency exit (PatientEmergencyExit) is local and works with no network at all.
    /// </summary>
    [DefaultExecutionOrder(-200)]
    public class SessionCommandRouter : MonoBehaviour
    {
        /// <summary>Router-level setting (not stored by the scene): pause or resume the exposure from the dashboard.</summary>
        public const string PauseKey = "pauseExposure";

        public static SessionCommandRouter Instance { get; private set; }

        public ITherapyEnvironment Environment { get; private set; }
        public ISessionHost Host { get; private set; }
        public bool PatientHold { get; private set; }
        public bool EmergencyExitActive { get; private set; }

        /// <summary>Raised whenever the scene's settings or session state may have changed.</summary>
        public event Action StateChanged;

        bool stateDirty = true;

        void Awake()
        {
            if (Instance != null && Instance != this) { Destroy(this); return; }
            Instance = this;
            DontDestroyOnLoad(gameObject);
        }

        void OnDestroy()
        {
            if (Instance == this) Instance = null;
        }

        public static void Register(ITherapyEnvironment env, ISessionHost host)
        {
            var r = Instance;
            if (r == null) return;
            r.Environment = env;
            r.Host = host;
            r.PatientHold = false;
            r.EmergencyExitActive = false;
            SessionLog.Event("EnvironmentLoaded", env != null ? env.EnvironmentId : "none");
            Telemetry.Send("scene.loaded", new Dictionary<string, object>
            {
                { "scene", env != null ? env.SceneSlug : null },
                { "unityScene", SceneManager.GetActiveScene().name },
                { "appVersion", Application.version },
                { "headset", XRRuntime.IsActive }
            });
            r.MarkDirty();
        }

        public static void Unregister(ITherapyEnvironment env)
        {
            var r = Instance;
            if (r != null && r.Environment == env) { r.Environment = null; r.Host = null; r.MarkDirty(); }
        }

        public void MarkDirty() { stateDirty = true; }

        void Update()
        {
            if (!stateDirty) return;
            stateDirty = false;
            StateChanged?.Invoke();
        }

        // ------------------------------------------------------------------ parameter changes (dashboard, plan, console)

        /// <summary>
        /// Validates and applies one change set. staleCommand = it may have waited while the headset was offline
        /// (raises are then refused). The result message goes back to the therapist.
        /// </summary>
        public ChangeResult HandleChanges(string commandId, IReadOnlyList<ParameterChange> changes, CommandOrigin origin, bool staleCommand = false)
        {
            ChangeResult r = HandleChangesInner(changes, origin, staleCommand);
            SessionLog.Command(commandId, origin.ToString(), Describe(changes), r);
            MarkDirty();
            return r;
        }

        ChangeResult HandleChangesInner(IReadOnlyList<ParameterChange> changes, CommandOrigin origin, bool stale)
        {
            if (changes == null || changes.Count == 0) return ChangeResult.Fail("The command contains no changes.");
            if (Environment == null || Host == null) return ChangeResult.Fail("No therapy scene is loaded in the headset yet.");

            bool planMode = origin == CommandOrigin.Plan;
            var sceneChanges = new List<ParameterChange>();
            bool? pause = null;
            foreach (var c in changes)
            {
                if (c.key == PauseKey)
                {
                    if (!(c.value is bool b)) return ChangeResult.Fail("'Pause the exposure' must be on or off.");
                    if (!planMode) pause = b;   // a plan never pauses anything
                }
                else sceneChanges.Add(c);
            }

            // resume rules are checked before anything is applied, so the whole command fails together
            bool willResume = false;
            if (pause == false && Host.IsPaused)
            {
                if (EmergencyExitActive || Host.PausedByPatient)
                    return ChangeResult.Fail("The patient paused or left the exercise. Only the patient can choose to continue.");
                willResume = true;
            }

            string sceneMessage = null;
            if (sceneChanges.Count > 0)
            {
                if (!Environment.ValidateChanges(sceneChanges, planMode, out bool raises, out string error))
                    return ChangeResult.Fail(error ?? "Invalid settings.");
                if (raises && !planMode)
                {
                    string refusal = CheckIntensityIncreaseAllowed(stale, willResume || pause == true);
                    if (refusal != null) return ChangeResult.Fail(refusal);
                }
                sceneMessage = Environment.ApplyChanges(sceneChanges, planMode, planMode ? "plan" : origin == CommandOrigin.Console ? "console" : "therapist");
            }

            string pauseMessage = null;
            if (pause == true && !Host.IsPaused && Host.SessionStateName == "Running")
            {
                Host.PauseFromTherapist();
                SessionLog.Event("PausedByTherapist");
                pauseMessage = "Exposure paused.";
            }
            else if (willResume)
            {
                Host.ResumeFromTherapist();
                SessionLog.Event("ResumedByTherapist");
                pauseMessage = "Exposure resumed.";
            }
            else if (pause.HasValue && sceneChanges.Count == 0)
            {
                pauseMessage = pause.Value
                    ? (Host.IsPaused ? "The exposure is already paused." : "The exposure has not started yet, so there is nothing to pause.")
                    : "The exposure is not paused.";
            }

            if (sceneMessage != null && pauseMessage != null) return ChangeResult.Ok(sceneMessage + " " + pauseMessage);
            return ChangeResult.Ok(sceneMessage ?? pauseMessage ?? "Applied.");
        }

        string CheckIntensityIncreaseAllowed(bool stale, bool pauseHandledInSameCommand)
        {
            if (stale)
                return "This change raises the exposure and may have waited while the headset was offline, so it was not applied. Send it again if it is still wanted.";
            if (EmergencyExitActive || PatientHold)
                return "The patient used the exit. Exposure stays lowered until the patient chooses to continue.";
            if (Host.SessionStateName == "Stopped")
                return "The session has finished in the headset.";
            if (Host.IsPaused && !pauseHandledInSameCommand)
                return Host.PausedByPatient
                    ? "The patient paused. Exposure can be raised again after the patient continues."
                    : "The exposure is paused. Resume first, then raise it.";
            return null;
        }

        static string Describe(IReadOnlyList<ParameterChange> changes)
        {
            if (changes == null) return "";
            var parts = new List<string>();
            foreach (var c in changes) parts.Add(c.ToString());
            return string.Join(", ", parts);
        }

        /// <summary>The configuration the scene actually runs with, including the router's pause state.</summary>
        public Dictionary<string, object> CurrentConfig()
        {
            var config = new Dictionary<string, object>();
            Environment?.FillConfig(config);
            if (Host != null) config[PauseKey] = Host.IsPaused;
            return config;
        }

        // ------------------------------------------------------------------ session actions (editor console)

        public ChangeResult Handle(SessionCommand c)
        {
            ChangeResult r = HandleInner(c);
            if (c != null) SessionLog.Command(c.commandId, "Console", c.action + (string.IsNullOrEmpty(c.stringValue) ? "" : " " + c.stringValue), r);
            MarkDirty();
            return r;
        }

        ChangeResult HandleInner(SessionCommand c)
        {
            if (c == null || string.IsNullOrEmpty(c.action)) return ChangeResult.Fail("Empty command.");
            switch (c.action)
            {
                case Actions.GetState:
                    return ChangeResult.Ok("Current state.");
                case Actions.PauseExposure:
                    return HandleChangesInner(new[] { new ParameterChange(PauseKey, true) }, CommandOrigin.Console, false);
                case Actions.ResumeExposure:
                    if (Host != null && !Host.IsPaused) return ChangeResult.Fail("The session is not paused.");
                    return HandleChangesInner(new[] { new ParameterChange(PauseKey, false) }, CommandOrigin.Console, false);
                case Actions.StopSession:
                    if (Host == null) return ChangeResult.Fail("No session is loaded.");
                    Host.StopFromTherapist("Stopped by therapist");
                    SessionLog.Event("StoppedByTherapist", c.issuedBy);
                    return ChangeResult.Ok("Session stopped.");
                case Actions.ReduceExposure:
                    return ReduceExposure();
                case Actions.ChangeScene:
                    return ChangeScene(c);
            }
            return ChangeResult.Fail($"Unknown action '{c.action}'.");
        }

        /// <summary>One stage down. Lowering never needs authorization.</summary>
        public ChangeResult ReduceExposure()
        {
            if (Environment == null) return ChangeResult.Fail("No therapy environment is loaded.");
            int target = Environment.CurrentStageId - 1;
            if (target < MinStageId()) return ChangeResult.Fail("Already at the lowest stage.");
            return HandleChangesInner(new[] { new ParameterChange("exposureStage", (double)target) }, CommandOrigin.Console, false);
        }

        ChangeResult ChangeScene(SessionCommand c)
        {
            string scene = c.stringValue;
            if (string.IsNullOrEmpty(scene)) return ChangeResult.Fail("No scene name given.");
            if (!Application.CanStreamedLevelBeLoaded(scene))
                return ChangeResult.Fail($"Scene '{scene}' is not part of this build.");
            // a scene change is an unexpected transition for the patient: treat it like an intensity increase
            if (Host != null)
            {
                string refusal = CheckIntensityIncreaseAllowed(false, false);
                if (refusal != null) return ChangeResult.Fail(refusal);
            }
            Host?.ShowPatientMessage("Your therapist is changing the environment. The view will fade for a moment.", 4f);
            ScreenFader.Ensure().FadeOutIn(() => SceneManager.LoadScene(scene), 1.2f, 0.5f);
            SessionLog.Event("SceneChange", scene);
            return ChangeResult.Ok($"Changing to {scene}.");
        }

        int MinStageId()
        {
            int min = int.MaxValue;
            if (Environment?.Stages != null) foreach (var s in Environment.Stages) min = Mathf.Min(min, s.id);
            return min == int.MaxValue ? 0 : min;
        }

        // ------------------------------------------------------------------ patient safety (local, offline-safe)

        /// <summary>
        /// The patient's emergency exit. Runs entirely on the headset: no network, no therapist, no validation.
        /// The scene moves to its calmest state behind a fade and the session pauses.
        /// </summary>
        /// <returns>False when no scene host is registered (the caller must pause locally itself).</returns>
        public bool PatientEmergencyExit(string method = "hold_menu")
        {
            if (Host == null) return false;
            if (EmergencyExitActive) return true;
            EmergencyExitActive = true;
            PatientHold = true;
            SessionLog.Event("PatientEmergencyExit", Environment != null ? Environment.EnvironmentId : null);
            Telemetry.Send("patient.stop_requested", new Dictionary<string, object>
            {
                { "method", method }, { "stage", Environment != null ? Environment.CurrentStageId : 0 }, { "emergencyExit", true }
            });
            try { Environment?.EnterSafeState("patient_exit"); }
            catch (Exception e) { Debug.LogException(e); }
            Host.PauseForEmergency("You have left the exercise. You are safe. Take your time.\n" +
                                   "When you are ready, you can continue from a calm place, or finish the session.");
            MarkDirty();
            return true;
        }

        /// <summary>
        /// The session was stopped from outside (emergency stop, withdrawn consent, revoked key): the same calm state
        /// as the patient's own exit. Calling it again changes nothing more.
        /// </summary>
        public void ForceSafeState(string message)
        {
            SessionLog.Event("SafeStateForced", message);
            PatientHold = true;
            // after the patient's own exit the scene is calm already, and a second fade would only startle
            if (!EmergencyExitActive)
            {
                try { Environment?.EnterSafeState("emergency_stop"); }
                catch (Exception e) { Debug.LogException(e); }
            }
            Host?.PauseForEmergency(message);
            Host?.ShowPatientMessage(message, 8f);
            MarkDirty();
        }

        /// <summary>The therapist's page stopped answering, or came back. The headset's own connection is fine.</summary>
        public void OnTherapistPresence(bool present)
        {
            SessionLog.Event(present ? "TherapistPresent" : "TherapistAbsent");
            Host?.ShowPatientMessage(present
                ? "Your therapist is connected again."
                : "Your therapist's screen is not connected right now. Nothing will get harder. You can pause or exit at any time.", 8f);
            MarkDirty();
        }

        /// <summary>Called when the PATIENT chooses to continue (resume button in their own menu).</summary>
        public void PatientChoseToContinue()
        {
            if (!PatientHold && !EmergencyExitActive) return;
            PatientHold = false;
            EmergencyExitActive = false;
            SessionLog.Event("PatientChoseToContinue");
            MarkDirty();
        }

        /// <summary>Called by the link when the connection drops: keep the scene stable, tell the patient.</summary>
        public void OnLinkLost()
        {
            SessionLog.Event("TherapistLinkLost");
            Host?.ShowPatientMessage("The connection to your therapist was interrupted. Nothing will change in the scene. " +
                                     "You can pause or exit at any time.", 8f);
            MarkDirty();
        }

        public void OnLinkRestored()
        {
            SessionLog.Event("TherapistLinkRestored");
            Host?.ShowPatientMessage("You are connected to your therapist again.", 4f);
            MarkDirty();
        }

        public void OnLinkEnded(string message)
        {
            SessionLog.Event("TherapistLinkEnded", message);
            Host?.ShowPatientMessage(message, 8f);
            MarkDirty();
        }

        // ------------------------------------------------------------------ state

        public SceneState BuildState()
        {
            var link = GradLink.Instance;
            var s = new SceneState
            {
                sceneName = SceneManager.GetActiveScene().name,
                sessionState = EmergencyExitActive ? "PatientExited" : Host?.SessionStateName ?? "NotStarted",
                sessionSeconds = SessionLog.SessionSeconds,
                activeExposureSeconds = Host?.ActiveExposureSeconds ?? 0f,
                exposurePaused = Host != null && Host.IsPaused,
                patientEmergencyExit = EmergencyExitActive,
                patientMustConfirmBeforeIncrease = PatientHold,
                lastSuds = Host?.LastSuds ?? -1,
                lastSudsSessionSeconds = Host?.LastSudsSessionSeconds ?? -1f,
                headsetActive = XRRuntime.IsActive,
                linkState = link != null ? link.State.ToString() : "NotConfigured",
                configJson = MiniJson.Serialize(CurrentConfig()),
                reportedAtUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
            };
            if (Environment != null)
            {
                s.environmentId = Environment.EnvironmentId;
                s.sceneSlug = Environment.SceneSlug;
                s.stageId = Environment.CurrentStageId;
                if (Environment.Stages != null)
                    foreach (var st in Environment.Stages)
                    {
                        s.availableStages.Add(st);
                        if (st.id == s.stageId) s.stageName = st.name;
                    }
                Environment.FillState(s);
            }
            return s;
        }
    }
}
