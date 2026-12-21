using System;
using System.Collections.Generic;
using System.Text.RegularExpressions;

namespace AgentMasterVR.Core
{
    /// <summary>
    /// Filters Voice Manager replies for spoken TTS playback, mirroring `shared/voice/voicePrompt.ts`.
    /// Recognizes ignore sentinels, strips visual footers after standalone `---`,
    /// strips markdown formatting, and pops complete sentences for low-latency streaming TTS.
    /// </summary>
    public static class VoiceReplyFilter
    {
        public const string IgnoreSentinel = "[[AM3000_NO_REPLY]]";

        static readonly Regex DcpBanner = new(@"^\s*▣\s*DCP\s*\|[\s\S]*$", RegexOptions.Compiled);
        static readonly Regex DcpPairedTag = new(@"<dcp\b[^>]*>[\s\S]*?</dcp\b[^>]*>", RegexOptions.Compiled | RegexOptions.IgnoreCase);
        static readonly Regex DcpUnclosedTag = new(@"<dcp\b[^>]*>[\s\S]*$", RegexOptions.Compiled | RegexOptions.IgnoreCase);
        static readonly Regex DcpTrailingPartialTag = new(@"</?dcp\b[^>]*$", RegexOptions.Compiled | RegexOptions.IgnoreCase);
        static readonly Regex DcpStrayTag = new(@"</?dcp\b[^>]*>", RegexOptions.Compiled | RegexOptions.IgnoreCase);
        static readonly Regex DcpCompactMarker = new(@"(?<![A-Za-z0-9._-])@(?:[1-9]\d*|b[1-9]\d*|blocked)@(?:[ \t]+\[(?:low|medium|high)\])?(?![A-Za-z0-9_])", RegexOptions.Compiled | RegexOptions.IgnoreCase);
        static readonly Regex DcpParameterSuffix = new(@"(?:^|\r?\n)m\d+</parameter>\s*$", RegexOptions.Compiled | RegexOptions.IgnoreCase);
        static readonly Regex HorizontalBeforeNewline = new(@"[ \t]+\n", RegexOptions.Compiled);
        static readonly Regex ExcessNewlines = new(@"\n{3,}", RegexOptions.Compiled);
        static readonly Regex MarkdownLink = new(@"\[([^\]]+)\]\([^)]+\)", RegexOptions.Compiled);
        static readonly Regex InlineCode = new(@"`([^`]+)`", RegexOptions.Compiled);
        static readonly Regex BoldItalic = new(@"[*_]{1,3}", RegexOptions.Compiled);
        static readonly Regex Heading = new(@"(?m)^#{1,6}\s+", RegexOptions.Compiled);
        static readonly Regex StandaloneRule = new(@"(?m)^\s*---\s*$", RegexOptions.Compiled);
        static readonly Regex MultiWhitespace = new(@"\s+", RegexOptions.Compiled);

        /// <summary>Removes OpenCode DCP plugin reminders, message IDs, compact markers, and banners.</summary>
        public static string StripDcpArtifacts(string text)
        {
            if (string.IsNullOrEmpty(text))
                return string.Empty;
            if (DcpBanner.IsMatch(text))
                return string.Empty;

            var cleaned = DcpPairedTag.Replace(text, "\n");
            cleaned = DcpUnclosedTag.Replace(cleaned, string.Empty);
            cleaned = DcpTrailingPartialTag.Replace(cleaned, string.Empty);
            cleaned = DcpStrayTag.Replace(cleaned, string.Empty);
            cleaned = DcpCompactMarker.Replace(cleaned, string.Empty);
            cleaned = DcpParameterSuffix.Replace(cleaned, string.Empty);
            cleaned = HorizontalBeforeNewline.Replace(cleaned, "\n");
            cleaned = ExcessNewlines.Replace(cleaned, "\n\n");
            return cleaned.Trim();
        }

        public static bool IsIgnoreReply(string text)
        {
            var stripped = StripDcpArtifacts(text);
            if (string.IsNullOrWhiteSpace(stripped))
                return false;
            var clean = stripped.Trim('`', '"', '\'', '*', '.', ' ').ToUpperInvariant();
            return clean == IgnoreSentinel;
        }

        public static bool IsIgnorePrefix(string text)
        {
            var stripped = StripDcpArtifacts(text);
            if (string.IsNullOrWhiteSpace(stripped))
                return false;
            var clean = stripped.TrimStart('`', '"', '\'', ' ').ToUpperInvariant();
            return clean.Length > 0 && IgnoreSentinel.StartsWith(clean, StringComparison.Ordinal);
        }

        /// <summary>Extracts the spoken portion before a standalone `---` separator and removes markdown noise.</summary>
        public static string ExtractSpokenText(string raw)
        {
            var source = StripDcpArtifacts(raw);
            if (string.IsNullOrWhiteSpace(source) || IsIgnoreReply(source))
                return string.Empty;

            var ruleMatch = StandaloneRule.Match(source);
            var spoken = ruleMatch.Success ? source.Substring(0, ruleMatch.Index) : source;

            spoken = MarkdownLink.Replace(spoken, "$1");
            spoken = InlineCode.Replace(spoken, "$1");
            spoken = Heading.Replace(spoken, "");
            spoken = BoldItalic.Replace(spoken, "");
            spoken = MultiWhitespace.Replace(spoken, " ").Trim();
            return spoken;
        }

        /// <summary>
        /// Splits out complete sentences from <paramref name="buffer"/> starting at <paramref name="cursor"/>,
        /// advancing <paramref name="cursor"/> past the emitted sentences.
        /// </summary>
        public static List<string> PopSpeakableSentences(string buffer, ref int cursor, bool flushAll)
        {
            var result = new List<string>();
            if (string.IsNullOrEmpty(buffer) || IsIgnoreReply(buffer) || IsIgnorePrefix(buffer))
                return result;

            var spoken = ExtractSpokenText(buffer);
            if (cursor >= spoken.Length)
                return result;

            while (cursor < spoken.Length)
            {
                var boundary = FindSentenceEnd(spoken, cursor);
                if (boundary < 0)
                    break;

                var sentence = spoken.Substring(cursor, boundary - cursor + 1).Trim();
                cursor = boundary + 1;
                while (cursor < spoken.Length && char.IsWhiteSpace(spoken[cursor]))
                    cursor++;

                if (sentence.Length > 0)
                    result.Add(sentence);
            }

            if (flushAll && cursor < spoken.Length)
            {
                var tail = spoken.Substring(cursor).Trim();
                cursor = spoken.Length;
                if (tail.Length > 0)
                    result.Add(tail);
            }

            return result;
        }

        static int FindSentenceEnd(string text, int start)
        {
            for (var i = start; i < text.Length; i++)
            {
                var c = text[i];
                if (c != '.' && c != '!' && c != '?')
                    continue;
                if (i + 1 == text.Length || char.IsWhiteSpace(text[i + 1]))
                {
                    if (i - start >= 6)
                        return i;
                }
            }
            return -1;
        }
    }
}
