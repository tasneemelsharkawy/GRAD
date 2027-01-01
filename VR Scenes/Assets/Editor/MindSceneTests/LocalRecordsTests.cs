using System;
using System.IO;
using NUnit.Framework;

namespace MindScene.Tests
{
    /// <summary>Session files from earlier versions go after seven days, and nothing else is touched.</summary>
    public class LocalRecordsTests
    {
        string root;

        [SetUp] public void Create() { root = Path.Combine(Path.GetTempPath(), "mindscene-records-" + Guid.NewGuid().ToString("N")); }
        [TearDown] public void Remove() { if (Directory.Exists(root)) Directory.Delete(root, true); }

        string Make(string folder, string name, double ageDays)
        {
            Directory.CreateDirectory(Path.Combine(root, folder));
            string path = Path.Combine(root, folder, name);
            File.WriteAllText(path, "{}");
            File.SetLastWriteTimeUtc(path, DateTime.UtcNow.AddDays(-ageDays));
            return path;
        }

        [Test]
        public void OldFilesGo_NewAndOtherFilesStay()
        {
            var old = new[]
            {
                Make("MindWellSessions", "session-20260101-100000.jsonl", 8), Make("AquaphobiaSessions", "session_20260101_100000_ab12cd34.json", 400),
                Make("AquaphobiaSessions", "discomfort_ratings.csv", 7.1),
            };
            var kept = new[]
            {
                Make("MindWellSessions", "session-20260201-100000.jsonl", 6.9), Make("AquaphobiaSessions", "notes.txt", 400),
                Make("mindwell_outbox", "waiting.outbox", 400), Make(".", "mindwell_link.json", 400),
            };
            Assert.AreEqual(old.Length, LocalRecords.DeleteOld(root, DateTime.UtcNow));
            foreach (var path in old) Assert.IsFalse(File.Exists(path), path);
            foreach (var path in kept) Assert.IsTrue(File.Exists(path), path);
            Assert.AreEqual(0, LocalRecords.DeleteOld(root, DateTime.UtcNow), "a second start finds nothing");
        }

        [Test]
        public void AnEmptyHeadset_IsNoProblem() { Assert.AreEqual(0, LocalRecords.DeleteOld(root, DateTime.UtcNow)); }
    }
}
