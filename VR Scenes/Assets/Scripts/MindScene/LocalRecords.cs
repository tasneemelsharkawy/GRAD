using System;
using System.IO;
using UnityEngine;

namespace MindScene
{
    /// <summary>
    /// Files about a session on this device. A headset keeps none: what the therapist needs goes to the server, and what still
    /// has to be sent waits in the outbox (TelemetryOutbox) for five hours at most. Files are written only in the Unity
    /// Editor, for people who work on the app.
    ///
    /// Earlier versions of the app wrote them on headsets too, readable and for good. They are deleted when the app starts,
    /// seven days after they were last changed.
    /// </summary>
    public static class LocalRecords
    {
        public const int KeepDays = 7;

        /// <summary>Whether session files may be written here.</summary>
        public static bool Allowed => Application.isEditor;

        /// <summary>The files the app writes or used to write, per folder. Nothing else in the folders is touched.</summary>
        static readonly string[][] Files =
        {
            new[] { "MindWellSessions", "session-*.jsonl" },
            new[] { "AquaphobiaSessions", "session_*.json" },
            new[] { "AquaphobiaSessions", "discomfort_ratings.csv" },
        };

        /// <summary>Deletes session files that are older than KeepDays. Returns how many.</summary>
        public static int DeleteOld(string root, DateTime nowUtc)
        {
            int deleted = 0;
            foreach (var f in Files)
            {
                try
                {
                    string folder = Path.Combine(root, f[0]);
                    if (!Directory.Exists(folder)) continue;
                    foreach (var path in Directory.GetFiles(folder, f[1]))
                    {
                        // one file that can't be deleted must not keep the others
                        try
                        {
                            if (nowUtc - File.GetLastWriteTimeUtc(path) < TimeSpan.FromDays(KeepDays)) continue;
                            File.Delete(path);
                            deleted++;
                        }
                        catch (Exception e) { Debug.LogWarning("MindScene: could not delete an old session file: " + e.Message); }
                    }
                }
                catch (Exception e) { Debug.LogWarning("MindScene: could not look for old session files: " + e.Message); }
            }
            return deleted;
        }
    }
}
