using System;
using System.Collections.Generic;
using MindScene;
using UnityEngine;

namespace Aquaphobia
{
    /// <summary>
    /// Exposure monitoring for the therapist (research brief 6.4-6.6): distress ratings (SUDS 0-100) with their
    /// stage, active exposure time, time in each stage, and a summary when a stage ends (first, peak and last SUDS).
    /// Everything is sent as telemetry and written to the local session log. Nothing here changes the exposure:
    /// progression is always the therapist's decision.
    /// </summary>
    public class ExposureTracker : MonoBehaviour
    {
        [Tooltip("Ask how the body feels (cybersickness) after this many seconds of active exposure, then again at the same interval.")]
        public float comfortCheckSeconds = 300f;

        public int LastSuds { get; private set; } = -1;
        public float LastSudsSessionSeconds { get; private set; } = -1f;
        /// <summary>Seconds the exposure has been running (paused time and menus excluded).</summary>
        public float ActiveSeconds { get; private set; }
        public float StageSeconds => stageSeconds;

        /// <summary>The guide shows the SUDS panel when this fires (context: stage, interval).</summary>
        public event Action<string> SudsPromptDue;
        public event Action ComfortCheckDue;

        AquaphobiaEnvironment env;
        UIManager ui;
        FeedbackManager feedback;
        GazeTargets gaze;
        int stage;
        float stageSeconds, nextSudsPrompt = -1f, nextComfortCheck;
        readonly List<int> stageSuds = new List<int>();
        bool started;

        void Start()
        {
            env = GetComponent<AquaphobiaEnvironment>();
            gaze = GetComponent<GazeTargets>();
            ui = UIManager.Instance != null ? UIManager.Instance : FindAnyObjectByType<UIManager>();
            feedback = FeedbackManager.Instance != null ? FeedbackManager.Instance : FindAnyObjectByType<FeedbackManager>();
            if (env != null)
            {
                env.StageChanged += OnStageChanged;
                stage = env.CurrentStageId;
            }
            if (ui != null)
            {
                ui.ExperienceStarted += OnExperienceStarted;
                ui.Paused += OnPaused;
                ui.Resumed += OnResumed;
                ui.SessionFinished += OnSessionFinished;
                ui.PostSessionSubmitted += OnPostSession;
            }
            if (feedback != null) feedback.RatingAdded += OnRatingAdded;
        }

        void OnDestroy()
        {
            if (env != null) env.StageChanged -= OnStageChanged;
            if (ui != null)
            {
                ui.ExperienceStarted -= OnExperienceStarted;
                ui.Paused -= OnPaused;
                ui.Resumed -= OnResumed;
                ui.SessionFinished -= OnSessionFinished;
                ui.PostSessionSubmitted -= OnPostSession;
            }
            if (feedback != null) feedback.RatingAdded -= OnRatingAdded;
        }

        void Update()
        {
            if (!started || ui == null || ui.State != UIState.Playing) return;
            float dt = Time.unscaledDeltaTime;
            ActiveSeconds += dt;
            stageSeconds += dt;

            float interval = env != null ? env.Settings.sudsPromptSeconds : 0f;
            if (interval >= 1f)
            {
                if (nextSudsPrompt < 0f) nextSudsPrompt = ActiveSeconds + interval;
                if (ActiveSeconds >= nextSudsPrompt)
                {
                    nextSudsPrompt = ActiveSeconds + interval;
                    SudsPromptDue?.Invoke("interval");
                }
            }
            else nextSudsPrompt = -1f;

            if (comfortCheckSeconds > 0f && ActiveSeconds >= nextComfortCheck)
            {
                nextComfortCheck = ActiveSeconds + comfortCheckSeconds;
                ComfortCheckDue?.Invoke();
            }
        }

        // ------------------------------------------------------------------ session flow

        void OnExperienceStarted()
        {
            started = true;
            ActiveSeconds = 0f;
            stageSeconds = 0f;
            stageSuds.Clear();
            LastSuds = -1;
            LastSudsSessionSeconds = -1f;
            nextSudsPrompt = -1f;
            nextComfortCheck = comfortCheckSeconds;
            stage = env != null ? env.CurrentStageId : 1;
            var s = AquaphobiaStage.Get(stage);
            Telemetry.Send("scene.started", new Dictionary<string, object>
            {
                { "stage", stage }, { "label", s != null ? s.name : null }, { "headset", XRRuntime.IsActive },
                { "plannedMinutes", ExposureConfiguration.Active != null ? ExposureConfiguration.Active.scenarioDurationMinutes : 0f }
            });
        }

        void OnPaused(string source)
        {
            Telemetry.Send("scene.paused", new Dictionary<string, object> { { "by", source }, { "stage", stage }, { "activeSeconds", ActiveSeconds } });
        }

        void OnResumed()
        {
            Telemetry.Send("scene.resumed", new Dictionary<string, object> { { "stage", stage }, { "activeSeconds", ActiveSeconds } });
        }

        void OnSessionFinished(string reason)
        {
            if (!started) return;
            SendSummary(stage, "session_end");
            Telemetry.Send("scene.stopped", new Dictionary<string, object>
            {
                { "reason", reason }, { "stage", stage }, { "activeSeconds", ActiveSeconds }, { "lastSuds", LastSuds >= 0 ? (object)LastSuds : null }
            });
            started = false;
        }

        void OnPostSession(PostSessionFeedback fb)
        {
            if (fb == null || fb.skipped) return;
            // the post-session form uses 0-10; reported on the SUDS scale with the original value alongside
            Telemetry.Send("suds.reported", new Dictionary<string, object>
            {
                { "suds", fb.overallDiscomfort * 10 }, { "stage", stage }, { "context", "post" },
                { "scale", "post-session form 0-10, multiplied by 10" }, { "rawRating", fb.overallDiscomfort },
                { "senseOfControl", fb.senseOfControl }, { "hardest", string.Join(", ", fb.hardestAspects) }
            });
        }

        void OnStageChanged(int from, int to, string reason)
        {
            if (started) SendSummary(from, reason);
            stage = to;
            stageSeconds = 0f;
            stageSuds.Clear();
            gaze?.ResetStageDwell();
            var s = AquaphobiaStage.Get(to);
            Telemetry.Send("stage.changed", new Dictionary<string, object>
            {
                { "from", from }, { "to", to }, { "label", s != null ? s.name : null }, { "reason", reason },
                { "activeSeconds", ActiveSeconds }
            });
        }

        void SendSummary(int stageId, string endedBy)
        {
            if (stageSeconds < 1f && stageSuds.Count == 0) return;
            var s = AquaphobiaStage.Get(stageId);
            var data = new Dictionary<string, object>
            {
                { "stage", stageId }, { "label", s != null ? s.name : null }, { "seconds", Mathf.Round(stageSeconds) },
                { "endedBy", endedBy }, { "sudsCount", stageSuds.Count }
            };
            if (stageSuds.Count > 0)
            {
                int peak = 0;
                foreach (int v in stageSuds) peak = Mathf.Max(peak, v);
                data["sudsFirst"] = stageSuds[0];
                data["sudsPeak"] = peak;
                data["sudsLast"] = stageSuds[stageSuds.Count - 1];
            }
            if (gaze != null) data["gazeSeconds"] = Mathf.Round(gaze.StageDwellSeconds);
            Telemetry.Send("stage.summary", data);
        }

        // ------------------------------------------------------------------ ratings

        /// <summary>A SUDS rating from the headset panel (0-100).</summary>
        public void RecordSuds(int suds, string context)
        {
            suds = Mathf.Clamp(suds, 0, 100);
            if (feedback != null && feedback.SessionActive) feedback.AddSudsRating(suds, context);
            Register(suds, context, null);
        }

        void OnRatingAdded(DiscomfortEntry e)
        {
            if (e == null || e.suds >= 0) return;   // SUDS ratings are registered by RecordSuds
            Register(e.rating * 10, "rating_0_10_" + e.source, e.rating);
        }

        void Register(int suds, string context, int? raw)
        {
            LastSuds = suds;
            LastSudsSessionSeconds = SessionLog.SessionSeconds;
            if (context != "pre") stageSuds.Add(suds);
            var data = new Dictionary<string, object>
            {
                { "suds", suds }, { "stage", stage }, { "context", context }, { "activeSeconds", Mathf.Round(ActiveSeconds) }
            };
            if (raw.HasValue) { data["rawRating"] = raw.Value; data["scale"] = "0-10, multiplied by 10"; }
            Telemetry.Send("suds.reported", data);
            SessionCommandRouter.Instance?.MarkDirty();
        }
    }
}
