using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Text;
using UnityEngine;
using UnityEngine.Networking;

namespace MindScene
{
    public enum LinkState
    {
        /// <summary>No pairing code entered yet. The app works fully on its own.</summary>
        NotPaired,
        Connecting,
        Connected,
        /// <summary>The connection dropped. The scene stays stable; the link keeps retrying.</summary>
        Reconnecting,
        /// <summary>The therapist disconnected or the session ended. A new pairing code is needed.</summary>
        Ended
    }

    /// <summary>
    /// Connects the headset to the MindScene website (GRAD backend) using its VR contract, docs/VR_INTEGRATION.md:
    ///   POST /api/vr/connect   pairing code -> session-scoped token, session plan and scene configuration
    ///   POST /api/vr/heartbeat every few seconds with the app state (LOADING, READY, RUNNING, PAUSED, STOPPED)
    ///   GET  /api/vr/commands  therapist-approved setting changes (delivered once), then
    ///   POST /api/vr/commands/{id}/result APPLIED or FAILED, with the configuration actually applied
    ///   POST /api/vr/telemetry session events (SUDS, stages, comfort, interactions)
    ///   POST /api/vr/disconnect
    ///
    /// Events wait on disk until the server has them (TelemetryOutbox), also after the session ended or the app was
    /// closed. The server may hand the same command over twice when an answer got lost: it is carried out once.
    ///
    /// Safety: the link can only deliver setting changes, which the router and the scene validate. When the
    /// connection drops, nothing is replayed: a change that raises exposure and may have waited offline is refused,
    /// the scene stays as it is, and the patient is told. The emergency exit never depends on this link.
    ///
    /// Server address: Application.persistentDataPath/mindwell_link.json  {"baseUrl":"https://api.example.org"}
    /// or the inspector value. Plain http is accepted only for this computer or the local network (testing).
    /// </summary>
    [DefaultExecutionOrder(-190)]
    public class GradLink : MonoBehaviour
    {
        public static GradLink Instance { get; private set; }

        [Tooltip("Backend address without /api. Overridden by mindwell_link.json in the persistent data folder.")]
        public string baseUrl = "http://localhost:3000";
        [Tooltip("How often approved therapist commands are fetched while the session is in progress.")]
        public float commandPollSeconds = 2f;
        [Tooltip("How often queued telemetry is sent.")]
        public float telemetryFlushSeconds = 2f;
        [Tooltip("Retry interval while the connection is lost.")]
        public float reconnectRetrySeconds = 3f;
        [Tooltip("A command that raises exposure and is older than this (seconds since the therapist approved it) is refused.")]
        public float maxRaiseCommandAgeSeconds = 45f;
        public float requestTimeoutSeconds = 8f;

        public LinkState State { get; private set; } = LinkState.NotPaired;
        public bool IsConnected => State == LinkState.Connected;
        public string StatusMessage { get; private set; } = "Not connected to a therapist. The exercise works on its own.";
        public string SessionStatus { get; private set; }
        public string SceneSlug { get; private set; }
        public string SceneName { get; private set; }
        public int PlannedMinutes { get; private set; }
        public string ServerHost { get { try { return new Uri(baseUrl).Host; } catch { return baseUrl; } } }

        public event Action Changed;

        const int MaxEventsPerRequest = 50;

        string token;
        float heartbeatInterval = 10f, nextHeartbeat, nextPoll, nextFlush;
        bool heartbeatBusy, pollBusy, flushBusy, resultBusy, firstPollAfterReconnect;
        string lastClientState, lastSentConfigJson;
        TelemetryOutbox outbox;
        // what became of each command of this pairing, in case the server hands it over again
        readonly Dictionary<string, ChangeResult> handled = new Dictionary<string, ChangeResult>();
        readonly List<PendingResult> pendingResults = new List<PendingResult>();

        class PendingResult { public string id; public string json; }

        // ------------------------------------------------------------------ lifecycle

        void Awake()
        {
            if (Instance != null && Instance != this) { Destroy(this); return; }
            Instance = this;
            LoadConfig();
            outbox = new TelemetryOutbox(Path.Combine(Application.persistentDataPath, "mindwell_outbox"), Debug.LogWarning);
        }

        void OnDestroy()
        {
            if (Instance == this) Instance = null;
        }

        void OnEnable()
        {
            if (SessionCommandRouter.Instance != null) SessionCommandRouter.Instance.StateChanged += OnRouterStateChanged;
        }

        void Start()
        {
            // the router is created in the same bootstrap, so subscribe again once both exist
            if (SessionCommandRouter.Instance != null)
            {
                SessionCommandRouter.Instance.StateChanged -= OnRouterStateChanged;
                SessionCommandRouter.Instance.StateChanged += OnRouterStateChanged;
            }
        }

        void OnDisable()
        {
            if (SessionCommandRouter.Instance != null) SessionCommandRouter.Instance.StateChanged -= OnRouterStateChanged;
        }

        void OnApplicationQuit()
        {
            // disconnecting ends the token, and events that are still waiting need it at the next start
            if (string.IsNullOrEmpty(token) || (outbox.Current != null && outbox.Current.Count > 0)) return;
            // best effort: the backend also notices the missing heartbeat
            var req = MakeRequest("POST", "/api/vr/disconnect", "{}");
            req.SendWebRequest();
        }

        void LoadConfig()
        {
            try
            {
                string path = Path.Combine(Application.persistentDataPath, "mindwell_link.json");
                if (!File.Exists(path)) return;
                var d = MiniJson.ParseObject(File.ReadAllText(path));
                string url = MiniJson.Str(d, "baseUrl");
                if (!string.IsNullOrEmpty(url)) baseUrl = url.TrimEnd('/');
            }
            catch (Exception e)
            {
                Debug.LogWarning("MindScene: could not read mindwell_link.json: " + e.Message);
            }
        }

        /// <summary>https anywhere; http only for this computer or private network addresses (development).</summary>
        public static bool IsAllowedServer(string url, out string error)
        {
            error = null;
            Uri uri;
            try { uri = new Uri(url); }
            catch { error = "The server address is not valid."; return false; }
            if (uri.Scheme == Uri.UriSchemeHttps) return true;
            if (uri.Scheme != Uri.UriSchemeHttp) { error = "The server address must start with https://."; return false; }
            string h = uri.Host;
            bool local = h == "localhost" || h.EndsWith(".local") || h.StartsWith("127.") || h.StartsWith("10.") || h.StartsWith("192.168.");
            if (!local && h.StartsWith("172."))
            {
                var parts = h.Split('.');
                if (parts.Length > 1 && int.TryParse(parts[1], out int second)) local = second >= 16 && second <= 31;
            }
            if (!local) error = "Use an https:// server address. Plain http is only allowed on the local network.";
            return local;
        }

        // ------------------------------------------------------------------ pairing

        public void Pair(string pairingCode)
        {
            string code = (pairingCode ?? "").Trim().ToUpperInvariant();
            if (code.Length != 6) { SetStatus(State, "A pairing code has 6 characters."); return; }
            if (!IsAllowedServer(baseUrl, out string urlError)) { SetStatus(LinkState.NotPaired, urlError); return; }
            if (State == LinkState.Connecting) return;
            StartCoroutine(PairRoutine(code));
        }

        IEnumerator PairRoutine(string code)
        {
            SetStatus(LinkState.Connecting, "Connecting to your therapist...");
            var body = new Dictionary<string, object>
            {
                { "pairingCode", code },
                { "deviceName", Truncate(SystemInfo.deviceModel, 80) },
                { "clientVersion", Truncate("mindscene-unity/" + Application.version, 40) }
            };
            using (var req = MakeRequest("POST", "/api/vr/connect", MiniJson.Serialize(body), authorised: false))
            {
                yield return req.SendWebRequest();
                if (req.result != UnityWebRequest.Result.Success)
                {
                    string msg = ErrorMessage(req, "Could not connect. Check the code and the network, then try again.");
                    SetStatus(LinkState.NotPaired, msg);
                    SessionLog.Event("PairingFailed", msg);
                    yield break;
                }
                Dictionary<string, object> d;
                try { d = MiniJson.ParseObject(req.downloadHandler.text); }
                catch { SetStatus(LinkState.NotPaired, "The server sent an unexpected answer."); yield break; }

                token = MiniJson.Str(d, "token");
                heartbeatInterval = Mathf.Clamp((float)MiniJson.Num(d, "heartbeatIntervalSeconds", 10), 2f, 30f);
                if (string.IsNullOrEmpty(token)) { SetStatus(LinkState.NotPaired, "The server did not accept the pairing."); yield break; }

                string sessionId = MiniJson.Str(MiniJson.Obj(d, "session"), "sessionId");
                outbox.Open(baseUrl, sessionId ?? "", token);
                handled.Clear();
                lastSentConfigJson = null;
                lastClientState = null;
                firstPollAfterReconnect = false;
                therapistPresent = true;
                SetStatus(LinkState.Connected, "Connected to your therapist.");
                SessionLog.Event("TherapistLinkPaired");
                ApplySession(MiniJson.Obj(d, "session"));
                nextHeartbeat = Time.unscaledTime + heartbeatInterval;
                nextPoll = Time.unscaledTime + 0.5f;
            }
        }

        /// <summary>The therapist's plan: scene check, planned length, and the configuration if the exposure has not started.</summary>
        void ApplySession(Dictionary<string, object> session)
        {
            if (session == null) return;
            SessionStatus = MiniJson.Str(session, "status");
            PlannedMinutes = (int)MiniJson.Num(session, "plannedMinutes", 0);
            var scene = MiniJson.Obj(session, "scene");
            SceneSlug = MiniJson.Str(scene, "slug");
            SceneName = MiniJson.Str(scene, "name");

            var router = SessionCommandRouter.Instance;
            var env = router != null ? router.Environment : null;
            if (scene == null) { SetStatus(State, "Connected. Your therapist has not chosen a scene yet."); return; }
            if (env == null) return;
            if (SceneSlug != env.SceneSlug)
            {
                // before the exposure starts, open the session's scene (behind a fade) and apply the plan there
                string state = router.Host != null ? router.Host.SessionStateName : "NotStarted";
                if (state == "NotStarted" && SceneRegistry.TryGetScene(SceneSlug, out string unityScene))
                {
                    if (pendingSession == null)
                    {
                        pendingSession = session;
                        pendingSince = Time.unscaledTime;
                        SetStatus(State, $"Connected. Opening \"{SceneName}\" for this session...");
                        SessionLog.Event("SceneChange", unityScene + " (session scene " + SceneSlug + ")");
                        ScreenFader.Ensure().FadeOutIn(() => UnityEngine.SceneManagement.SceneManager.LoadScene(unityScene), 1.0f, 0.6f);
                    }
                    return;
                }
                SetStatus(State, state == "NotStarted"
                    ? $"Connected, but this session uses \"{SceneName}\", which is not part of this app. Update the app."
                    : $"Connected, but this session uses \"{SceneName}\". Finish or stop the current exercise first; the app will not change scene during an exposure.");
                QueueTelemetry("error", new Dictionary<string, object> { { "message", $"Scene mismatch: session uses {SceneSlug}, headset runs {env.SceneSlug}" } });
                return;
            }
            env.OnSessionLinked(PlannedMinutes);
            // the router's own scene.loaded fires before pairing and is dropped, so confirm the scene now
            QueueTelemetry("scene.loaded", new Dictionary<string, object> { { "sceneSlug", env.SceneSlug }, { "stage", env.CurrentStageId } });

            var config = MiniJson.Obj(session, "sceneConfig");
            string hostState = router.Host != null ? router.Host.SessionStateName : "NotStarted";
            if (config != null && hostState == "NotStarted")
            {
                var changes = new List<ParameterChange>();
                foreach (var kv in config) changes.Add(new ParameterChange(kv.Key, kv.Value));
                var r = router.HandleChanges("plan", changes, CommandOrigin.Plan);
                if (!r.ok) QueueTelemetry("error", new Dictionary<string, object> { { "message", "Session plan not applied: " + r.message } });
            }
            // in every case report what the scene really runs with (after an offline exit this differs from the plan)
            ReportConfig(hostState == "NotStarted" ? "plan" : "reconnected", force: true);
        }

        /// <summary>Ends the connection from the headset (menu button).</summary>
        public void Disconnect()
        {
            if (string.IsNullOrEmpty(token)) { SetStatus(LinkState.NotPaired, "Not connected."); return; }
            StartCoroutine(DisconnectRoutine(outbox.Current, token));
            End(LinkState.NotPaired, "Disconnected from your therapist. The exercise works on its own.", notifyPatient: false);
        }

        /// <summary>Sends what is still waiting first, because disconnecting ends the token.</summary>
        IEnumerator DisconnectRoutine(TelemetryOutbox.Box box, string bearer)
        {
            for (int tries = 0; box != null && box.Count > 0 && !box.Refused && tries < 5;)
            {
                if (flushBusy) { yield return null; continue; }
                tries++;
                yield return FlushTelemetry(box);
            }
            // still offline: the events are on disk and the token has to stay valid for them
            if (box != null && box.Count > 0 && !box.Refused) yield break;
            using (var req = MakeRequest("POST", "/api/vr/disconnect", "{}", bearer: bearer))
                yield return req.SendWebRequest();
        }

        void End(LinkState state, string message, bool notifyPatient)
        {
            token = null;
            pendingResults.Clear();
            SetStatus(state, message);
            if (notifyPatient) SessionCommandRouter.Instance?.OnLinkEnded(message);
        }

        // ------------------------------------------------------------------ loop

        // a session whose scene is being loaded: applied once that scene's environment has registered
        Dictionary<string, object> pendingSession;
        float pendingSince;

        void Update()
        {
            if (pendingSession != null)
            {
                var env = SessionCommandRouter.Instance != null ? SessionCommandRouter.Instance.Environment : null;
                if (env != null && env.SceneSlug == SceneSlug)
                {
                    var s = pendingSession;
                    pendingSession = null;
                    SetStatus(State, "Connected to your therapist.");
                    ApplySession(s);
                }
                else if (Time.unscaledTime - pendingSince > 30f)
                {
                    pendingSession = null;
                    SetStatus(State, $"Connected, but \"{SceneName}\" could not be opened.");
                    QueueTelemetry("error", new Dictionary<string, object> { { "message", $"Could not open the session scene {SceneSlug}" } });
                }
            }
            float now = Time.unscaledTime;
            // events of this session, and those of earlier ones that ended or lost power while the headset was offline
            if (!flushBusy && now >= nextFlush)
            {
                var box = outbox.Next(State != LinkState.Reconnecting && State != LinkState.Connecting);
                if (box != null) StartCoroutine(FlushTelemetry(box));
            }
            if (string.IsNullOrEmpty(token)) return;

            if (!heartbeatBusy && now >= nextHeartbeat) StartCoroutine(Heartbeat());

            if (State != LinkState.Connected) return;
            if (!pollBusy && now >= nextPoll && SessionStatus == "IN_PROGRESS") StartCoroutine(PollCommands());
            if (!resultBusy && pendingResults.Count > 0) StartCoroutine(SendPendingResults());
        }

        string ClientState()
        {
            var host = SessionCommandRouter.Instance != null ? SessionCommandRouter.Instance.Host : null;
            if (host == null) return "LOADING";
            switch (host.SessionStateName)
            {
                case "Running": return "RUNNING";
                case "Paused": return "PAUSED";
                case "Stopped": return "STOPPED";
                default: return "READY";
            }
        }

        void OnRouterStateChanged()
        {
            if (string.IsNullOrEmpty(token)) return;
            // a new app state is reported right away rather than at the next regular heartbeat
            if (ClientState() != lastClientState) nextHeartbeat = Mathf.Min(nextHeartbeat, Time.unscaledTime + 0.2f);
            ReportConfig(null, force: false);
        }

        IEnumerator Heartbeat()
        {
            heartbeatBusy = true;
            string state = ClientState();
            using (var req = MakeRequest("POST", "/api/vr/heartbeat", MiniJson.Serialize(new Dictionary<string, object> { { "state", state } })))
            {
                yield return req.SendWebRequest();
                heartbeatBusy = false;
                if (string.IsNullOrEmpty(token)) yield break;   // disconnected meanwhile

                if (req.result == UnityWebRequest.Result.Success)
                {
                    lastClientState = state;
                    nextHeartbeat = Time.unscaledTime + heartbeatInterval;
                    Dictionary<string, object> d = null;
                    try { d = MiniJson.ParseObject(req.downloadHandler.text); } catch { /* keep going */ }
                    string status = MiniJson.Str(d, "sessionStatus");
                    if (!string.IsNullOrEmpty(status)) SessionStatus = status;

                    if (State == LinkState.Reconnecting)
                    {
                        // nothing that queued while offline may raise exposure (see PollCommands)
                        firstPollAfterReconnect = true;
                        SetStatus(LinkState.Connected, "Connected to your therapist again.");
                        SessionCommandRouter.Instance?.OnLinkRestored();
                        ReportConfig("reconnected", force: true);
                    }
                    if (status == "COMPLETED" || status == "CANCELLED")
                    {
                        End(LinkState.Ended, "Your therapist has ended the session online. You can keep going here or finish when you are ready.", true);
                        yield break;
                    }
                    if (d != null && d.TryGetValue("therapistConnected", out object there) && there is bool present) SetTherapistPresent(present);
                    if (MiniJson.Num(d, "pendingCommands") > 0) nextPoll = Time.unscaledTime;
                }
                else if (req.responseCode == 401)
                {
                    LinkRefused(req);
                }
                else
                {
                    nextHeartbeat = Time.unscaledTime + reconnectRetrySeconds;
                    if (State == LinkState.Connected)
                    {
                        SetStatus(LinkState.Reconnecting, "Connection lost. Trying again... Nothing changes in the scene meanwhile.");
                        SessionCommandRouter.Instance?.OnLinkLost();
                    }
                }
            }
        }

        /// <summary>
        /// The server no longer accepts this pairing. After an emergency stop, withdrawn consent or a revoked key it
        /// also asks for the calm state; after an ordinary end the scene stays as it is.
        /// </summary>
        void LinkRefused(UnityWebRequest req)
        {
            Dictionary<string, object> d = null;
            try { d = MiniJson.ParseObject(req.downloadHandler.text); } catch { /* an answer without details is an ordinary end */ }
            var router = SessionCommandRouter.Instance;
            if (!(d != null && d.TryGetValue("forceSafeState", out object force) && force is bool on && on))
            {
                End(LinkState.Ended, "The connection to your therapist has ended. The scene stays as it is. You can pause or finish at any time.", true);
                return;
            }
            string reason = MiniJson.Str(d, "reason") ?? "UNKNOWN";
            const string message = "The session has been stopped. You are safe. The scene is calm now.\nYou can take the headset off whenever you like.";
            // reported before the link ends: afterwards nothing is queued any more
            QueueTelemetry("safe_state.entered", new Dictionary<string, object>
            {
                { "reason", reason }, { "stage", router != null && router.Environment != null ? router.Environment.CurrentStageId : 0 }
            });
            router?.ForceSafeState(message);
            End(LinkState.Ended, message, false);
        }

        bool therapistPresent = true;

        /// <summary>Tells the patient once when the therapist's page has gone, and once when it is back.</summary>
        void SetTherapistPresent(bool present)
        {
            if (present == therapistPresent) return;
            therapistPresent = present;
            SessionCommandRouter.Instance?.OnTherapistPresence(present);
        }

        IEnumerator PollCommands()
        {
            pollBusy = true;
            using (var req = MakeRequest("GET", "/api/vr/commands", null))
            {
                yield return req.SendWebRequest();
                nextPoll = Time.unscaledTime + commandPollSeconds;
                pollBusy = false;
                if (string.IsNullOrEmpty(token)) yield break;   // disconnected meanwhile
                // the poll runs every 2 s, so an emergency stop is usually heard here, before the next heartbeat
                if (req.responseCode == 401) { LinkRefused(req); yield break; }
                if (req.result != UnityWebRequest.Result.Success) yield break;   // the heartbeat handles lost connections

                List<object> commands = null;
                try { commands = MiniJson.Arr(MiniJson.ParseObject(req.downloadHandler.text), "commands"); }
                catch { yield break; }
                bool afterReconnect = firstPollAfterReconnect;
                firstPollAfterReconnect = false;
                if (commands == null) yield break;

                foreach (var o in commands)
                {
                    if (!(o is Dictionary<string, object> cmd)) continue;
                    string id = MiniJson.Str(cmd, "id");
                    if (string.IsNullOrEmpty(id)) continue;
                    if (handled.TryGetValue(id, out ChangeResult earlier))
                    {
                        // carried out before, but the server didn't hear of it: answer again, change nothing
                        if (!pendingResults.Exists(p => p.id == id)) AddResult(id, earlier);
                        continue;
                    }
                    var changes = new List<ParameterChange>();
                    var list = MiniJson.Arr(cmd, "changes");
                    if (list != null)
                        foreach (var c in list)
                            if (c is Dictionary<string, object> ch && MiniJson.Str(ch, "parameter") is string key)
                                changes.Add(new ParameterChange(key, ch.TryGetValue("value", out object v) ? v : null));

                    double age = MiniJson.Num(cmd, "ageSeconds", -1);
                    bool stale = afterReconnect || age > maxRaiseCommandAgeSeconds;
                    var router = SessionCommandRouter.Instance;
                    ChangeResult r = router != null
                        ? router.HandleChanges(id, changes, CommandOrigin.Therapist, stale)
                        : ChangeResult.Fail("The headset is still loading.");

                    handled[id] = r;
                    AddResult(id, r);
                }
            }
        }

        /// <summary>Queues the answer to a command, with the settings the scene runs with now.</summary>
        void AddResult(string id, ChangeResult r)
        {
            var router = SessionCommandRouter.Instance;
            var config = router != null ? router.CurrentConfig() : null;
            if (config != null) lastSentConfigJson = MiniJson.Serialize(config);
            var body = new Dictionary<string, object>
            {
                { "status", r.ok ? "APPLIED" : "FAILED" },
                { "message", Truncate(r.message, 500) }
            };
            if (config != null) body["appliedConfig"] = config;
            pendingResults.Add(new PendingResult { id = id, json = MiniJson.Serialize(body) });
        }

        IEnumerator SendPendingResults()
        {
            resultBusy = true;
            while (pendingResults.Count > 0 && State == LinkState.Connected)
            {
                var p = pendingResults[0];
                using (var req = MakeRequest("POST", "/api/vr/commands/" + UnityWebRequest.EscapeURL(p.id) + "/result", p.json))
                {
                    yield return req.SendWebRequest();
                    if (req.result == UnityWebRequest.Result.Success || (req.responseCode >= 400 && req.responseCode < 500))
                        pendingResults.Remove(p);   // done, or the server will never accept it (e.g. already reported)
                    else break;                      // network trouble: retry later
                }
            }
            resultBusy = false;
        }

        // ------------------------------------------------------------------ telemetry and configuration reports

        public void QueueTelemetry(string type, Dictionary<string, object> data)
        {
            if (State == LinkState.NotPaired || State == LinkState.Ended || State == LinkState.Connecting) return;
            var e = new Dictionary<string, object>
            {
                { "type", type },
                { "eventId", Guid.NewGuid().ToString("N") },   // stored once, however often it is sent
                { "occurredAt", DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ") },
                { "data", Sanitise(data) }
            };
            outbox.Add(MiniJson.Serialize(e));
        }

        static Dictionary<string, object> Sanitise(Dictionary<string, object> data)
        {
            var clean = new Dictionary<string, object>();
            if (data == null) return clean;
            foreach (var kv in data)
            {
                object v = kv.Value;
                switch (v)
                {
                    case null: case bool _: case double _: break;
                    case float f: v = Math.Round(f, 3); break;
                    case int n: v = (double)n; break;
                    case long l: v = (double)l; break;
                    case string s: v = Truncate(s, 500); break;
                    default: v = Truncate(MiniJson.Serialize(v), 500); break;
                }
                clean[Truncate(kv.Key, 60)] = v;
            }
            return clean;
        }

        IEnumerator FlushTelemetry(TelemetryOutbox.Box box)
        {
            flushBusy = true;
            var batch = outbox.Peek(box, MaxEventsPerRequest);
            // sentAt lets the server work out how wrong this headset's clock is and put the event times right
            string json = "{\"sentAt\":\"" + DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", System.Globalization.CultureInfo.InvariantCulture)
                          + "\",\"events\":[" + string.Join(",", batch) + "]}";
            using (var req = MakeRequest("POST", "/api/vr/telemetry", json, bearer: box.Token, server: box.Url))
            {
                yield return req.SendWebRequest();
                if (req.result == UnityWebRequest.Result.Success || req.responseCode == 400)
                {
                    // 400 = the server rejected the batch (e.g. an unknown type in an older backend): drop it, the
                    // local session log still has every event
                    if (req.responseCode == 400) Debug.LogWarning("MindScene: telemetry batch rejected: " + req.downloadHandler.text);
                    outbox.Confirm(box, batch);
                    nextFlush = Time.unscaledTime + (box.Count > 0 ? 0.2f : telemetryFlushSeconds);
                }
                else
                {
                    // 401 = this pairing is over. The events wait in case the headset pairs with the same session again.
                    if (req.responseCode == 401) outbox.Refuse(box);
                    nextFlush = Time.unscaledTime + (State == LinkState.Connected ? telemetryFlushSeconds : 10f);
                }
            }
            flushBusy = false;
        }

        /// <summary>
        /// Sends the configuration the scene actually runs with (parameter.applied) when it changed for a reason the
        /// dashboard did not request: a stage implied other settings, the patient used the exit, or a reconnection.
        /// </summary>
        void ReportConfig(string reason, bool force)
        {
            var router = SessionCommandRouter.Instance;
            if (router == null || router.Environment == null || State == LinkState.NotPaired || State == LinkState.Ended) return;
            if (SceneSlug != null && SceneSlug != router.Environment.SceneSlug) return;
            var config = router.CurrentConfig();
            string json = MiniJson.Serialize(config);
            if (!force && json == lastSentConfigJson) return;
            string previous = lastSentConfigJson;
            lastSentConfigJson = json;

            var data = new Dictionary<string, object>(config)
            {
                ["parameter"] = ChangedKeys(previous, config),
                ["reason"] = reason ?? router.Environment.LastChangeReason ?? "scene"
            };
            QueueTelemetry("parameter.applied", data);
        }

        static string ChangedKeys(string previousJson, Dictionary<string, object> now)
        {
            Dictionary<string, object> before = null;
            try { before = previousJson != null ? MiniJson.ParseObject(previousJson) : null; } catch { }
            if (before == null) return "all";
            var keys = new List<string>();
            foreach (var kv in now)
                if (!before.TryGetValue(kv.Key, out object old) || MiniJson.Serialize(old) != MiniJson.Serialize(kv.Value))
                    keys.Add(kv.Key);
            return keys.Count == 0 ? "none" : string.Join(", ", keys);
        }

        // ------------------------------------------------------------------ helpers

        UnityWebRequest MakeRequest(string method, string path, string json, bool authorised = true, string bearer = null, string server = null)
        {
            var req = new UnityWebRequest((server ?? baseUrl).TrimEnd('/') + path, method)
            {
                downloadHandler = new DownloadHandlerBuffer(),
                timeout = Mathf.CeilToInt(requestTimeoutSeconds)
            };
            if (json != null)
            {
                req.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(json));
                req.SetRequestHeader("Content-Type", "application/json");
            }
            req.SetRequestHeader("Accept", "application/json");
            string auth = bearer ?? token;
            if (authorised && !string.IsNullOrEmpty(auth)) req.SetRequestHeader("Authorization", "Bearer " + auth);
            return req;
        }

        static string ErrorMessage(UnityWebRequest req, string fallback)
        {
            try
            {
                string msg = MiniJson.Str(MiniJson.ParseObject(req.downloadHandler.text), "message");
                if (!string.IsNullOrEmpty(msg)) return msg;
            }
            catch { }
            return req.result == UnityWebRequest.Result.ConnectionError ? "The server could not be reached. Check the network and try again." : fallback;
        }

        static string Truncate(string s, int max) => s == null ? null : s.Length <= max ? s : s.Substring(0, max);

        void SetStatus(LinkState state, string message)
        {
            bool changed = state != State || message != StatusMessage;
            State = state;
            StatusMessage = message;
            if (changed)
            {
                SessionCommandRouter.Instance?.MarkDirty();
                Changed?.Invoke();
            }
        }
    }
}
