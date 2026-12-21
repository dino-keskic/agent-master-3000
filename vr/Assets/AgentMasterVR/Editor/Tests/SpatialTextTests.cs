using AgentMasterVR.Spatial;
using NUnit.Framework;

namespace AgentMasterVR.Tests
{
    public class SpatialTextTests
    {
        [Test]
        public void SanitizesBoxProneSymbolsWhilePreservingRichText()
        {
            var raw = "<color=#34D399><b>✓</b></color> Build ▸ Deploy • Done\u2192Ready";
            var clean = SpatialFonts.SanitizeText(raw);

            Assert.That(clean, Is.EqualTo("<color=#34D399><b>[ok]</b></color> Build > Deploy · Done->Ready"));
            Assert.That(clean, Does.Not.Contain("\u2713"));
            Assert.That(clean, Does.Not.Contain("\u25B8"));
            Assert.That(clean, Does.Not.Contain("\u2022"));
        }

        [Test]
        public void StripsSurrogateEmojisAndPreservesReadablePunctuation()
        {
            var raw = "🚀 Launch ready — “all good”… 100%";
            var clean = SpatialFonts.SanitizeText(raw);

            Assert.That(clean, Is.EqualTo(" Launch ready — “all good”… 100%"));
        }
    }
}
