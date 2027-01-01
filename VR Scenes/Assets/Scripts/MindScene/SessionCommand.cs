using System;
using System.Collections.Generic;

namespace MindScene
{
    /// <summary>
    /// Session-wide actions handled by SessionCommandRouter for every scene. Scene settings are not actions: the
    /// therapist dashboard sends them as parameter changes (ParameterChange), keyed exactly like the scene catalog on
    /// the backend (Backend/src/scenes/catalog.ts), and the scene validates every change itself.
    /// There is deliberately no "run code" or "set arbitrary property" action.
    /// </summary>
    public static class Actions
    {
        public const string GetState = "GetState";
        public const string PauseExposure = "PauseExposure";
        public const string ResumeExposure = "ResumeExposure";
        public const string StopSession = "StopSession";
        public const string ReduceExposure = "ReduceExposure";      // one stage down, always allowed
        public const string ChangeScene = "ChangeScene";
    }

    /// <summary>Where a change came from. It decides which safety rules apply.</summary>
    public enum CommandOrigin
    {
        /// <summary>A command from the dashboard. The backend only delivers commands the therapist approved.</summary>
        Therapist,
        /// <summary>The session plan received when pairing, applied before the exposure starts.</summary>
        Plan,
        /// <summary>The editor test console (local testing only).</summary>
        Console
    }

    /// <summary>One catalog setting and its new value (string, double, bool or null, as parsed from JSON).</summary>
    public struct ParameterChange
    {
        public string key;
        public object value;

        public ParameterChange(string key, object value)
        {
            this.key = key;
            this.value = value is float f ? (double)f : value is int n ? (double)n : value;
        }

        public override string ToString() => key + "=" + MiniJson.Serialize(value);
    }

    /// <summary>Outcome of a command or change set. A change set is applied completely or not at all.</summary>
    public class ChangeResult
    {
        public bool ok;
        public string message;

        public static ChangeResult Ok(string message) => new ChangeResult { ok = true, message = message };
        public static ChangeResult Fail(string message) => new ChangeResult { ok = false, message = message };
    }

    /// <summary>A session action from the editor console. Flat so JsonUtility can read it.</summary>
    [Serializable]
    public class SessionCommand
    {
        public string commandId;
        public string action;
        /// <summary>Scene name for ChangeScene.</summary>
        public string stringValue;
        public string issuedBy;
        public string sourceText;
    }

    [Serializable]
    public class StageInfo
    {
        public int id;
        public string name;
        public string description;
    }

    /// <summary>
    /// The ACTUAL state of the VR scene, as Unity sees it (used by the editor console and the session log).
    /// The dashboard receives the same information as the applied configuration and telemetry events.
    /// </summary>
    [Serializable]
    public class SceneState
    {
        public string environmentId;
        public string sceneSlug;
        public string sceneName;
        public int stageId;
        public string stageName;
        public List<StageInfo> availableStages = new List<StageInfo>();
        /// <summary>Current settings keyed like the backend catalog (JSON object).</summary>
        public string configJson;
        public string sessionState;          // NotStarted, Running, Paused, PatientExited, Stopped
        public float sessionSeconds;
        public float activeExposureSeconds;
        public bool exposurePaused;
        public bool patientEmergencyExit;
        public bool patientMustConfirmBeforeIncrease;
        public string patientLocation;
        public bool patientInWater;
        public bool patientFloating;
        public float patientWaterDepthMetres;
        public int lastSuds = -1;            // 0-100, -1 = none reported yet
        public float lastSudsSessionSeconds = -1f;
        public bool headsetActive;
        public string linkState;
        /// <summary>Always reported honestly: the app has no physiological sensors connected.</summary>
        public string physiologicalMonitoring = "unavailable";
        public long reportedAtUnixMs;
    }

    [Serializable]
    public class SessionEvent
    {
        public string eventName;
        public string detail;
        public float sessionSeconds;
        public long atUnixMs;
    }
}
