using AgentMasterVR.Core;
using NUnit.Framework;

namespace AgentMasterVR.Tests
{
    public class VoiceReplyFilterTests
    {
        [Test]
        public void RecognizesIgnoreSentinelAndPrefix()
        {
            Assert.That(VoiceReplyFilter.IsIgnoreReply("[[AM3000_NO_REPLY]]"), Is.True);
            Assert.That(VoiceReplyFilter.IsIgnoreReply("`[[am3000_no_reply]]`"), Is.True);
            Assert.That(VoiceReplyFilter.IsIgnorePrefix("[[AM3000"), Is.True);
            Assert.That(VoiceReplyFilter.IsIgnoreReply("Tests passed."), Is.False);
        }

        [Test]
        public void StripsVisualFooterAndMarkdownForSpokenText()
        {
            var raw = "All **tests** passed in `requestGuard.ts`.\n\n---\n\n| File | Status |\n| --- | --- |";
            Assert.That(VoiceReplyFilter.ExtractSpokenText(raw), Is.EqualTo("All tests passed in requestGuard.ts."));
        }

        [Test]
        public void PopsCompleteSentencesIncrementallyAndFlushesTail()
        {
            var cursor = 0;
            var first = VoiceReplyFilter.PopSpeakableSentences("First check passed. Still running the rest", ref cursor, flushAll: false);
            Assert.That(first, Is.EqualTo(new[] { "First check passed." }));

            var tail = VoiceReplyFilter.PopSpeakableSentences("First check passed. Still running the rest", ref cursor, flushAll: true);
            Assert.That(tail, Is.EqualTo(new[] { "Still running the rest" }));
        }

        [Test]
        public void SuppressesDcpWrappedIgnoreRepliesAndStripsDcpTagsFromSpokenText()
        {
            var ignored = "[[AM3000_NO_REPLY]]\n\n<dcp-system-reminder> Evaluate the conversation for compressible ranges.\n</dcp-system-reminder>\n\n@113@";
            Assert.That(VoiceReplyFilter.IsIgnoreReply(ignored), Is.True);
            Assert.That(VoiceReplyFilter.ExtractSpokenText(ignored), Is.EqualTo(string.Empty));

            var real = "The build passed.\n\n<dcp-system-reminder>Use the compress tool.</dcp-system-reminder>\n@113@";
            Assert.That(VoiceReplyFilter.ExtractSpokenText(real), Is.EqualTo("The build passed."));
        }
    }
}
