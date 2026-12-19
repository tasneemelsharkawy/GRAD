using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Events;
using UnityEngine.EventSystems;
using UnityEngine.UI;
#if ENABLE_INPUT_SYSTEM
using UnityEngine.InputSystem.UI;
#endif

namespace Aquaphobia
{
    public enum UIState { MainMenu, Playing, Paused, Rating, PostSession, ThankYou }

    /// <summary>
    /// Builds and drives all UI in code (no scene wiring needed): main menu, settings, HUD, pause menu,
    /// optional discomfort rating, post-session feedback. Also owns the session flow.
    /// Esc pauses at any time during the experience; the pause menu always offers Resume, Finish and Quit.
    /// </summary>
    public class UIManager : MonoBehaviour
    {
        public static UIManager Instance { get; private set; }

        /// <summary>The root canvas (XRPlayerRig moves it into world space in a headset).</summary>
        public Canvas RootCanvas { get; private set; }
        /// <summary>Who paused: "patient", "therapist" or "emergency". Empty while not paused.</summary>
        public string PauseSource { get; private set; } = "";

        public PlayerController player;
        public EnvironmentManager environment;
        public FeedbackManager feedback;
        public WaterController water;

        public UIState State { get; private set; } = UIState.MainMenu;

        // MindWell hooks: the session guide, exposure tracker and pairing panel build on these
        public event System.Action ExperienceStarted;
        /// <summary>Raised with the pause source: patient, therapist or emergency.</summary>
        public event System.Action<string> Paused;
        public event System.Action Resumed;
        /// <summary>Raised with the reason when the session ends (before the post-session questions).</summary>
        public event System.Action<string> SessionFinished;
        public event System.Action<PostSessionFeedback> PostSessionSubmitted;
        /// <summary>When set, the rate button (R, or B/Y on the controllers) opens this instead of the 0-10 screen.</summary>
        public System.Action SudsRequestHandler;
        public GameObject MainMenuScreen => mainMenu;
        public Font UiFont => font;

        // palette: calm, low-contrast teal
        static readonly Color PanelColor = new Color(0.04f, 0.10f, 0.12f, 0.94f);
        static readonly Color ButtonColor = new Color(0.13f, 0.38f, 0.43f, 1f);
        static readonly Color AccentColor = new Color(0.30f, 0.72f, 0.76f, 1f);
        static readonly Color TextColor = new Color(0.88f, 0.96f, 0.96f, 1f);
        static readonly Color MutedText = new Color(0.62f, 0.76f, 0.78f, 1f);
        static readonly Color SliderBg = new Color(0.10f, 0.22f, 0.25f, 1f);

        Font font;
        Transform canvasT;
        GameObject hudRoot, mainMenu, settingsScreen, pauseScreen, ratingScreen, postScreen, thanksScreen;
        Text promptText, toastText, hudInfoText, depthText, depthBadgeText, pauseInfoText, statsText, thanksText, ratingValueText, menuScenarioText;
        GameObject depthPanel, depthBadgePanel, promptPanel, feelingPanel;
        Button ratingSubmit;
        readonly List<Image> ratingButtons = new List<Image>();
        Slider psDiscomfort, psControl;
        readonly List<Toggle> psToggles = new List<Toggle>();
        InputField psComments;

        UIState settingsReturn = UIState.MainMenu;
        UIState ratingReturn = UIState.Playing;
        bool settingsOpen;
        string participantCode = "";
        int selectedRating = -1;
        string ratingSource = "participant";
        float toastUntil, hudTimer, fpsTimer;
        int fpsFrames;
        bool showStats;

        // ------------------------------------------------------------------ lifecycle

        void Awake()
        {
            Instance = this;
            font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            BuildUI();
        }

        void Start()
        {
            if (player == null) player = FindAnyObjectByType<PlayerController>();
            if (environment == null) environment = EnvironmentManager.Instance != null ? EnvironmentManager.Instance : FindAnyObjectByType<EnvironmentManager>();
            if (feedback == null) feedback = FindAnyObjectByType<FeedbackManager>();
            if (water == null) water = WaterController.Instance != null ? WaterController.Instance : FindAnyObjectByType<WaterController>();

            if (feedback != null) feedback.PromptRequested += OnPromptRequested;
            if (environment != null) environment.ScenarioDurationReached += OnDurationReached;

            ApplyAudioSettings();
            ShowMainMenu();
        }

        void OnDestroy()
        {
            if (feedback != null) feedback.PromptRequested -= OnPromptRequested;
            if (environment != null) environment.ScenarioDurationReached -= OnDurationReached;
            if (Instance == this) Instance = null;
        }

        void Update()
        {
            if (GameInput.StatsPressed) { showStats = !showStats; statsText.gameObject.SetActive(showStats); }
            UpdateStats();

            switch (State)
            {
                case UIState.Playing:
                    if (GameInput.PausePressed) Pause();
                    else if (GameInput.RatePressed && RatingEnabled)
                    {
                        if (SudsRequestHandler != null) SudsRequestHandler();
                        else OpenRating("participant", UIState.Playing);
                    }
                    UpdateHud();
                    break;
                case UIState.Paused:
                    if (GameInput.PausePressed)
                    {
                        if (settingsOpen) CloseSettings(); else Resume();
                    }
                    break;
                case UIState.Rating:
                    if (GameInput.PausePressed) CloseRating();
                    break;
                case UIState.MainMenu:
                    if (settingsOpen && GameInput.PausePressed) CloseSettings();
                    break;
            }

            if (toastText != null && toastText.gameObject.activeSelf && Time.unscaledTime > toastUntil)
                toastText.gameObject.SetActive(false);
        }

        bool RatingEnabled => ExposureConfiguration.Active == null || ExposureConfiguration.Active.enableDiscomfortRating;

        // ------------------------------------------------------------------ public helpers

        public void SetPrompt(string text)
        {
            if (promptText == null) return;
            if (string.IsNullOrEmpty(text))
            {
                promptText.gameObject.SetActive(false);
                promptPanel.SetActive(false);
                return;
            }
            promptText.text = text;
            promptText.gameObject.SetActive(true);
            promptPanel.SetActive(true);
        }

        public void ShowToast(string message, float seconds)
        {
            if (toastText == null) return;
            toastText.text = message;
            toastText.gameObject.SetActive(true);
            toastUntil = Time.unscaledTime + seconds;
        }

        // ------------------------------------------------------------------ flow

        void ShowOnly(GameObject screen, bool hud)
        {
            foreach (var g in new[] { mainMenu, settingsScreen, pauseScreen, ratingScreen, postScreen, thanksScreen })
                if (g != null) g.SetActive(g == screen);
            if (hudRoot != null) hudRoot.SetActive(hud);
        }

        void SetCursor(bool gameplay)
        {
            Cursor.lockState = gameplay ? CursorLockMode.Locked : CursorLockMode.None;
            Cursor.visible = !gameplay;
        }

        void SetPaused(bool paused)
        {
            Time.timeScale = paused ? 0f : 1f;
            AudioListener.pause = paused;
        }

        public void ShowMainMenu()
        {
            State = UIState.MainMenu;
            settingsOpen = false;
            SetPaused(false);
            if (player != null) player.SetControlEnabled(false);
            if (environment != null) environment.ResetToStart();
            if (menuScenarioText != null && ExposureConfiguration.Active != null)
                menuScenarioText.text = "Scenario: " + ExposureConfiguration.Active.scenarioName;
            ShowOnly(mainMenu, false);
            SetCursor(false);
        }

        public void StartExperience()
        {
            if (feedback != null)
            {
                feedback.participantCode = participantCode;
                feedback.BeginSession();
            }
            if (environment != null) environment.BeginScenario();
            State = UIState.Playing;
            SetPaused(false);
            ShowOnly(null, true);
            if (player != null) player.SetControlEnabled(true);
            SetCursor(true);
            MindWell.SessionLog.BeginSession();
            if (player != null) player.RecalibrateXRHeight();
            ShowToast(player != null && player.XRMode
                ? "You are in control. The left menu button pauses. Hold it for one second to leave the exercise."
                : "You are in control. Esc pauses at any time. Hold Esc for one second to leave the exercise.", 6f);
            ExperienceStarted?.Invoke();
        }

        void Pause() { PauseWithSource("patient"); }

        void PauseWithSource(string source)
        {
            PauseSource = source;
            if (source == "patient") MindWell.SessionLog.Event("PausedByPatient");
            State = UIState.Paused;
            SetPaused(true);
            if (player != null) player.SetControlEnabled(false);
            SetPrompt(null);
            if (pauseInfoText != null && environment != null) pauseInfoText.text = environment.GetScenarioInfoText();
            ShowOnly(pauseScreen, true);
            SetCursor(false);
            Paused?.Invoke(source);
        }

        /// <summary>Patient-initiated resume: also confirms they choose to continue after an exit.</summary>
        void Resume()
        {
            if (MindWell.SessionCommandRouter.Instance != null) MindWell.SessionCommandRouter.Instance.PatientChoseToContinue();
            if (State == UIState.Paused) MindWell.SessionLog.Event("ResumedByPatient");
            ResumeInternal();
        }

        void ResumeInternal()
        {
            bool wasPaused = State == UIState.Paused;
            PauseSource = "";
            settingsOpen = false;
            State = UIState.Playing;
            SetPaused(false);
            ShowOnly(null, true);
            if (player != null) player.SetControlEnabled(true);
            SetCursor(true);
            if (wasPaused) Resumed?.Invoke();
        }

        void OpenSettings()
        {
            settingsReturn = State;
            settingsOpen = true;
            ShowOnly(settingsScreen, State != UIState.MainMenu);
        }

        void CloseSettings()
        {
            settingsOpen = false;
            if (settingsReturn == UIState.MainMenu) ShowOnly(mainMenu, false);
            else ShowOnly(pauseScreen, true);
            if (player != null) player.ApplySettings();
        }

        void OpenRating(string source, UIState returnTo)
        {
            ratingSource = source;
            ratingReturn = returnTo;
            selectedRating = -1;
            RefreshRatingButtons();
            State = UIState.Rating;
            SetPaused(true);
            if (player != null) player.SetControlEnabled(false);
            SetPrompt(null);
            ShowOnly(ratingScreen, true);
            SetCursor(false);
        }

        void CloseRating()
        {
            if (ratingReturn == UIState.Paused)
            {
                State = UIState.Paused;
                ShowOnly(pauseScreen, true);
            }
            else Resume();
        }

        void SubmitRating()
        {
            if (selectedRating >= 0 && feedback != null) feedback.AddDiscomfortRating(selectedRating, ratingSource);
            CloseRating();
        }

        void OnPromptRequested()
        {
            if (State == UIState.Playing && RatingEnabled) OpenRating("prompt", UIState.Playing);
        }

        void OnDurationReached()
        {
            if (State == UIState.Playing)
                ShowToast("The planned time for this scenario has been reached. You can keep going or finish whenever you like (Esc).", 10f);
        }

        // ------------------------------------------------------------------ therapist and safety hooks (MindWell)

        public void PauseFromTherapist()
        {
            if (State != UIState.Playing && State != UIState.Rating) return;
            PauseWithSource("therapist");
            if (pauseInfoText != null)
                pauseInfoText.text = "Your therapist has paused the exercise. Nothing will change while paused.\n\n" + pauseInfoText.text;
        }

        public void ResumeFromTherapist()
        {
            if (State == UIState.Paused && PauseSource == "therapist") ResumeInternal();
        }

        public void StopFromTherapist(string reason = "Stopped by therapist")
        {
            if (State == UIState.Playing || State == UIState.Paused || State == UIState.Rating)
                FinishSession(reason);
        }

        /// <summary>The patient's stop signal (a raised hand) or a strong discomfort report: pause with a calm message.</summary>
        public void PauseFromPatientSignal(string message)
        {
            if (State != UIState.Playing && State != UIState.Rating) return;
            PauseWithSource("patient");
            if (pauseInfoText != null) pauseInfoText.text = message;
        }

        /// <summary>Emergency exit: pause with a calm message. The patient alone decides to continue or finish.</summary>
        public void PauseForEmergency(string message)
        {
            if (State == UIState.MainMenu || State == UIState.PostSession || State == UIState.ThankYou) return;
            PauseWithSource("emergency");
            if (pauseInfoText != null) pauseInfoText.text = message;
        }

        public string SessionStateName
        {
            get
            {
                switch (State)
                {
                    case UIState.Playing: return "Running";
                    case UIState.Paused:
                    case UIState.Rating: return "Paused";
                    case UIState.PostSession:
                    case UIState.ThankYou: return "Stopped";
                    default: return "NotStarted";
                }
            }
        }

        void FinishSession(string reason)
        {
            MindWell.SessionLog.Event("SessionFinished", reason);
            SessionFinished?.Invoke(reason);
            if (environment != null) environment.EndScenario();
            if (feedback != null) feedback.EndSession(reason);
            State = UIState.PostSession;
            SetPaused(true);
            if (player != null) player.SetControlEnabled(false);
            SetPrompt(null);
            ResetPostForm();
            ShowOnly(postScreen, false);
            SetCursor(false);
        }

        void SubmitPostSession(bool skip)
        {
            string path = null;
            var fb = new PostSessionFeedback { skipped = skip };
            if (!skip)
            {
                fb.overallDiscomfort = Mathf.RoundToInt(psDiscomfort.value);
                fb.senseOfControl = Mathf.RoundToInt(psControl.value);
                foreach (var t in psToggles)
                    if (t.isOn) fb.hardestAspects.Add(t.GetComponentInChildren<Text>().text);
                fb.comments = psComments.text;
            }
            if (feedback != null) path = feedback.SubmitPostSession(fb);
            PostSessionSubmitted?.Invoke(fb);

            State = UIState.ThankYou;
            thanksText.text = "Thank you. Your session has ended.\n\n" +
                (string.IsNullOrEmpty(path) ? "The session could not be saved." : "Saved to:\n" + path);
            ShowOnly(thanksScreen, false);
        }

        void QuitApp()
        {
            if (feedback != null && feedback.SessionActive) feedback.EndSession("Quit by participant");
            SetPaused(false);
#if UNITY_EDITOR
            UnityEditor.EditorApplication.isPlaying = false;
#else
            Application.Quit();
#endif
        }

        // ------------------------------------------------------------------ settings

        void ApplyAudioSettings()
        {
            AudioListener.volume = PlayerPrefs.GetFloat("aq_volume", 1f);
        }

        // ------------------------------------------------------------------ HUD

        void UpdateHud()
        {
            hudTimer -= Time.unscaledDeltaTime;
            if (hudTimer > 0f) return;
            hudTimer = 0.25f;

            bool show = PlayerPrefs.GetInt("aq_hud", 1) == 1;
            hudInfoText.gameObject.SetActive(show);
            if (show && environment != null)
            {
                int m = Mathf.FloorToInt(environment.ScenarioElapsed / 60f);
                int s = Mathf.FloorToInt(environment.ScenarioElapsed % 60f);
                hudInfoText.text = $"{environment.CurrentZone}   |   {m:00}:{s:00}\nEsc: pause   R: rate discomfort";
            }

            var cfg = ExposureConfiguration.Active;
            bool depthOn = cfg != null && cfg.showDepthReadout && water != null && player != null;
            depthText.gameObject.SetActive(false);
            depthBadgeText.gameObject.SetActive(false);
            depthPanel.SetActive(false);
            depthBadgePanel.SetActive(false);
            if (depthOn)
            {
                bool inWater = player.InWater;
                float dist = water.DistanceToPoolXZ(player.FeetPosition);
                if (inWater || dist <= 4f)
                {
                    float d = inWater ? player.CurrentDepth : water.GetDepthAt(water.ClampToPool(player.FeetPosition));
                    depthText.text = (inWater ? "Depth: " : AquaphobiaSite.Current != null ? "Water depth: " : "Pool depth: ") + d.ToString("0.0") + " m";
                    depthText.gameObject.SetActive(true);
                    depthPanel.SetActive(true);
                    if (inWater)
                    {
                        depthBadgeText.text = d.ToString("0.0") + " m\nCurrent Depth";
                        depthBadgeText.gameObject.SetActive(true);
                        depthBadgePanel.SetActive(true);
                    }
                }

            }

            // The quick-feeling buttons are independent of the depth readout, so they show whenever rating is enabled.
            feelingPanel.SetActive(RatingEnabled);
        }

        void UpdateStats()
        {
            fpsFrames++;
            fpsTimer += Time.unscaledDeltaTime;
            if (fpsTimer >= 0.5f)
            {
                if (showStats)
                    statsText.text = $"{fpsFrames / fpsTimer:0} fps   {fpsTimer / fpsFrames * 1000f:0.0} ms";
                fpsFrames = 0;
                fpsTimer = 0f;
            }
        }

        // ------------------------------------------------------------------ UI construction

        void BuildUI()
        {
            EnsureEventSystem();

            var cgo = new GameObject("UI Canvas", typeof(RectTransform), typeof(Canvas), typeof(CanvasScaler), typeof(GraphicRaycaster));
            cgo.transform.SetParent(transform, false);
            var canvas = cgo.GetComponent<Canvas>();
            canvas.renderMode = RenderMode.ScreenSpaceOverlay;
            RootCanvas = canvas;
            canvas.sortingOrder = 100;
            var scaler = cgo.GetComponent<CanvasScaler>();
            scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;
            scaler.referenceResolution = new Vector2(1920f, 1080f);
            scaler.matchWidthOrHeight = 0.5f;
            canvasT = cgo.transform;

            BuildHud();
            BuildMainMenu();
            BuildSettings();
            BuildPause();
            BuildRating();
            BuildPostSession();
            BuildThanks();
        }

        void EnsureEventSystem()
        {
            if (FindAnyObjectByType<EventSystem>() != null) return;
            var go = new GameObject("EventSystem", typeof(EventSystem));
#if ENABLE_INPUT_SYSTEM
            go.AddComponent<InputSystemUIInputModule>();
#else
            go.AddComponent<StandaloneInputModule>();
#endif
        }

        void BuildHud()
        {
            hudRoot = new GameObject("HUD", typeof(RectTransform));
            hudRoot.transform.SetParent(canvasT, false);
            Stretch((RectTransform)hudRoot.transform, 0, 0, 0, 0);

            hudInfoText = AnchoredText(hudRoot.transform, "Info", new Vector2(1f, 1f), new Vector2(-24f, -20f), new Vector2(620f, 58f), TextAnchor.UpperRight, 18);

            var depthBackground = NewImage(hudRoot.transform, "DepthPanel", new Color(0.05f, 0.12f, 0.16f, 0.72f));
            depthBackground.rectTransform.anchorMin = depthBackground.rectTransform.anchorMax = new Vector2(0f, 1f);
            depthBackground.rectTransform.pivot = new Vector2(0f, 1f);
            depthBackground.rectTransform.anchoredPosition = new Vector2(24f, -20f);
            depthBackground.rectTransform.sizeDelta = new Vector2(280f, 54f);
            depthBackground.raycastTarget = false;
            depthPanel = depthBackground.gameObject;
            depthText = AnchoredText(hudRoot.transform, "Depth", new Vector2(0f, 1f), new Vector2(40f, -25f), new Vector2(260f, 44f), TextAnchor.MiddleLeft, 24);

            var badgeBackground = NewImage(hudRoot.transform, "CurrentDepthPanel", new Color(0.03f, 0.12f, 0.17f, 0.76f));
            badgeBackground.rectTransform.anchorMin = badgeBackground.rectTransform.anchorMax = Vector2.zero;
            badgeBackground.rectTransform.pivot = Vector2.zero;
            badgeBackground.rectTransform.anchoredPosition = new Vector2(24f, 24f);
            badgeBackground.rectTransform.sizeDelta = new Vector2(300f, 96f);
            badgeBackground.raycastTarget = false;
            depthBadgePanel = badgeBackground.gameObject;
            depthBadgeText = AnchoredText(hudRoot.transform, "CurrentDepth", new Vector2(0f, 0f), new Vector2(92f, 72f),
                new Vector2(190f, 74f), TextAnchor.MiddleLeft, 22);

            toastText = AnchoredText(hudRoot.transform, "Toast", new Vector2(0.5f, 1f), new Vector2(0f, -120f), new Vector2(1100f, 160f), TextAnchor.UpperCenter, 26);
            var promptBackground = NewImage(hudRoot.transform, "PromptPanel", new Color(0.04f, 0.09f, 0.12f, 0.74f));
            promptBackground.rectTransform.anchorMin = promptBackground.rectTransform.anchorMax = new Vector2(0.5f, 1f);
            promptBackground.rectTransform.pivot = new Vector2(0.5f, 1f);
            promptBackground.rectTransform.anchoredPosition = new Vector2(0f, -24f);
            promptBackground.rectTransform.sizeDelta = new Vector2(470f, 54f);
            promptBackground.raycastTarget = false;
            promptPanel = promptBackground.gameObject;
            promptText = AnchoredText(hudRoot.transform, "Prompt", new Vector2(0.5f, 1f), new Vector2(0f, -24f), new Vector2(450f, 50f), TextAnchor.MiddleCenter, 21);
            statsText = AnchoredText(hudRoot.transform, "Stats", new Vector2(1f, 0f), new Vector2(-24f, 20f), new Vector2(400f, 36f), TextAnchor.LowerRight, 20);
            toastText.gameObject.SetActive(false);
            promptText.gameObject.SetActive(false);
            promptPanel.SetActive(false);
            statsText.gameObject.SetActive(false);
            depthPanel.SetActive(false);
            depthBadgePanel.SetActive(false);
            depthBadgeText.gameObject.SetActive(false);

            var dot = NewImage(hudRoot.transform, "Dot", new Color(1f, 1f, 1f, 0.45f));
            var rt = dot.rectTransform;
            rt.anchorMin = rt.anchorMax = rt.pivot = new Vector2(0.5f, 0.5f);
            rt.sizeDelta = new Vector2(5f, 5f);
            dot.raycastTarget = false;

            var pauseButton = NewButton(hudRoot.transform, "II", Pause, 52f);
            var pauseRect = pauseButton.GetComponent<RectTransform>();
            pauseRect.anchorMin = pauseRect.anchorMax = new Vector2(1f, 1f);
            pauseRect.pivot = new Vector2(1f, 1f);
            pauseRect.anchoredPosition = new Vector2(-26f, -24f);
            pauseRect.sizeDelta = new Vector2(54f, 50f);
            pauseButton.GetComponentInChildren<Text>().fontSize = 22;

            var feelingBackground = NewImage(hudRoot.transform, "FeelingPanel", new Color(0.03f, 0.12f, 0.17f, 0.76f));
            feelingBackground.rectTransform.anchorMin = feelingBackground.rectTransform.anchorMax = new Vector2(1f, 0f);
            feelingBackground.rectTransform.pivot = new Vector2(1f, 0f);
            feelingBackground.rectTransform.anchoredPosition = new Vector2(-24f, 24f);
            feelingBackground.rectTransform.sizeDelta = new Vector2(350f, 106f);
            feelingBackground.raycastTarget = false;
            feelingPanel = feelingBackground.gameObject;
            var feelingTitle = AnchoredText(feelingPanel.transform, "FeelingPrompt", new Vector2(1f, 1f),
                new Vector2(-26f, -16f), new Vector2(300f, 30f), TextAnchor.MiddleLeft, 18);
            feelingTitle.text = "How are you feeling?";

            string[] feelingLabels = { ":D", ":)", ":|", ":(" };
            int[] feelingRatings = { 0, 3, 7, 10 };
            for (int i = 0; i < feelingLabels.Length; i++)
            {
                int rating = feelingRatings[i];
                var button = NewButton(feelingPanel.transform, feelingLabels[i], () => RecordQuickFeeling(rating), 46f);
                var buttonRect = button.GetComponent<RectTransform>();
                buttonRect.anchorMin = buttonRect.anchorMax = new Vector2(1f, 0f);
                buttonRect.pivot = new Vector2(1f, 0f);
                buttonRect.anchoredPosition = new Vector2(-24f - (feelingLabels.Length - 1 - i) * 70f, 8f);
                buttonRect.sizeDelta = new Vector2(58f, 46f);
                button.GetComponentInChildren<Text>().fontSize = 22;
            }
            feelingPanel.SetActive(false);
        }

        void RecordQuickFeeling(int rating)
        {
            if (State != UIState.Playing || !RatingEnabled) return;
            if (feedback == null || !feedback.SessionActive)
            {
                Debug.LogWarning("Aquaphobia: cannot save the quick feeling because the feedback session is unavailable.");
                return;
            }

            feedback.AddDiscomfortRating(rating, "participant");
            ShowToast("Thanks for sharing. You can update your rating with R.", 4f);
        }

        void BuildMainMenu()
        {
            mainMenu = NewScreen("MainMenu", 0.45f);
            var p = NewPanel(mainMenu.transform, new Vector2(820f, 760f));
            NewText(p, AquaphobiaSite.Current != null ? AquaphobiaSite.Current.venueTitle : "Aquatic Center", 56, TextAnchor.MiddleCenter, 80, TextColor, FontStyle.Bold);
            NewText(p, "Exposure therapy research prototype", 26, TextAnchor.MiddleCenter, 40, MutedText);
            menuScenarioText = NewText(p, "", 24, TextAnchor.MiddleCenter, 40, AccentColor);
            NewText(p, "You are always in control. Press Esc (in a headset: the left controller's menu button) to pause. " +
                       "Hold it for one second to leave the exercise straight away. The water may look real, and some " +
                       "anxiety is expected, but nothing here can harm you. You can stop whenever you want.", 22, TextAnchor.MiddleCenter, 110, MutedText);
            var input = NewInput(p, "Participant code (optional)", 52, false);
            input.onValueChanged.AddListener(v => participantCode = v);
            NewButton(p, "Start experience", StartExperience, 64);
            NewButton(p, "Settings", OpenSettings, 56);
            NewButton(p, "Quit", QuitApp, 56);
        }

        void BuildSettings()
        {
            settingsScreen = NewScreen("Settings", 0.55f);
            var p = NewPanel(settingsScreen.transform, new Vector2(900f, 620f));
            NewText(p, "Settings", 44, TextAnchor.MiddleCenter, 60, TextColor, FontStyle.Bold);
            NewSliderRow(p, "Mouse sensitivity", 0.2f, 3f, PlayerPrefs.GetFloat("aq_mouse", 1f), false, v => v.ToString("0.0"),
                v => { PlayerPrefs.SetFloat("aq_mouse", v); });
            NewSliderRow(p, "Master volume", 0f, 1f, PlayerPrefs.GetFloat("aq_volume", 1f), false, v => Mathf.RoundToInt(v * 100f) + "%",
                v => { PlayerPrefs.SetFloat("aq_volume", v); ApplyAudioSettings(); });
            NewSliderRow(p, "Field of view", 60f, 100f, PlayerPrefs.GetFloat("aq_fov", 78f), true, v => Mathf.RoundToInt(v).ToString(),
                v => { PlayerPrefs.SetFloat("aq_fov", v); });
            NewToggle(p, "Invert vertical look", PlayerPrefs.GetInt("aq_invertY", 0) == 1, v => PlayerPrefs.SetInt("aq_invertY", v ? 1 : 0));
            NewToggle(p, "Show location and time on screen", PlayerPrefs.GetInt("aq_hud", 1) == 1, v => PlayerPrefs.SetInt("aq_hud", v ? 1 : 0));
            NewText(p, "Exposure settings (depth, distance, visibility, sounds, immersion, duration) are set by the therapist in the Unity inspector.", 20, TextAnchor.MiddleCenter, 60, MutedText);
            NewButton(p, "Back", CloseSettings, 56);
        }

        void BuildPause()
        {
            pauseScreen = NewScreen("Pause", 0.6f);
            var p = NewPanel(pauseScreen.transform, new Vector2(900f, 940f));
            NewText(p, "Paused", 48, TextAnchor.MiddleCenter, 64, TextColor, FontStyle.Bold);
            pauseInfoText = NewText(p, "", 22, TextAnchor.UpperLeft, 330, TextColor);
            NewButton(p, "Resume", Resume, 60);
            // seated option (research brief 6.7): sit down (or stand up), then re-centre so the view matches
            NewButton(p, "Re-centre my height (after sitting down or standing up)", () =>
            {
                if (player != null) player.RecalibrateXRHeight();
                ShowToast("Height re-centred.", 3f);
            }, 54);
            NewButton(p, "Rate how I feel (optional)", () => OpenRating("participant", UIState.Paused), 54);
            NewButton(p, "Settings", OpenSettings, 54);
            NewButton(p, "Finish session", () => FinishSession("Finished by participant"), 54);
            NewButton(p, "Quit", QuitApp, 54);
        }

        void BuildRating()
        {
            ratingScreen = NewScreen("Rating", 0.6f);
            var p = NewPanel(ratingScreen.transform, new Vector2(1000f, 520f));
            NewText(p, "How uncomfortable do you feel right now?", 36, TextAnchor.MiddleCenter, 56, TextColor, FontStyle.Bold);
            NewText(p, "0 = not at all uncomfortable      10 = the most uncomfortable I can imagine\nThis is optional. You can skip it.", 22, TextAnchor.MiddleCenter, 70, MutedText);

            var row = new GameObject("Scale", typeof(RectTransform), typeof(HorizontalLayoutGroup), typeof(LayoutElement));
            row.transform.SetParent(p, false);
            var h = row.GetComponent<HorizontalLayoutGroup>();
            h.spacing = 6; h.childControlWidth = true; h.childControlHeight = true; h.childForceExpandWidth = true; h.childForceExpandHeight = true;
            row.GetComponent<LayoutElement>().preferredHeight = 72;
            ratingButtons.Clear();
            for (int i = 0; i <= 10; i++)
            {
                int value = i;
                var b = NewButton(row.transform, i.ToString(), () => { selectedRating = value; RefreshRatingButtons(); }, 72);
                ratingButtons.Add(b.GetComponent<Image>());
            }

            ratingValueText = NewText(p, "", 26, TextAnchor.MiddleCenter, 40, AccentColor);
            ratingSubmit = NewButton(p, "Submit", SubmitRating, 56);
            NewButton(p, "Skip", CloseRating, 52);
        }

        void RefreshRatingButtons()
        {
            for (int i = 0; i < ratingButtons.Count; i++)
                ratingButtons[i].color = i == selectedRating ? AccentColor : ButtonColor;
            if (ratingValueText != null)
                ratingValueText.text = selectedRating >= 0 ? "Your rating: " + selectedRating : "";
            if (ratingSubmit != null) ratingSubmit.interactable = selectedRating >= 0;
        }

        static readonly string[] Aspects =
        {
            "How deep the water is", "How close I was to the water's edge", "Movement of the water or ripples",
            "How the water looked (clarity, reflections)", "The sounds", "Being in the water", "The underwater view",
            "Nothing in particular"
        };

        void BuildPostSession()
        {
            postScreen = NewScreen("PostSession", 0.75f);
            var p = NewPanel(postScreen.transform, new Vector2(960f, 930f));
            NewText(p, "How was that?", 44, TextAnchor.MiddleCenter, 60, TextColor, FontStyle.Bold);
            NewText(p, "Everything here is optional. You can skip any part or all of it.", 22, TextAnchor.MiddleCenter, 34, MutedText);
            psDiscomfort = NewSliderRow(p, "Overall discomfort (0-10)", 0, 10, 0, true, v => Mathf.RoundToInt(v).ToString(), null);
            psControl = NewSliderRow(p, "I felt in control (0-10)", 0, 10, 10, true, v => Mathf.RoundToInt(v).ToString(), null);
            NewText(p, "Which parts, if any, felt hardest? (select any)", 24, TextAnchor.MiddleLeft, 36, TextColor);

            var grid = new GameObject("Aspects", typeof(RectTransform), typeof(GridLayoutGroup), typeof(LayoutElement));
            grid.transform.SetParent(p, false);
            var g = grid.GetComponent<GridLayoutGroup>();
            g.cellSize = new Vector2(420f, 36f);
            g.spacing = new Vector2(12f, 8f);
            g.constraint = GridLayoutGroup.Constraint.FixedColumnCount;
            g.constraintCount = 2;
            grid.GetComponent<LayoutElement>().preferredHeight = 4 * 36 + 3 * 8;
            psToggles.Clear();
            foreach (var a in Aspects) psToggles.Add(NewToggle(grid.transform, a, false, null, 36));

            psComments = NewInput(p, "Anything else you'd like to say?", 110, true);
            NewButton(p, "Submit feedback", () => SubmitPostSession(false), 58);
            NewButton(p, "Skip feedback", () => SubmitPostSession(true), 52);
        }

        void ResetPostForm()
        {
            if (psDiscomfort != null) psDiscomfort.value = 0;
            if (psControl != null) psControl.value = 10;
            foreach (var t in psToggles) t.isOn = false;
            if (psComments != null) psComments.text = "";
        }

        void BuildThanks()
        {
            thanksScreen = NewScreen("Thanks", 0.75f);
            var p = NewPanel(thanksScreen.transform, new Vector2(900f, 460f));
            thanksText = NewText(p, "", 26, TextAnchor.MiddleCenter, 240, TextColor);
            NewButton(p, "Back to main menu", ShowMainMenu, 58);
            NewButton(p, "Quit", QuitApp, 54);
        }

        // ------------------------------------------------------------------ UI primitives

        GameObject NewScreen(string name, float dim)
        {
            var go = new GameObject(name, typeof(RectTransform), typeof(Image));
            go.transform.SetParent(canvasT, false);
            Stretch((RectTransform)go.transform, 0, 0, 0, 0);
            var img = go.GetComponent<Image>();
            img.color = new Color(0f, 0f, 0f, dim);
            go.SetActive(false);
            return go;
        }

        RectTransform NewPanel(Transform parent, Vector2 size)
        {
            var go = new GameObject("Panel", typeof(RectTransform), typeof(Image), typeof(VerticalLayoutGroup));
            var rt = (RectTransform)go.transform;
            rt.SetParent(parent, false);
            rt.anchorMin = rt.anchorMax = rt.pivot = new Vector2(0.5f, 0.5f);
            rt.sizeDelta = size;
            rt.anchoredPosition = Vector2.zero;
            go.GetComponent<Image>().color = PanelColor;
            var v = go.GetComponent<VerticalLayoutGroup>();
            v.padding = new RectOffset(34, 34, 28, 28);
            v.spacing = 12f;
            v.childAlignment = TextAnchor.UpperCenter;
            v.childControlWidth = true;
            v.childControlHeight = true;
            v.childForceExpandWidth = true;
            v.childForceExpandHeight = false;
            return rt;
        }

        Text NewText(Transform parent, string s, int size, TextAnchor anchor, float height, Color? color = null, FontStyle style = FontStyle.Normal)
        {
            var go = new GameObject("Text", typeof(RectTransform), typeof(Text), typeof(LayoutElement));
            go.transform.SetParent(parent, false);
            var t = go.GetComponent<Text>();
            t.font = font;
            t.text = s;
            t.fontSize = size;
            t.alignment = anchor;
            t.color = color ?? TextColor;
            t.fontStyle = style;
            t.horizontalOverflow = HorizontalWrapMode.Wrap;
            t.verticalOverflow = VerticalWrapMode.Overflow;
            t.raycastTarget = false;
            go.GetComponent<LayoutElement>().preferredHeight = height;
            return t;
        }

        Text AnchoredText(Transform parent, string name, Vector2 anchor, Vector2 pos, Vector2 size, TextAnchor align, int fontSize)
        {
            var go = new GameObject(name, typeof(RectTransform), typeof(Text), typeof(Shadow));
            var rt = (RectTransform)go.transform;
            rt.SetParent(parent, false);
            rt.anchorMin = rt.anchorMax = rt.pivot = anchor;
            rt.anchoredPosition = pos;
            rt.sizeDelta = size;
            var t = go.GetComponent<Text>();
            t.font = font;
            t.fontSize = fontSize;
            t.alignment = align;
            t.color = TextColor;
            t.horizontalOverflow = HorizontalWrapMode.Wrap;
            t.verticalOverflow = VerticalWrapMode.Overflow;
            t.raycastTarget = false;
            return t;
        }

        Image NewImage(Transform parent, string name, Color color)
        {
            var go = new GameObject(name, typeof(RectTransform), typeof(Image));
            go.transform.SetParent(parent, false);
            var img = go.GetComponent<Image>();
            img.color = color;
            return img;
        }

        Button NewButton(Transform parent, string label, UnityAction onClick, float height)
        {
            var go = new GameObject(label + " Button", typeof(RectTransform), typeof(Image), typeof(Button), typeof(LayoutElement));
            go.transform.SetParent(parent, false);
            var img = go.GetComponent<Image>();
            img.color = ButtonColor;
            var b = go.GetComponent<Button>();
            b.targetGraphic = img;
            var cb = b.colors;
            cb.normalColor = new Color(0.9f, 0.9f, 0.9f, 1f);
            cb.highlightedColor = Color.white;
            cb.pressedColor = new Color(0.7f, 0.7f, 0.7f, 1f);
            cb.selectedColor = new Color(0.9f, 0.9f, 0.9f, 1f);
            cb.disabledColor = new Color(0.5f, 0.5f, 0.5f, 0.6f);
            b.colors = cb;
            if (onClick != null) b.onClick.AddListener(onClick);
            go.GetComponent<LayoutElement>().preferredHeight = height;

            var t = NewText(go.transform, label, 26, TextAnchor.MiddleCenter, height, TextColor);
            Stretch((RectTransform)t.transform, 0, 0, 0, 0);
            return b;
        }

        Slider NewSliderRow(Transform parent, string label, float min, float max, float value, bool whole,
                            System.Func<float, string> format, UnityAction<float> onChange)
        {
            var row = new GameObject(label + " Row", typeof(RectTransform), typeof(HorizontalLayoutGroup), typeof(LayoutElement));
            row.transform.SetParent(parent, false);
            var h = row.GetComponent<HorizontalLayoutGroup>();
            h.spacing = 16f; h.childAlignment = TextAnchor.MiddleLeft;
            h.childControlWidth = true; h.childControlHeight = true; h.childForceExpandWidth = false; h.childForceExpandHeight = false;
            row.GetComponent<LayoutElement>().preferredHeight = 44f;

            var lbl = NewText(row.transform, label, 24, TextAnchor.MiddleLeft, 44f);
            lbl.GetComponent<LayoutElement>().preferredWidth = 330f;

            var sgo = new GameObject("Slider", typeof(RectTransform), typeof(Slider), typeof(LayoutElement));
            sgo.transform.SetParent(row.transform, false);
            var sle = sgo.GetComponent<LayoutElement>();
            sle.flexibleWidth = 1f; sle.minWidth = 200f; sle.preferredHeight = 30f;

            var bg = NewImage(sgo.transform, "Background", SliderBg);
            SetAnchors(bg.rectTransform, 0f, 0.35f, 1f, 0.65f);

            var fillArea = new GameObject("Fill Area", typeof(RectTransform));
            fillArea.transform.SetParent(sgo.transform, false);
            var fart = (RectTransform)fillArea.transform;
            SetAnchors(fart, 0f, 0.35f, 1f, 0.65f);
            fart.offsetMin = new Vector2(6f, 0f); fart.offsetMax = new Vector2(-16f, 0f);
            var fill = NewImage(fillArea.transform, "Fill", AccentColor);
            fill.rectTransform.anchorMin = Vector2.zero; fill.rectTransform.anchorMax = Vector2.one;
            fill.rectTransform.sizeDelta = new Vector2(10f, 0f);

            var handleArea = new GameObject("Handle Slide Area", typeof(RectTransform));
            handleArea.transform.SetParent(sgo.transform, false);
            var hart = (RectTransform)handleArea.transform;
            SetAnchors(hart, 0f, 0f, 1f, 1f);
            hart.offsetMin = new Vector2(10f, 0f); hart.offsetMax = new Vector2(-10f, 0f);
            var handle = NewImage(handleArea.transform, "Handle", Color.white);
            handle.rectTransform.anchorMin = new Vector2(0f, 0f); handle.rectTransform.anchorMax = new Vector2(0f, 1f);
            handle.rectTransform.sizeDelta = new Vector2(22f, 0f);

            var s = sgo.GetComponent<Slider>();
            s.fillRect = fill.rectTransform;
            s.handleRect = handle.rectTransform;
            s.targetGraphic = handle;
            s.direction = Slider.Direction.LeftToRight;
            s.minValue = min; s.maxValue = max; s.wholeNumbers = whole;

            var valText = NewText(row.transform, format(value), 24, TextAnchor.MiddleRight, 44f, AccentColor);
            valText.GetComponent<LayoutElement>().preferredWidth = 80f;

            s.onValueChanged.AddListener(v =>
            {
                valText.text = format(v);
                if (onChange != null) onChange(v);
            });
            s.value = value;
            valText.text = format(value);
            return s;
        }

        Toggle NewToggle(Transform parent, string label, bool value, UnityAction<bool> onChange, float height = 40f)
        {
            var go = new GameObject(label + " Toggle", typeof(RectTransform), typeof(Toggle), typeof(LayoutElement));
            go.transform.SetParent(parent, false);
            go.GetComponent<LayoutElement>().preferredHeight = height;

            var box = NewImage(go.transform, "Box", SliderBg);
            var brt = box.rectTransform;
            brt.anchorMin = brt.anchorMax = new Vector2(0f, 0.5f);
            brt.pivot = new Vector2(0f, 0.5f);
            brt.anchoredPosition = Vector2.zero;
            brt.sizeDelta = new Vector2(28f, 28f);

            var check = NewImage(box.transform, "Check", AccentColor);
            Stretch(check.rectTransform, 5, 5, 5, 5);

            var t = NewText(go.transform, label, 22, TextAnchor.MiddleLeft, height);
            var trt = (RectTransform)t.transform;
            trt.anchorMin = Vector2.zero; trt.anchorMax = Vector2.one;
            trt.offsetMin = new Vector2(40f, 0f); trt.offsetMax = Vector2.zero;

            var tog = go.GetComponent<Toggle>();
            tog.targetGraphic = box;
            tog.graphic = check;
            tog.isOn = value;
            if (onChange != null) tog.onValueChanged.AddListener(onChange);
            return tog;
        }

        InputField NewInput(Transform parent, string placeholder, float height, bool multiline)
        {
            var go = new GameObject("Input", typeof(RectTransform), typeof(Image), typeof(InputField), typeof(LayoutElement));
            go.transform.SetParent(parent, false);
            go.GetComponent<Image>().color = SliderBg;
            go.GetComponent<LayoutElement>().preferredHeight = height;

            var text = NewText(go.transform, "", 24, multiline ? TextAnchor.UpperLeft : TextAnchor.MiddleLeft, height);
            Stretch((RectTransform)text.transform, 12, 6, 12, 6);
            text.supportRichText = false;
            var ph = NewText(go.transform, placeholder, 24, multiline ? TextAnchor.UpperLeft : TextAnchor.MiddleLeft, height, MutedText, FontStyle.Italic);
            Stretch((RectTransform)ph.transform, 12, 6, 12, 6);

            var input = go.GetComponent<InputField>();
            input.textComponent = text;
            input.placeholder = ph;
            input.lineType = multiline ? InputField.LineType.MultiLineNewline : InputField.LineType.SingleLine;
            input.targetGraphic = go.GetComponent<Image>();
            return input;
        }

        static void Stretch(RectTransform rt, float left, float bottom, float right, float top)
        {
            rt.anchorMin = Vector2.zero;
            rt.anchorMax = Vector2.one;
            rt.offsetMin = new Vector2(left, bottom);
            rt.offsetMax = new Vector2(-right, -top);
        }

        static void SetAnchors(RectTransform rt, float minX, float minY, float maxX, float maxY)
        {
            rt.anchorMin = new Vector2(minX, minY);
            rt.anchorMax = new Vector2(maxX, maxY);
            rt.offsetMin = Vector2.zero;
            rt.offsetMax = Vector2.zero;
        }
    }
}