using System;
using System.Collections.Generic;
using Aquaphobia;
using NUnit.Framework;

namespace MindScene.Tests
{
    /// <summary>
    /// The promise every therapy scene makes to the website (ITherapyEnvironment), checked for every scene in the catalog.
    /// Run: Window > General > Test Runner > EditMode.
    /// </summary>
    [TestFixtureSource(typeof(Contract), nameof(Contract.SceneSlugs))]
    public class EnvironmentContractTests
    {
        readonly string slug;
        AquaphobiaEnvironment env;

        public EnvironmentContractTests(string slug) { this.slug = slug; }

        [SetUp] public void Open() { env = Contract.Open(slug); }
        [TearDown] public void Close() { Contract.Close(); }

        // ------------------------------------------------------------------ the calm state

        [Test]
        public void SafeState_IsReachableFromEveryStage()
        {
            foreach (var stage in env.Stages)
            {
                env.ApplyChanges(new[] { new ParameterChange("exposureStage", stage.id) }, false, "therapist");
                Assert.AreEqual(stage.id, env.CurrentStageId, "the test could not go to the stage first");
                env.EnterSafeState("emergency_stop");
                Assert.AreEqual(1, env.CurrentStageId, $"from stage {stage.id}");
                Assert.AreEqual("emergency_stop", env.LastChangeReason);
            }
        }

        [Test]
        public void SafeState_IsIdempotent()
        {
            env.ApplyChanges(new[] { new ParameterChange("exposureStage", env.Stages[env.Stages.Count - 1].id) }, false, "therapist");
            int stageChanges = 0;
            env.StageChanged += (from, to, reason) => stageChanges++;
            env.EnterSafeState("patient_exit");
            string once = MiniJson.Serialize(Contract.Config(env));
            env.EnterSafeState("patient_exit");
            env.EnterSafeState("patient_exit");
            Assert.AreEqual(once, MiniJson.Serialize(Contract.Config(env)), "a second call must change nothing");
            Assert.AreEqual(1, stageChanges, "the stage change is announced once");
        }

        [Test]
        public void SafeState_CalmsEverythingThatMadeTheSceneHarder()
        {
            var hard = new Dictionary<string, object>
            {
                { "intensity", "HIGH" }, { "waterMovement", 90.0 }, { "waterClarity", 10.0 }, { "poolActivity", 100.0 }, { "lighting", "DIM" }, { "weather", "RAIN" },
                { "ambientVolume", 100.0 }, { "waterSoundVolume", 100.0 }, { "seaDepth", 60.0 }, { "sharkCount", 8.0 }, { "sharkSize", "LARGE" }, { "sharkDistance", 1.0 },
            };
            var before = ApplyOffered(hard);
            env.EnterSafeState("patient_exit");
            var calm = Contract.Config(env);
            var expected = new Dictionary<string, object>
            {
                { "intensity", "LOW" }, { "waterMovement", 10.0 }, { "waterClarity", 95.0 }, { "poolActivity", 0.0 }, { "lighting", "BRIGHT" }, { "weather", "CLEAR" },
                { "ambientVolume", 30.0 }, { "waterSoundVolume", 30.0 }, { "seaDepth", 8.0 },
            };
            foreach (var kv in expected)
                if (before.Contains(Name(kv.Key))) Assert.AreEqual(kv.Value, calm[Name(kv.Key)], kv.Key);
            foreach (var key in new[] { "sharkCount", "sharkDistance" })
                if (before.Contains(key)) Assert.AreNotEqual(hard[key], calm[key], key);
        }

        [Test]
        public void SafeState_NeverMakesAnythingHarderOrLouder()
        {
            ApplyOffered(new Dictionary<string, object>
            {
                { "intensity", "LOW" }, { "waterMovement", 0.0 }, { "waterClarity", 100.0 }, { "ambientVolume", 0.0 }, { "waterSoundVolume", 5.0 }, { "seaDepth", 6.0 },
            });
            env.EnterSafeState("emergency_stop");
            var calm = Contract.Config(env);
            Assert.AreEqual(0.0, calm[Name("waterMovement")]);
            Assert.AreEqual(100.0, calm["waterClarity"]);
            Assert.AreEqual(0.0, calm["ambientVolume"], "a silent scene must stay silent");
            Assert.AreEqual(5.0, calm["waterSoundVolume"]);
            if (calm.ContainsKey("seaDepth")) Assert.AreEqual(6.0, calm["seaDepth"]);
        }

        // ------------------------------------------------------------------ things in the scene (the indoor pool only)

        ParameterChange[] One(string key, object value) => new[] { new ParameterChange(key, value) };

        [Test]
        public void EmptyPool_OnlyWhileThePatientStaysOnTheDeck()
        {
            if (!SceneObjects.Knows(SceneObjects.WaterVisible)) Assert.Ignore("this scene has no changeable things");
            env.ApplyChanges(One("exposureStage", 4), false, "therapist");
            Assert.IsFalse(env.ValidateChanges(One(SceneObjects.WaterVisible, false), false, out _, out string error));
            Assert.IsNotEmpty(error);
            env.ApplyChanges(One("exposureStage", 3), false, "therapist");
            env.ApplyChanges(One(SceneObjects.WaterVisible, false), false, "therapist");
            Assert.IsFalse(env.ValidateChanges(One("exposureStage", 4), false, out _, out _), "no stage at the water without water");
            Assert.IsTrue(env.ValidateChanges(One(SceneObjects.WaterVisible, true), false, out bool raises, out _));
            Assert.IsTrue(raises, "filling the pool again raises the exposure");
        }

        [Test]
        public void SafeState_RestoresColoursAndHandholds_ButNeverFillsThePool()
        {
            if (!SceneObjects.Knows(SceneObjects.WaterVisible)) Assert.Ignore("this scene has no changeable things");
            foreach (var c in new[] { One(SceneObjects.WaterVisible, false), One("walls.color", "RED"), One("handrails.visible", false) }) env.ApplyChanges(c, false, "therapist");
            env.EnterSafeState("emergency_stop");
            var calm = Contract.Config(env);
            Assert.AreEqual(false, calm[SceneObjects.WaterVisible]);
            Assert.AreEqual("ORIGINAL", calm["walls.color"]);
            Assert.AreEqual(true, calm["handrails.visible"]);
        }

        static string Name(string key) => AquaphobiaSite.Current != null ? AquaphobiaSite.Current.ToCatalog(key) : key;

        /// <summary>Applies the settings this scene offers, one at a time, and returns their names.</summary>
        HashSet<string> ApplyOffered(Dictionary<string, object> values)
        {
            var offered = new HashSet<string>();
            foreach (var p in Contract.Parameters(slug)) offered.Add(MiniJson.Str(p, "key"));
            var applied = new HashSet<string>();
            foreach (var kv in values)
            {
                if (!offered.Contains(Name(kv.Key))) continue;
                env.ApplyChanges(new[] { new ParameterChange(Name(kv.Key), kv.Value) }, false, "therapist");
                Assert.AreEqual(kv.Value, Contract.Config(env)[Name(kv.Key)], kv.Key + ": the test could not set it first");
                applied.Add(Name(kv.Key));
            }
            return applied;
        }

        // ------------------------------------------------------------------ every setting the website offers

        [Test]
        public void EveryParameter_IsValidated()
        {
            foreach (var p in Contract.Parameters(slug))
            {
                string key = MiniJson.Str(p, "key");
                if (key == SessionCommandRouter.PauseKey) continue;   // handled by the router, see RouterContractTests
                foreach (object wrong in WrongValues(p))
                {
                    bool accepted = env.ValidateChanges(new[] { new ParameterChange(key, wrong) }, false, out _, out string error);
                    Assert.IsFalse(accepted, $"{key} accepted {MiniJson.Serialize(wrong)}");
                    Assert.IsNotEmpty(error, $"{key}: a refusal needs a reason the therapist can read");
                }
            }
            Assert.IsFalse(env.ValidateChanges(new[] { new ParameterChange("noSuchSetting", 1) }, false, out _, out _), "unknown settings are refused");
        }

        [Test]
        public void EveryParameter_IsAppliedAndReported()
        {
            foreach (var p in Contract.Parameters(slug))
            {
                string key = MiniJson.Str(p, "key");
                if (key == SessionCommandRouter.PauseKey) continue;
                foreach (object value in GoodValues(p))
                {
                    env.EnterSafeState("emergency_stop");
                    var changes = With(key, value);
                    Assert.IsTrue(env.ValidateChanges(changes, false, out _, out string error), $"{key} = {MiniJson.Serialize(value)}: {error}");
                    env.ApplyChanges(changes, false, "therapist");
                    var config = Contract.Config(env);
                    Assert.IsTrue(config.TryGetValue(key, out object reported), $"{key} is not reported to the website");
                    if (value is double number) Assert.AreEqual(number, (double)reported, 0.001, key);
                    else Assert.AreEqual(value, reported, key);
                }
            }
        }

        [Test]
        public void NothingIsReportedThatTheWebsiteDoesNotKnow()
        {
            var known = new HashSet<string>();
            foreach (var p in Contract.Parameters(slug)) known.Add(MiniJson.Str(p, "key"));
            var extra = new List<string>();
            foreach (var key in Contract.Config(env).Keys) if (!known.Contains(key) && !NotOffered.Contains(key)) extra.Add(key);
            Assert.IsEmpty(extra, "reported, but missing in the catalog: " + string.Join(", ", extra));
        }

        /// <summary>The stage decides these in the shark scene, so its catalog doesn't offer them; the server ignores them.</summary>
        static readonly HashSet<string> NotOffered = new HashSet<string> { "distanceFromPool", "waterDepth", "deepWaterFloat", "submergedView" };

        // ------------------------------------------------------------------ values

        /// <summary>Going into the water needs the edge to be open, and floating needs deep water: sent together, as the website does.</summary>
        List<ParameterChange> With(string key, object value)
        {
            var changes = new List<ParameterChange> { new ParameterChange(key, value) };
            bool deep = key == "deepWaterFloat" && true.Equals(value);
            if (deep) changes.Add(new ParameterChange("waterDepth", 1.25));
            if (deep || (key == "waterDepth" && (double)value > 0))
            {
                var site = AquaphobiaSite.Current;
                changes.Add(new ParameterChange(site != null ? site.ToCatalog("distanceFromPool") : "distanceFromPool", 0));
            }
            return changes;
        }

        static IEnumerable<object> GoodValues(Dictionary<string, object> p)
        {
            switch (MiniJson.Str(p, "type"))
            {
                case "number":
                    double min = MiniJson.Num(p, "min"), max = MiniJson.Num(p, "max"), step = MiniJson.Num(p, "step");
                    yield return max;
                    yield return min + Math.Round((max - min) / 2 / step) * step;
                    yield return min;
                    break;
                case "boolean":
                    yield return true;
                    yield return false;
                    break;
                default:
                    foreach (var o in MiniJson.Arr(p, "options")) yield return MiniJson.Str((Dictionary<string, object>)o, "value");
                    break;
            }
        }

        static IEnumerable<object> WrongValues(Dictionary<string, object> p)
        {
            yield return null;
            switch (MiniJson.Str(p, "type"))
            {
                case "number":
                    yield return MiniJson.Num(p, "min") - 1000;
                    yield return MiniJson.Num(p, "max") + 1000;
                    yield return double.NaN;
                    yield return "5";
                    break;
                case "boolean":
                    yield return "true";
                    yield return 1.0;
                    break;
                default:
                    yield return "NO_SUCH_OPTION";
                    yield return true;
                    break;
            }
        }
    }
}
