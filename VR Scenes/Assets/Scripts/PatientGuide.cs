using System.Collections.Generic;
using MindScene;
using UnityEngine;
using UnityEngine.UI;
#if ENABLE_INPUT_SYSTEM
using UnityEngine.InputSystem;
#endif

namespace Aquaphobia
{
    /// <summary>
    /// What the patient sees around the exposure (research brief 6.4, 6.7, 6.8):
    ///  - at the start: a consent confirmation, a short guided-breathing briefing, and a first distress rating;
    ///  - distress ratings (SUDS 0-100) that do NOT pause the exposure: after each stage change, at the therapist's
    ///    interval, and whenever the patient presses the rate button;
    ///  - comfort check-ins for cybersickness (a strong report pauses the exposure);
    ///  - a safety reminder when the patient arrives at a stage;
    ///  - the optional visual breathing guide;
    ///  - the stop signal: in a headset, a hand held above the head for 1.5 s pauses the exposure.
    /// Keyboard: E / Enter to continue, digits 0-9 (x10) or arrows + Enter to rate, 1-3 for comfort.
    /// Headset: point at a button and pull the trigger.
    /// </summary>
    public class PatientGuide : MonoBehaviour
    {
        public int breathingCycles = 3;
        [Tooltip("Seconds after arriving at a stage before the distress rating is asked.")]
        public float stageRatingDelay = 10f;
        [Tooltip("An unanswered rating panel closes after this many seconds.")]
        public float panelTimeout = 25f;
        public float handRaiseSeconds = 1.5f;

        public bool BriefingActive => step != Step.None;
        public bool PanelOpen => sudsOpen || comfortOpen || BriefingActive;

        enum Step { None, Consent, Breathing }

        UIManager ui;
        AquaphobiaEnvironment env;
        ExposureTracker tracker;
        PlayerController player;
        RectTransform root, briefing, sudsPanel, comfortPanel, breathWidget;
        Text briefTitle, briefBody, briefHint, breathLabel, sudsQuestion, sudsHint, widgetLabel;
        Image breathDisc, widgetDisc;
        Button briefButton;
        Text briefButtonText;
        readonly List<Image> sudsButtons = new List<Image>();
        Step step;
        float stepClock, panelOpenedAt, pendingSudsAt = -1f, handRaised;
        bool sudsOpen, comfortOpen, breathingSkipped;
        string sudsContext, pendingSudsContext;
        int sudsSelection = -1, lastInputFrame = -1;

        void Start()
        {
            ui = UIManager.Instance != null ? UIManager.Instance : FindAnyObjectByType<UIManager>();
            env = GetComponent<AquaphobiaEnvironment>();
            tracker = GetComponent<ExposureTracker>();
            player = env != null && EnvironmentManager.Instance != null ? EnvironmentManager.Instance.player : null;
            if (player == null) player = FindAnyObjectByType<PlayerController>();
            if (ui == null || ui.RootCanvas == null) { enabled = false; return; }

            Build();
            ui.ExperienceStarted += BeginBriefing;
            ui.SessionFinished += OnFinished;
            ui.SudsRequestHandler = () => OpenSuds("patient", "How anxious or uncomfortable are you right now?");
            if (env != null) env.StageArrived += OnStageArrived;
            if (tracker != null)
            {
                tracker.SudsPromptDue += OnSudsPromptDue;
                tracker.ComfortCheckDue += OpenComfort;
            }
        }

        void OnDestroy()
        {
            if (ui != null)
            {
                ui.ExperienceStarted -= BeginBriefing;
                ui.SessionFinished -= OnFinished;
                ui.SudsRequestHandler = null;
            }
            if (env != null) env.StageArrived -= OnStageArrived;
            if (tracker != null)
            {
                tracker.SudsPromptDue -= OnSudsPromptDue;
                tracker.ComfortCheckDue -= OpenComfort;
            }
            XRPlayerRig.RayRequested = false;
        }

        // ------------------------------------------------------------------ UI

        void Build()
        {
            var go = new GameObject("MindSceneGuide", typeof(RectTransform));
            root = (RectTransform)go.transform;
            root.SetParent(ui.RootCanvas.transform, false);
            root.anchorMin = Vector2.zero;
            root.anchorMax = Vector2.one;
            root.offsetMin = root.offsetMax = Vector2.zero;
            root.SetAsLastSibling();

            // briefing (consent, breathing)
            briefing = UiKit.Panel(root, "Briefing", new Vector2(0.5f, 0.5f), Vector2.zero, new Vector2(1000f, 640f));
            briefTitle = UiKit.Label(briefing, "", 40, new Vector2(0f, 0.84f), Vector2.one, TextAnchor.MiddleCenter, null, FontStyle.Bold);
            briefBody = UiKit.Label(briefing, "", 25, new Vector2(0f, 0.30f), new Vector2(1f, 0.84f), TextAnchor.UpperLeft);
            breathDisc = UiKit.Disc(briefing, "BreathDisc", new Vector2(0.5f, 0.42f), Vector2.zero, 200f, new Color(0.30f, 0.72f, 0.76f, 0.55f));
            breathLabel = UiKit.Label(breathDisc.transform, "", 26, Vector2.zero, Vector2.one, TextAnchor.MiddleCenter, null, FontStyle.Bold);
            briefButton = UiKit.Button(briefing, "Continue", Advance, new Vector2(0.5f, 0f), new Vector2(0f, 86f), new Vector2(520f, 66f), 26);
            briefButtonText = briefButton.GetComponentInChildren<Text>();
            briefHint = UiKit.Label(briefing, "", 19, Vector2.zero, new Vector2(1f, 0.12f), TextAnchor.MiddleCenter, UiKit.MutedText);
            briefing.gameObject.SetActive(false);

            // SUDS 0-100: eleven buttons, non-pausing
            sudsPanel = UiKit.Panel(root, "Suds", new Vector2(0.5f, 0f), new Vector2(0f, 150f), new Vector2(1180f, 250f));
            sudsQuestion = UiKit.Label(sudsPanel, "", 26, new Vector2(0f, 0.62f), Vector2.one, TextAnchor.MiddleCenter, null, FontStyle.Bold);
            for (int i = 0; i <= 10; i++)
            {
                int value = i * 10;
                var b = UiKit.Button(sudsPanel, value.ToString(), () => SubmitSuds(value), new Vector2(0.5f, 0.5f),
                    new Vector2((i - 5) * 100f, -6f), new Vector2(88f, 64f), 26);
                sudsButtons.Add((Image)b.targetGraphic);
            }
            UiKit.Label(sudsPanel, "0 = completely calm", 18, new Vector2(0f, 0f), new Vector2(0.5f, 0.3f), TextAnchor.MiddleLeft, UiKit.MutedText);
            UiKit.Label(sudsPanel, "100 = the worst anxiety you can imagine", 18, new Vector2(0.5f, 0f), new Vector2(1f, 0.3f), TextAnchor.MiddleRight, UiKit.MutedText);
            sudsHint = UiKit.Label(sudsPanel, "", 16, new Vector2(0f, -0.25f), new Vector2(1f, 0f), TextAnchor.MiddleCenter, UiKit.MutedText);
            sudsPanel.gameObject.SetActive(false);

            // comfort (cybersickness) check-in
            comfortPanel = UiKit.Panel(root, "Comfort", new Vector2(0.5f, 0f), new Vector2(0f, 150f), new Vector2(1100f, 220f));
            UiKit.Label(comfortPanel, "How does your body feel right now?", 26, new Vector2(0f, 0.6f), Vector2.one, TextAnchor.MiddleCenter, null, FontStyle.Bold);
            string[] labels = { "1  Fine", "2  A little dizzy or queasy", "3  Strongly dizzy or sick" };
            string[] levels = { "none", "mild", "strong" };
            for (int i = 0; i < 3; i++)
            {
                string level = levels[i];
                UiKit.Button(comfortPanel, labels[i], () => SubmitComfort(level), new Vector2(0.5f, 0.5f),
                    new Vector2((i - 1) * 350f, -30f), new Vector2(330f, 70f), 23);
            }
            comfortPanel.gameObject.SetActive(false);

            // breathing guide widget (therapist toggle "breathingGuide")
            breathWidget = UiKit.Panel(root, "BreathingGuide", new Vector2(0f, 0.5f), new Vector2(150f, 0f), new Vector2(220f, 250f), new Color(0.03f, 0.12f, 0.17f, 0.6f));
            widgetDisc = UiKit.Disc(breathWidget, "Disc", new Vector2(0.5f, 0.58f), Vector2.zero, 150f, new Color(0.30f, 0.72f, 0.76f, 0.6f));
            widgetLabel = UiKit.Label(breathWidget, "", 20, Vector2.zero, new Vector2(1f, 0.22f), TextAnchor.MiddleCenter);
            breathWidget.gameObject.SetActive(false);
        }

        // ------------------------------------------------------------------ briefing

        void BeginBriefing()
        {
            CloseSuds(false);
            CloseComfort();
            step = Step.Consent;
            stepClock = 0f;
            bool xr = player != null && player.XRMode;
            briefTitle.text = "Before we begin";
            briefBody.text =
                (AquaphobiaSite.Current != null ? "•  This is practice on a virtual beach. The sea may look real, but it cannot harm you.\n"
                                                : "•  This is practice in a virtual pool. The water may look real, but it cannot harm you.\n") +
                "•  Some anxiety is normal and expected. It usually rises, then settles if you stay with it.\n" +
                "•  You decide how close you go. Nothing will push you into the water.\n" +
                (xr ? "•  To pause: press the left menu button, or raise a hand above your head.\n"
                    : "•  To pause: press Esc.\n") +
                (xr ? "•  To leave straight away: hold the left menu button for one second.\n"
                    : "•  To leave straight away: hold Esc for one second.\n") +
                "•  If you feel dizzy or sick, pause and tell your therapist.";
            briefButtonText.text = "I understand, continue";
            briefHint.text = xr ? "Point at the button and pull the trigger." : "Press E or Enter to continue.";
            breathDisc.gameObject.SetActive(false);
            briefing.gameObject.SetActive(true);
            if (player != null) player.SetControlEnabled(false);
            SessionLog.Event("BriefingStarted");
        }

        void Advance()
        {
            if (lastInputFrame == Time.frameCount) return;   // a trigger can both click and count as "interact"
            lastInputFrame = Time.frameCount;
            if (step == Step.Consent)
            {
                Telemetry.Send("consent.confirmed", new Dictionary<string, object> { { "method", "headset" }, { "stage", env != null ? env.CurrentStageId : 0 } });
                step = Step.Breathing;
                stepClock = 0f;
                breathingSkipped = false;
                briefTitle.text = "A minute of calm breathing";
                briefBody.text = "Breathe in slowly through your nose as the circle grows, and out through your mouth as it shrinks. " +
                                 "You can come back to this breathing at any time during the exercise.";
                briefButtonText.text = "Skip";
                breathDisc.gameObject.SetActive(true);
            }
            else if (step == Step.Breathing)
            {
                breathingSkipped = true;
                FinishBriefing();
            }
        }

        void FinishBriefing()
        {
            float cycle = BreathCycleSeconds;
            Telemetry.Send("briefing.completed", new Dictionary<string, object>
            {
                { "breathingCycles", Mathf.Min(breathingCycles, Mathf.FloorToInt(stepClock / cycle)) },
                { "skipped", breathingSkipped }, { "seconds", Mathf.Round(stepClock) }
            });
            step = Step.None;
            briefing.gameObject.SetActive(false);
            if (ui != null && ui.State == UIState.Playing && player != null) player.SetControlEnabled(true);
            OpenSuds("pre", "Before we start: how anxious or uncomfortable are you right now?");
            var stage = env != null ? env.CurrentStage : null;
            if (stage != null) ShowReminder(stage);
        }

        static float BreathCycleSeconds => ExposureConfiguration.Active != null ? Mathf.Max(4f, ExposureConfiguration.Active.breathCycleSeconds) : 10f;

        /// <summary>0-1 size of a breathing circle: grows for the first 40% of the cycle, shrinks for the rest.</summary>
        static float BreathSize(float phase01, out bool inhale)
        {
            inhale = phase01 < 0.4f;
            float t = inhale ? phase01 / 0.4f : 1f - (phase01 - 0.4f) / 0.6f;
            return Mathf.SmoothStep(0f, 1f, t);
        }

        // ------------------------------------------------------------------ SUDS

        void OnSudsPromptDue(string context)
        {
            OpenSuds(context, "How anxious or uncomfortable are you right now?");
        }

        void OnStageArrived(AquaphobiaStage stage)
        {
            if (BriefingActive) return;
            ShowReminder(stage);
            pendingSudsAt = Time.unscaledTime + stageRatingDelay;
            pendingSudsContext = "stage";
        }

        void ShowReminder(AquaphobiaStage stage)
        {
            if (env == null || !env.Settings.safetyReminders || ui == null || string.IsNullOrEmpty(stage.reminder)) return;
            string extra = stage.feetInWater && !(player != null && player.XRMode) ? "\nPress E to dip your hand in the water." : "";
            ui.ShowToast(stage.reminder + extra, 9f);
        }

        public void OpenSuds(string context, string question)
        {
            if (ui == null || ui.State != UIState.Playing || BriefingActive) return;
            if (comfortOpen) CloseComfort();
            sudsContext = context;
            sudsSelection = -1;
            RefreshSudsButtons();
            sudsQuestion.text = question;
            bool xr = player != null && player.XRMode;
            sudsHint.text = xr ? "Point and pull the trigger. The exercise keeps going while you answer."
                               : "Keys 0-9 (x10), or arrows and Enter. The exercise keeps going while you answer.";
            sudsPanel.gameObject.SetActive(true);
            sudsOpen = true;
            panelOpenedAt = Time.unscaledTime;
            pendingSudsAt = -1f;
        }

        void SubmitSuds(int value)
        {
            if (!sudsOpen || lastInputFrame == Time.frameCount) return;
            lastInputFrame = Time.frameCount;
            tracker?.RecordSuds(value, sudsContext);
            CloseSuds(false);
            ui?.ShowToast("Thank you.", 1.5f);
        }

        void CloseSuds(bool timedOut)
        {
            if (sudsOpen && timedOut)
                SessionLog.Event("SudsPromptUnanswered", sudsContext);
            sudsOpen = false;
            if (sudsPanel != null) sudsPanel.gameObject.SetActive(false);
        }

        void RefreshSudsButtons()
        {
            for (int i = 0; i < sudsButtons.Count; i++)
                sudsButtons[i].color = i == sudsSelection ? UiKit.AccentColor : UiKit.ButtonColor;
        }

        // ------------------------------------------------------------------ comfort (cybersickness)

        void OpenComfort()
        {
            if (ui == null || ui.State != UIState.Playing || BriefingActive || sudsOpen) return;
            comfortPanel.gameObject.SetActive(true);
            comfortOpen = true;
            panelOpenedAt = Time.unscaledTime;
        }

        void SubmitComfort(string level)
        {
            if (!comfortOpen || lastInputFrame == Time.frameCount) return;
            lastInputFrame = Time.frameCount;
            CloseComfort();
            bool strong = level == "strong";
            Telemetry.Send("cybersickness.reported", new Dictionary<string, object>
            {
                { "level", level }, { "stage", env != null ? env.CurrentStageId : 0 },
                { "activeSeconds", tracker != null ? Mathf.Round(tracker.ActiveSeconds) : 0f }, { "pausedForPatient", strong }
            });
            if (strong)
                ui?.PauseFromPatientSignal("Let's take a break. Close your eyes or look at a still point, and breathe slowly.\n\n" +
                                           "Your therapist has been told. Continue only if you feel well again, or finish the session.");
            else if (level == "mild")
                ui?.ShowToast("Thank you. Look at something still and breathe slowly. If it gets worse, pause and tell your therapist.", 7f);
            else ui?.ShowToast("Thank you.", 1.5f);
        }

        void CloseComfort()
        {
            comfortOpen = false;
            if (comfortPanel != null) comfortPanel.gameObject.SetActive(false);
        }

        void OnFinished(string reason)
        {
            CloseSuds(false);
            CloseComfort();
            step = Step.None;
            if (briefing != null) briefing.gameObject.SetActive(false);
            pendingSudsAt = -1f;
        }

        // ------------------------------------------------------------------ per frame

        void Update()
        {
            if (ui == null) return;
            bool playing = ui.State == UIState.Playing;
            if (root != null) root.gameObject.SetActive(playing);
            XRPlayerRig.RayRequested = playing && PanelOpen;
            if (!playing) { handRaised = 0f; return; }

            if (BriefingActive) UpdateBriefing();
            else
            {
                if (pendingSudsAt > 0f && Time.unscaledTime >= pendingSudsAt && !sudsOpen && !comfortOpen)
                    OpenSuds(pendingSudsContext, "How anxious or uncomfortable are you right now?");
                if ((sudsOpen || comfortOpen) && Time.unscaledTime - panelOpenedAt > panelTimeout)
                {
                    CloseSuds(true);
                    CloseComfort();
                }
                if (sudsOpen) ReadSudsKeys();
                if (comfortOpen) ReadComfortKeys();
                UpdateStopSignal();
            }
            UpdateBreathingWidget();
        }

        void UpdateBriefing()
        {
            if (player != null && player.ControlEnabled) player.SetControlEnabled(false);
            stepClock += Time.unscaledDeltaTime;
            if (GameInput.InteractPressed || EnterPressed()) Advance();
            if (step != Step.Breathing) return;
            float cycle = BreathCycleSeconds;
            float size = BreathSize((stepClock % cycle) / cycle, out bool inhale);
            breathDisc.rectTransform.sizeDelta = Vector2.one * Mathf.Lerp(110f, 260f, size);
            breathLabel.text = inhale ? "Breathe in" : "Breathe out";
            if (stepClock >= cycle * breathingCycles) FinishBriefing();
        }

        void UpdateBreathingWidget()
        {
            bool show = env != null && env.Settings.breathingGuide && !BriefingActive;
            if (breathWidget.gameObject.activeSelf != show) breathWidget.gameObject.SetActive(show);
            if (!show) return;
            float phase = AquaphobiaAudioDirector.BreathCycle01;
            if (phase < 0f) phase = (Time.unscaledTime % BreathCycleSeconds) / BreathCycleSeconds;
            float size = BreathSize(phase, out bool inhale);
            widgetDisc.rectTransform.sizeDelta = Vector2.one * Mathf.Lerp(70f, 160f, size);
            widgetLabel.text = inhale ? "Breathe in" : "Breathe out";
        }

        void UpdateStopSignal()
        {
            var rig = XRPlayerRig.Instance;
            if (player == null || !player.XRMode || rig == null || !rig.HandsTracked || player.playerCamera == null)
            {
                handRaised = 0f;
                return;
            }
            float head = player.playerCamera.transform.position.y;
            bool raised = rig.LeftHandPosition.y > head + 0.15f || rig.RightHandPosition.y > head + 0.15f;
            if (!raised || PanelOpen) { handRaised = 0f; return; }
            handRaised += Time.unscaledDeltaTime;
            if (handRaised > 0.5f && handRaised < handRaiseSeconds) ui.ShowToast("Keep your hand up to pause...", 0.4f);
            if (handRaised < handRaiseSeconds) return;
            handRaised = 0f;
            Telemetry.Send("patient.stop_requested", new Dictionary<string, object>
            {
                { "method", "hand_raised" }, { "stage", env != null ? env.CurrentStageId : 0 }, { "emergencyExit", false }
            });
            SessionLog.Event("PatientStopSignal", "hand raised");
            Haptics.Pulse(0.3f, 0.15f);
            ui.PauseFromPatientSignal("You raised your hand, so the exercise is paused. You are safe.\n\n" +
                                      "Your therapist has been told. Continue when you are ready, or finish the session.");
        }

        // ------------------------------------------------------------------ keyboard

        void ReadSudsKeys()
        {
#if ENABLE_INPUT_SYSTEM
            var k = Keyboard.current;
            if (k == null) return;
            for (int d = 0; d <= 9; d++)
            {
                var key = k[d == 0 ? Key.Digit0 : Key.Digit1 + (d - 1)];   // Digit0 comes after Digit9 in the enum
                var pad = k[Key.Numpad0 + d];
                if ((key != null && key.wasPressedThisFrame) || (pad != null && pad.wasPressedThisFrame)) { SubmitSuds(d * 10); return; }
            }
            if (k.rightArrowKey.wasPressedThisFrame) { sudsSelection = Mathf.Min(10, sudsSelection < 0 ? 5 : sudsSelection + 1); RefreshSudsButtons(); }
            if (k.leftArrowKey.wasPressedThisFrame) { sudsSelection = Mathf.Max(0, sudsSelection < 0 ? 5 : sudsSelection - 1); RefreshSudsButtons(); }
            if ((k.enterKey.wasPressedThisFrame || k.numpadEnterKey.wasPressedThisFrame) && sudsSelection >= 0) SubmitSuds(sudsSelection * 10);
#endif
        }

        void ReadComfortKeys()
        {
#if ENABLE_INPUT_SYSTEM
            var k = Keyboard.current;
            if (k == null) return;
            if (k.digit1Key.wasPressedThisFrame || k.numpad1Key.wasPressedThisFrame) SubmitComfort("none");
            else if (k.digit2Key.wasPressedThisFrame || k.numpad2Key.wasPressedThisFrame) SubmitComfort("mild");
            else if (k.digit3Key.wasPressedThisFrame || k.numpad3Key.wasPressedThisFrame) SubmitComfort("strong");
#endif
        }

        static bool EnterPressed()
        {
#if ENABLE_INPUT_SYSTEM
            var k = Keyboard.current;
            return k != null && (k.enterKey.wasPressedThisFrame || k.numpadEnterKey.wasPressedThisFrame);
#else
            return Input.GetKeyDown(KeyCode.Return);
#endif
        }
    }
}
