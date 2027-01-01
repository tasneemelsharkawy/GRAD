using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using NUnit.Framework;

namespace MindScene.Tests
{
    /// <summary>
    /// The server refuses a batch that holds a name it doesn't know, and everything else in that batch is lost with it.
    /// So the names used in the scripts and TELEMETRY_TYPES (Backend/src/scenes/telemetry.ts) must be the same.
    /// </summary>
    public class TelemetryContractTests
    {
        [Test]
        public void EventNames_MatchTheServer()
        {
            var used = new HashSet<string>();
            foreach (string file in Directory.GetFiles("Assets/Scripts", "*.cs", SearchOption.AllDirectories))
                foreach (Match m in Regex.Matches(File.ReadAllText(file), "(?:Telemetry\\.Send|QueueTelemetry)\\(\\s*\"([^\"]+)\""))
                    used.Add(m.Groups[1].Value);
            CollectionAssert.AreEquivalent(Contract.TelemetryTypes().ToList(), used.ToList());
        }
    }
}
