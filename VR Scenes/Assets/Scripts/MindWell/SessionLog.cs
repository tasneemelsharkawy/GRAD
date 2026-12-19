using System;
using System.Collections.Generic;
using System.IO;
using UnityEngine;

namespace MindWell
{
    /// <summary>
    /// Local, append-only session log (JSON Lines) under Application.persistentDataPath/MindWellSessions.
    /// Every command, result, safety event and patient action is written here first, so the record survives a lost
    /// connection. Dashboard-relevant events are also sent as telemetry (Telemetry.Send) when the headset is paired.
    /// </summary>
    public static class SessionLog
    {
        public static event Action<SessionEvent> EventLogged;
        public static string SessionId { get; private set; }
        public static string FilePath { get; private set; }
        public static readonly List<SessionEvent> Recent = new List<SessionEvent>();

        static float sessionStartRealtime = -1f;

        public static string Folder => Path.Combine(Application.persistentDataPath, "MindWellSessions");

        public static float SessionSeconds => sessionStartRealtime < 0f ? 0f : Time.realtimeSinceStartup - sessionStartRealtime;

        public static void BeginSession(string sessionId = null)
        {
            SessionId = string.IsNullOrEmpty(sessionId) ? DateTime.UtcNow.ToString("yyyyMMdd-HHmmss") : sessionId;
            sessionStartRealtime = Time.realtimeSinceStartup;
            Recent.Clear();
            try
            {
                Directory.CreateDirectory(Folder);
                FilePath = Path.Combine(Folder, "session-" + Sanitise(SessionId) + ".jsonl");
            }
            catch (Exception e)
            {
                FilePath = null;
                Debug.LogWarning("MindWell: session log folder unavailable: " + e.Message);
            }
            Event("SessionStarted", SessionId);
        }

        public static void Event(string name, string detail = null)
        {
            var e = new SessionEvent
            {
                eventName = name,
                detail = detail,
                sessionSeconds = SessionSeconds,
                atUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
            };
            Recent.Add(e);
            if (Recent.Count > 200) Recent.RemoveAt(0);
            Write(JsonUtility.ToJson(e));
            EventLogged?.Invoke(e);
        }

        public static void Command(string commandId, string origin, string changes, ChangeResult r)
        {
            Write(JsonUtility.ToJson(new CommandRecord
            {
                commandId = commandId, origin = origin, changes = changes, ok = r != null && r.ok, message = r?.message,
                sessionSeconds = SessionSeconds, atUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
            }));
        }

        [Serializable]
        class CommandRecord
        {
            public string type = "command";
            public string commandId, origin, changes, message;
            public bool ok;
            public float sessionSeconds;
            public long atUnixMs;
        }

        static void Write(string line)
        {
            if (string.IsNullOrEmpty(FilePath)) BeginSessionFileOnly();
            if (string.IsNullOrEmpty(FilePath)) return;
            try { File.AppendAllText(FilePath, line + "\n"); }
            catch (Exception ex) { Debug.LogWarning("MindWell: could not write session log: " + ex.Message); }
        }

        static void BeginSessionFileOnly()
        {
            try
            {
                Directory.CreateDirectory(Folder);
                if (string.IsNullOrEmpty(SessionId)) SessionId = DateTime.UtcNow.ToString("yyyyMMdd-HHmmss") + "-pre";
                FilePath = Path.Combine(Folder, "session-" + Sanitise(SessionId) + ".jsonl");
            }
            catch { FilePath = null; }
        }

        static string Sanitise(string s)
        {
            foreach (char c in Path.GetInvalidFileNameChars()) s = s.Replace(c, '_');
            return s;
        }
    }
}
