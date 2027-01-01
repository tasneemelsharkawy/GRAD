using System.Collections.Generic;
using NUnit.Framework;
using UnityEngine;

namespace MindScene.Tests
{
    /// <summary>The patient's exit and the stop from outside, without a network, a server or a real scene.</summary>
    public class RouterContractTests
    {
        class FakeHost : ISessionHost
        {
            public string State = "Running";
            public string PauseMessage;
            public int Pauses;
            public readonly List<string> Shown = new List<string>();
            public string SessionStateName => State;
            public bool IsPaused => State == "Paused";
            public bool PausedByPatient => PauseMessage != null;
            public int LastSuds => -1;
            public float LastSudsSessionSeconds => -1f;
            public float ActiveExposureSeconds => 0f;
            public void PauseFromTherapist() { State = "Paused"; }
            public void ResumeFromTherapist() { State = "Running"; }
            public void StopFromTherapist(string reason) { State = "Stopped"; }
            public void PauseForEmergency(string message) { State = "Paused"; PauseMessage = message; Pauses++; }
            public void ShowPatientMessage(string message, float seconds) { Shown.Add(message); }
        }

        class FakeScene : ITherapyEnvironment
        {
            public int Stage = 5;
            public int SafeCalls;
            public string EnvironmentId => "test";
            public string SceneSlug => "test";
            public string DisplayName => "Test";
            public IReadOnlyList<StageInfo> Stages { get; } = new List<StageInfo> { new StageInfo { id = 1, name = "One" }, new StageInfo { id = 5, name = "Five" }, new StageInfo { id = 6, name = "Six" } };
            public int CurrentStageId => Stage;
            public string LastChangeReason { get; private set; }
            public bool ValidateChanges(IReadOnlyList<ParameterChange> changes, bool planMode, out bool raises, out string error)
            {
                error = null;
                raises = (double)changes[0].value > Stage;
                return true;
            }
            public string ApplyChanges(IReadOnlyList<ParameterChange> changes, bool planMode, string reason) { Stage = (int)(double)changes[0].value; return "Applied."; }
            public void FillConfig(Dictionary<string, object> config) { config["exposureStage"] = (double)Stage; }
            public void FillState(SceneState state) { }
            public void OnSessionLinked(int plannedMinutes) { }
            public void EnterSafeState(string reason) { SafeCalls++; Stage = 1; LastChangeReason = reason; }
        }

        SessionCommandRouter router;
        FakeHost host;
        FakeScene scene;

        [SetUp]
        public void SetUp()
        {
            router = new GameObject("Router under test").AddComponent<SessionCommandRouter>();
            host = new FakeHost();
            scene = new FakeScene();
            Contract.Set(router, "Host", host);
            Contract.Set(router, "Environment", scene);
        }

        [TearDown] public void TearDown() { Object.DestroyImmediate(router.gameObject); }

        ChangeResult Send(double stage) => router.HandleChanges("test", new[] { new ParameterChange("exposureStage", stage) }, CommandOrigin.Therapist);

        [Test]
        public void PatientExit_WorksWithoutANetwork_AndTwice()
        {
            Assert.IsNull(GradLink.Instance, "no connection to a server exists in this test");
            Assert.IsTrue(router.PatientEmergencyExit());
            Assert.IsTrue(router.PatientEmergencyExit());
            Assert.AreEqual(1, scene.Stage);
            Assert.AreEqual(1, scene.SafeCalls, "holding the button again must not fade a second time");
            Assert.AreEqual("patient_exit", scene.LastChangeReason);
            Assert.AreEqual("Paused", host.State);
        }

        [Test]
        public void ForcedStop_CalmsTheScene_AndNothingCanRaiseItAgain()
        {
            router.ForceSafeState("Stopped.");
            router.ForceSafeState("Stopped.");
            Assert.AreEqual(1, scene.Stage);
            Assert.AreEqual("emergency_stop", scene.LastChangeReason);
            Assert.AreEqual("Paused", host.State);
            Assert.IsFalse(Send(5).ok, "a raise that arrives late is refused");
            Assert.IsTrue(router.PatientHold);
        }

        [Test]
        public void ForcedStop_AfterThePatientsOwnExit_DoesNotFadeAgain()
        {
            router.PatientEmergencyExit();
            router.ForceSafeState("Stopped.");
            Assert.AreEqual(1, scene.SafeCalls);
        }

        [Test]
        public void StaleRaise_IsRefused_LoweringIsNot()
        {
            var raise = new[] { new ParameterChange("exposureStage", 6) };
            Assert.IsFalse(router.HandleChanges("late", raise, CommandOrigin.Therapist, staleCommand: true).ok);
            var lower = new[] { new ParameterChange("exposureStage", 1) };
            Assert.IsTrue(router.HandleChanges("late", lower, CommandOrigin.Therapist, staleCommand: true).ok);
        }

        [Test]
        public void Pause_IsValidatedAppliedAndReported()
        {
            Assert.IsFalse(router.HandleChanges("p", new[] { new ParameterChange(SessionCommandRouter.PauseKey, "yes") }, CommandOrigin.Therapist).ok);
            Assert.IsTrue(router.HandleChanges("p", new[] { new ParameterChange(SessionCommandRouter.PauseKey, true) }, CommandOrigin.Therapist).ok);
            Assert.AreEqual(true, router.CurrentConfig()[SessionCommandRouter.PauseKey]);
        }

        [Test]
        public void TherapistAbsence_TellsThePatient_AndChangesNothing()
        {
            router.OnTherapistPresence(false);
            Assert.AreEqual(1, host.Shown.Count);
            Assert.AreEqual(5, scene.Stage);
            Assert.AreEqual("Running", host.State);
        }
    }
}
