using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using UnityEngine;

namespace Aquaphobia
{
    [Serializable]
    public class DiscomfortEntry
    {
        public float sessionSeconds;
        public int rating;            // 0-10, self-reported
        public int suds = -1;         // 0-100 (SUDS) when rated on the 0-100 scale; -1 = rated on the 0-10 scale
        public string source;         // "participant" or "prompt"
        public string zone;
        public bool inWater;
        public float waterDepthHereMetres;
        public float distanceFromWaterMetres;
    }

    [Serializable]
    public class PostSessionFeedback
    {
        public bool skipped;
        public int overallDiscomfort = -1;   // 0-10, -1 = not answered
        public int senseOfControl = -1;      // 0-10, -1 = not answered
        public List<string> hardestAspects = new List<string>();
        public string comments = "";
    }

    [Serializable]
    public class SessionRecord
    {
        public string sessionId;
        public string participantCode;
        public string startedUtc;
        public string endedUtc;
        public float durationSeconds;
        public string endReason;
        public string scenarioName;
        public string configurationJson;
        public List<DiscomfortEntry> discomfortRatings = new List<DiscomfortEntry>();
        public PostSessionFeedback postSession = new PostSessionFeedback();
    }

    /// <summary>
    /// Collects the optional 0-10 discomfort ratings and the post-session feedback and saves them as JSON (one file
    /// per session) plus a running CSV in Application.persistentDataPath/AquaphobiaSessions. Data stays on the
    /// local machine; there is no network code. The participant code is optional and free text.
    /// </summary>
    public class FeedbackManager : MonoBehaviour
    {
        public static FeedbackManager Instance { get; private set; }

        public string participantCode = "";
        public event Action PromptRequested;

        public bool SessionActive { get; private set; }
        public SessionRecord Current { get; private set; }
        public string LastSavedPath { get; private set; }

        float sessionSeconds;
        float nextPromptAt = -1f;
        bool saved;

        void Awake() { Instance = this; }

        void OnDestroy() { if (Instance == this) Instance = null; }

        public static string SaveFolder => Path.Combine(Application.persistentDataPath, "AquaphobiaSessions");

        public void BeginSession()
        {
            var cfg = ExposureConfiguration.Active;
            Current = new SessionRecord
            {
                sessionId = Guid.NewGuid().ToString("N").Substring(0, 8),
                participantCode = participantCode ?? "",
                startedUtc = DateTime.UtcNow.ToString("o"),
                scenarioName = cfg != null ? cfg.scenarioName : "",
                configurationJson = cfg != null ? JsonUtility.ToJson(cfg) : ""
            };
            sessionSeconds = 0f;
            saved = false;
            SessionActive = true;
            ScheduleNextPrompt();
        }

        void ScheduleNextPrompt()
        {
            var cfg = ExposureConfiguration.Active;
            if (cfg != null && cfg.enableDiscomfortRating && cfg.discomfortPromptIntervalMinutes > 0f)
                nextPromptAt = sessionSeconds + cfg.discomfortPromptIntervalMinutes * 60f;
            else
                nextPromptAt = -1f;
        }

        void Update()
        {
            if (!SessionActive) return;
            sessionSeconds += Time.deltaTime; // 0 while paused
            if (nextPromptAt > 0f && sessionSeconds >= nextPromptAt)
            {
                ScheduleNextPrompt();
                PromptRequested?.Invoke();
            }
        }

        public void AddDiscomfortRating(int rating, string source)
        {
            if (!SessionActive || Current == null) return;
            var env = EnvironmentManager.Instance;
            var water = WaterController.Instance;
            var player = FindAnyObjectByType<PlayerController>();

            var e = new DiscomfortEntry
            {
                sessionSeconds = sessionSeconds,
                rating = Mathf.Clamp(rating, 0, 10),
                source = source,
                zone = env != null ? env.CurrentZone : "",
                inWater = player != null && player.InWater,
                waterDepthHereMetres = player != null ? player.CurrentDepth : 0f,
                distanceFromWaterMetres = (player != null && water != null) ? water.DistanceToPoolXZ(player.FeetPosition) : -1f
            };
            Current.discomfortRatings.Add(e);
            ScheduleNextPrompt();
            if (pendingSuds < 0) RatingAdded?.Invoke(e);
        }

        /// <summary>Raised for every rating; SUDS ratings (0-100) carry suds >= 0.</summary>
        public event System.Action<DiscomfortEntry> RatingAdded;
        int pendingSuds = -1;

        /// <summary>A 0-100 distress rating (SUDS). Stored with its 0-10 equivalent so the existing exports still work.</summary>
        public void AddSudsRating(int suds, string source)
        {
            if (!SessionActive || Current == null) return;
            pendingSuds = Mathf.Clamp(suds, 0, 100);
            AddDiscomfortRating(Mathf.RoundToInt(pendingSuds / 10f), source);
            var list = Current.discomfortRatings;
            if (list.Count > 0) list[list.Count - 1].suds = pendingSuds;
            pendingSuds = -1;
            if (list.Count > 0) RatingAdded?.Invoke(list[list.Count - 1]);
        }

        public void EndSession(string reason)
        {
            if (!SessionActive || Current == null) return;
            SessionActive = false;
            Current.endedUtc = DateTime.UtcNow.ToString("o");
            Current.durationSeconds = sessionSeconds;
            Current.endReason = reason;
        }

        public string SubmitPostSession(PostSessionFeedback feedback)
        {
            if (Current == null) return null;
            Current.postSession = feedback ?? new PostSessionFeedback { skipped = true };
            return SaveToDisk();
        }

        string SaveToDisk()
        {
            try
            {
                Directory.CreateDirectory(SaveFolder);
                string stamp = DateTime.UtcNow.ToString("yyyyMMdd_HHmmss");
                string path = Path.Combine(SaveFolder, $"session_{stamp}_{Current.sessionId}.json");
                File.WriteAllText(path, JsonUtility.ToJson(Current, true));

                string csv = Path.Combine(SaveFolder, "discomfort_ratings.csv");
                bool exists = File.Exists(csv);
                var sb = new StringBuilder();
                if (!exists) sb.AppendLine("sessionId,participantCode,sessionSeconds,rating,source,zone,inWater,waterDepthM,distanceFromWaterM");
                foreach (var e in Current.discomfortRatings)
                    sb.AppendLine($"{Current.sessionId},{Csv(Current.participantCode)},{e.sessionSeconds:0.0},{e.rating},{e.source},{Csv(e.zone)},{e.inWater},{e.waterDepthHereMetres:0.00},{e.distanceFromWaterMetres:0.00}");
                File.AppendAllText(csv, sb.ToString());

                LastSavedPath = path;
                saved = true;
                return path;
            }
            catch (Exception ex)
            {
                Debug.LogError("FeedbackManager: could not save session: " + ex.Message);
                return null;
            }
        }

        static string Csv(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            return "\"" + s.Replace("\"", "\"\"") + "\"";
        }

        void OnApplicationQuit()
        {
            // never lose a session's data if the application is closed early
            if (SessionActive) EndSession("Application closed");
            if (Current != null && !saved && Current.endedUtc != null) SaveToDisk();
        }
    }
}