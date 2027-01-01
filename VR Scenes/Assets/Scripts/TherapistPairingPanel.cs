using System.Collections.Generic;
using MindScene;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.UI;
#if ENABLE_INPUT_SYSTEM
using UnityEngine.InputSystem;
#endif

namespace Aquaphobia
{
    /// <summary>
    /// "Connect to your therapist" on the main menu: the patient (or therapist) enters the 6-character pairing code
    /// shown on the therapist's session page. A keypad works with the controller ray; on a desktop the code can also
    /// be typed. The exercise works fully without connecting.
    /// </summary>
    public class TherapistPairingPanel : MonoBehaviour
    {
        // same alphabet as the backend (no 0/O, 1/I): GRAD Backend/src/routes/sessions.routes.ts
        const string Alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

        UIManager ui;
        GradLink link;
        RectTransform panel;
        Text status, codeText, serverText;
        Button connectButton, disconnectButton, deleteButton;
        GameObject keypad;
        string code = "";
        bool listening;

        void Start()
        {
            ui = UIManager.Instance != null ? UIManager.Instance : FindAnyObjectByType<UIManager>();
            link = GradLink.Instance;
            if (ui == null || ui.MainMenuScreen == null || link == null) { enabled = false; return; }
            Build();
            link.Changed += Refresh;
            Refresh();
        }

        void OnDestroy()
        {
            if (link != null) link.Changed -= Refresh;
            StopListening();
        }

        void Build()
        {
            panel = UiKit.Panel(ui.MainMenuScreen.transform, "TherapistLink", new Vector2(0.5f, 0.5f), new Vector2(700f, 0f), new Vector2(500f, 760f));
            UiKit.Label(panel, "Connect to your therapist", 28, new Vector2(0f, 0.9f), Vector2.one, TextAnchor.MiddleCenter, null, FontStyle.Bold);
            status = UiKit.Label(panel, "", 19, new Vector2(0f, 0.76f), new Vector2(1f, 0.9f), TextAnchor.MiddleCenter, UiKit.MutedText);
            codeText = UiKit.Label(panel, "", 40, new Vector2(0f, 0.66f), new Vector2(1f, 0.76f), TextAnchor.MiddleCenter, UiKit.AccentColor, FontStyle.Bold);

            keypad = new GameObject("Keypad", typeof(RectTransform));
            var kp = (RectTransform)keypad.transform;
            kp.SetParent(panel, false);
            kp.anchorMin = kp.anchorMax = kp.pivot = new Vector2(0.5f, 0.5f);
            kp.anchoredPosition = new Vector2(0f, -20f);
            kp.sizeDelta = new Vector2(460f, 240f);
            for (int i = 0; i < Alphabet.Length; i++)
            {
                char ch = Alphabet[i];
                int col = i % 8, row = i / 8;
                UiKit.Button(kp, ch.ToString(), () => Type(ch), new Vector2(0.5f, 0.5f),
                    new Vector2((col - 3.5f) * 56f, (1.5f - row) * 56f), new Vector2(50f, 50f), 22);
            }

            deleteButton = UiKit.Button(panel, "Delete", Delete, new Vector2(0.5f, 0f), new Vector2(-115f, 150f), new Vector2(210f, 54f), 22);
            connectButton = UiKit.Button(panel, "Connect", Connect, new Vector2(0.5f, 0f), new Vector2(115f, 150f), new Vector2(210f, 54f), 22);
            disconnectButton = UiKit.Button(panel, "Disconnect", () => link.Disconnect(), new Vector2(0.5f, 0f), new Vector2(0f, 150f), new Vector2(300f, 54f), 22);
            serverText = UiKit.Label(panel, "", 15, Vector2.zero, new Vector2(1f, 0.15f), TextAnchor.MiddleCenter, UiKit.MutedText);
        }

        void Type(char c)
        {
            if (code.Length >= 6 || Alphabet.IndexOf(c) < 0) return;
            code += c;
            Refresh();
        }

        void Delete()
        {
            if (code.Length > 0) code = code.Substring(0, code.Length - 1);
            Refresh();
        }

        void Connect()
        {
            if (code.Length != 6) return;
            link.Pair(code);
            code = "";
            Refresh();
        }

        void Refresh()
        {
            if (panel == null) return;
            bool paired = link.State == LinkState.Connected || link.State == LinkState.Reconnecting || link.State == LinkState.Connecting;
            status.text = link.StatusMessage + (link.State == LinkState.Connected && !string.IsNullOrEmpty(link.SceneName) ? $"\nSession scene: {link.SceneName}" : "");
            var shown = new System.Text.StringBuilder();
            for (int i = 0; i < 6; i++) shown.Append(i < code.Length ? code[i] : '_').Append(i < 5 ? " " : "");
            codeText.text = paired ? "" : shown.ToString();
            keypad.SetActive(!paired);
            connectButton.gameObject.SetActive(!paired);
            connectButton.interactable = code.Length == 6;
            deleteButton.gameObject.SetActive(!paired);
            disconnectButton.gameObject.SetActive(paired && link.State != LinkState.Connecting);
            serverText.text = "Server: " + link.ServerHost + (GradLink.IsAllowedServer(link.baseUrl, out _) ? "" : "  (not allowed: use https)");
        }

        // ------------------------------------------------------------------ desktop typing

        void Update()
        {
            bool menu = ui.State == UIState.MainMenu && ui.MainMenuScreen.activeInHierarchy;
            if (menu && !listening) StartListening();
            else if (!menu && listening) StopListening();
            if (link.State == LinkState.Connecting || link.State == LinkState.Connected) return;
#if ENABLE_INPUT_SYSTEM
            var k = Keyboard.current;
            if (!menu || k == null || TypingInField()) return;
            if (k.backspaceKey.wasPressedThisFrame) Delete();
            if ((k.enterKey.wasPressedThisFrame || k.numpadEnterKey.wasPressedThisFrame) && code.Length == 6) Connect();
#endif
        }

        void StartListening()
        {
#if ENABLE_INPUT_SYSTEM
            if (Keyboard.current != null) Keyboard.current.onTextInput += OnText;
#endif
            listening = true;
        }

        void StopListening()
        {
#if ENABLE_INPUT_SYSTEM
            if (Keyboard.current != null) Keyboard.current.onTextInput -= OnText;
#endif
            listening = false;
        }

        void OnText(char c)
        {
            if (TypingInField() || link.State == LinkState.Connected) return;
            Type(char.ToUpperInvariant(c));
        }

        static bool TypingInField()
        {
            var selected = EventSystem.current != null ? EventSystem.current.currentSelectedGameObject : null;
            return selected != null && selected.GetComponent<InputField>() != null;
        }
    }
}
