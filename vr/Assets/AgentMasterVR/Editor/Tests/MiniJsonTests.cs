using System.Collections.Generic;
using AgentMasterVR.Core;
using NUnit.Framework;

namespace AgentMasterVR.Tests
{
    public class MiniJsonTests
    {
        [Test]
        public void RoundTripsNestedObjectsArraysNumbersAndEscapes()
        {
            var payload = new Dictionary<string, object>
            {
                ["id"] = "TASK-7",
                ["ok"] = true,
                ["cost"] = 1.25,
                ["note"] = "line1\n\"quoted\" \u2192 ok",
                ["items"] = new List<object> { "a", 42L, false }
            };

            var json = MiniJson.Serialize(payload);
            var parsed = MiniJson.DeserializeObject(json);

            Assert.That(parsed, Is.Not.Null);
            Assert.That(parsed.GetString("id"), Is.EqualTo("TASK-7"));
            Assert.That(parsed.GetBool("ok"), Is.True);
            Assert.That(parsed.GetDouble("cost"), Is.EqualTo(1.25).Within(0.0001));
            Assert.That(parsed.GetString("note"), Is.EqualTo("line1\n\"quoted\" \u2192 ok"));
            Assert.That(parsed.GetList("items")?.Count, Is.EqualTo(3));
        }

        [Test]
        public void HandlesMalformedInputSafely()
        {
            Assert.That(MiniJson.DeserializeObject(""), Is.Null);
            Assert.That(MiniJson.DeserializeObject(null), Is.Null);
            Assert.DoesNotThrow(() => MiniJson.Deserialize("{broken"));
        }
    }
}
