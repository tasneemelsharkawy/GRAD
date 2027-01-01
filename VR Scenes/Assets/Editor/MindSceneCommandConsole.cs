using System.Collections.Generic;
using MindScene;
using UnityEditor;
using UnityEngine;

namespace Aquaphobia.EditorTools
{
    /// <summary>
    /// Play Mode test console for MindScene. Sends setting changes exactly as the therapist dashboard does (catalog
    /// keys, validated by the scene, applied all-or-nothing, with every safety rule), plus session actions, and
    /// shows the actual scene state and link status. Use it to test stages and rules without the website.
    /// </summary>
    public class MindSceneCommandConsole : EditorWindow
    {
        string changesJson = "{\"exposureStage\": 6, \"waterClarity\": 70}";
        bool simulateStale;
        string pairingCode = "";
        string lastResult = "";
        Vector2 scroll;
        float nextRepaint;

        [MenuItem("MindScene/Command Console", priority = 10)]
        static void Open() => GetWindow<MindSceneCommandConsole>("MindScene Console");

        void Update()
        {
            if (Application.isPlaying && EditorApplication.timeSinceStartup > nextRepaint)
            {
                nextRepaint = (float)EditorApplication.timeSinceStartup + 0.5f;
                Repaint();
            }
        }

        void OnGUI()
        {
            var router = SessionCommandRouter.Instance;
            if (!Application.isPlaying || router == null)
            {
                EditorGUILayout.HelpBox("Enter Play Mode in AquaticCenter to use the console.", MessageType.Info);
                return;
            }

            var link = GradLink.Instance;
            if (link != null)
            {
                EditorGUILayout.LabelField("Website link", EditorStyles.boldLabel);
                EditorGUILayout.LabelField($"{link.State}: {link.StatusMessage}", EditorStyles.wordWrappedLabel);
                using (new EditorGUILayout.HorizontalScope())
                {
                    link.baseUrl = EditorGUILayout.TextField(link.baseUrl);
                    pairingCode = EditorGUILayout.TextField(pairingCode, GUILayout.Width(80));
                    if (GUILayout.Button("Pair", GUILayout.Width(50))) link.Pair(pairingCode);
                    if (GUILayout.Button("Disconnect", GUILayout.Width(80))) link.Disconnect();
                }
            }

            EditorGUILayout.LabelField("Exposure stage", EditorStyles.boldLabel);
            using (new EditorGUILayout.HorizontalScope())
            {
                // the open scene's own stages (11, or 10 in the shark scene); hover a button for its name
                var stages = AquaphobiaStage.All;
                for (int i = 1; i <= stages.Count; i++)
                    if (GUILayout.Button(new GUIContent(i.ToString(), stages[i - 1].name), GUILayout.Width(28)))
                        Apply(new Dictionary<string, object> { { "exposureStage", (double)i } });
            }
            using (new EditorGUILayout.HorizontalScope())
            {
                if (GUILayout.Button("Reduce")) Show(router.ReduceExposure());
                if (GUILayout.Button("Pause")) Show(router.Handle(new SessionCommand { action = Actions.PauseExposure, commandId = Id() }));
                if (GUILayout.Button("Resume")) Show(router.Handle(new SessionCommand { action = Actions.ResumeExposure, commandId = Id() }));
                if (GUILayout.Button("Stop")) Show(router.Handle(new SessionCommand { action = Actions.StopSession, commandId = Id() }));
            }
            if (GUILayout.Button("Simulate patient emergency exit")) router.PatientEmergencyExit("editor_console");

            EditorGUILayout.LabelField("Setting changes (catalog keys, JSON object)", EditorStyles.boldLabel);
            changesJson = EditorGUILayout.TextArea(changesJson, GUILayout.MinHeight(40));
            simulateStale = EditorGUILayout.ToggleLeft("Treat as queued while offline (raises are refused)", simulateStale);
            if (GUILayout.Button("Send as therapist command"))
            {
                Dictionary<string, object> d = null;
                try { d = MiniJson.ParseObject(changesJson); }
                catch (System.Exception e) { lastResult = "Parse error: " + e.Message; }
                if (d != null) Apply(d);
            }

            EditorGUILayout.LabelField("Last result", EditorStyles.boldLabel);
            EditorGUILayout.SelectableLabel(lastResult, EditorStyles.wordWrappedLabel, GUILayout.MinHeight(36));

            EditorGUILayout.LabelField("Actual scene state", EditorStyles.boldLabel);
            scroll = EditorGUILayout.BeginScrollView(scroll);
            EditorGUILayout.TextArea(JsonUtility.ToJson(router.BuildState(), true));
            EditorGUILayout.EndScrollView();
        }

        void Apply(Dictionary<string, object> values)
        {
            var changes = new List<ParameterChange>();
            foreach (var kv in values) changes.Add(new ParameterChange(kv.Key, kv.Value));
            // "Therapist" origin: the same rules as a command approved on the website
            Show(SessionCommandRouter.Instance.HandleChanges(Id(), changes, CommandOrigin.Therapist, simulateStale));
        }

        void Show(ChangeResult r) => lastResult = (r.ok ? "APPLIED: " : "FAILED: ") + r.message;

        static string Id() => "console-" + System.DateTime.UtcNow.ToString("HHmmss.fff");
    }
}
