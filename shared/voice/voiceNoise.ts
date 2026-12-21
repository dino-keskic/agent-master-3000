/**
 * Pure non-speech annotation cleanup and idle noise/filler filtering so live
 * Voice Mode ignores coughs, throat clears, laughter, and meaningless noise
 * rather than sending spurious prompts to an agent.
 */

const BRACKET_MARKER_RE = /\[[^\]\n]{1,40}\]/g;
const PAREN_NOISE_RE = /\((?:[^)\n]*\b(?:cough\w*|laugh\w*|chuckle\w*|sigh\w*|gasp\w*|snort\w*|groan\w*|clear(?:ing)?\s+throat|sniff\w*|sneeze\w*|music|silence|noise|static|applause|inaudible|blank[_\s-]*audio|unintelligible)\b[^)\n]*)\)/gi;
const ASTERISK_NOISE_RE = /\*(?:[^*\n]{1,40})\*/g;
const MUSIC_NOTES_RE = /♪+/g;

/** Single filler / vocalized noise words that never form a standalone command. */
const PURE_FILLER_WORDS = new Set([
  'ah',
  'aah',
  'ahem',
  'achoo',
  'bleh',
  'cough',
  'eh',
  'er',
  'erm',
  'haha',
  'hahaha',
  'heh',
  'hm',
  'hmm',
  'hmmm',
  'huh',
  'meh',
  'mhm',
  'mm',
  'mmm',
  'oh',
  'oof',
  'ouch',
  'pff',
  'pfft',
  'psst',
  'shh',
  'sigh',
  'tsk',
  'ugh',
  'uh',
  'uhh',
  'um',
  'umm',
  'whew',
  'whoa',
  'wow'
]);

/** Common STT hallucinations produced from pure ambient room noise or mic thumps. */
const HALLUCINATION_PHRASES = new Set([
  'amara org',
  'please subscribe',
  'subtitles by',
  'thank you for watching',
  'thanks for watching',
  'thanks for listening'
]);

/** Idle conversational backchannel / acknowledgment words that form non-commands in 1–3 word combos. */
const IDLE_BACKCHANNEL_WORDS = new Set([
  'all',
  'alright',
  'and',
  'bye',
  'cool',
  'fine',
  'good',
  'got',
  'great',
  'hey',
  'hi',
  'it',
  'just',
  'like',
  'me',
  'mind',
  'nah',
  'never',
  'nice',
  'no',
  'nope',
  'ok',
  'okay',
  'really',
  'right',
  'so',
  'sorry',
  'sounds',
  'sure',
  'thank',
  'thanks',
  'that',
  'well',
  'yeah',
  'yep',
  'yes',
  'you',
  'yup'
]);

/**
 * Brief conversational backchannels or cough-mishears that should not launch
 * a brand-new turn when the agent is idle and not waiting on a direct answer.
 */
const IDLE_NON_COMMAND_PHRASES = new Set([
  'a',
  'all good',
  'all right',
  'alright',
  'an',
  'and',
  'at',
  'bless you',
  'but',
  'bye',
  'cool',
  'excuse me',
  'fine',
  'for',
  'good',
  'goodbye',
  'got it',
  'great',
  'hey',
  'hi',
  'i',
  'in',
  'is',
  'it',
  'just',
  'like',
  'me',
  'never mind',
  'nevermind',
  'nice',
  'no',
  'nope',
  'nah',
  'nothing',
  'of',
  'ok',
  'okay',
  'on',
  'or',
  'pardon',
  'right',
  'so',
  'sorry',
  'sounds good',
  'sure',
  'thank you',
  'thanks',
  'that',
  'the',
  'there',
  'this',
  'to',
  'well',
  'what',
  'with',
  'yeah',
  'yep',
  'yes',
  'you',
  'yup'
]);

function normalizeWords(text: string): string {
  return text
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Strips `[cough]`, `(sighs)`, `*coughs*`, and musical-note markers from raw STT text. */
export function stripNonSpeechAnnotations(raw: string): string {
  return raw
    .replace(BRACKET_MARKER_RE, ' ')
    .replace(PAREN_NOISE_RE, ' ')
    .replace(ASTERISK_NOISE_RE, ' ')
    .replace(MUSIC_NOTES_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * True when a transcribed clip is ambient noise, a cough/filler sound, an STT
 * noise hallucination, or an idle non-command phrase with no actionable intent.
 *
 * When `awaitingDirectReply` is true (a permission or question prompt is open),
 * brief direct replies like `"yes"`, `"no"`, `"ok"`, or `"1"` stay valid.
 */
export function isNonCommandUtterance(
  rawTranscript: string,
  ctx: { awaitingDirectReply: boolean; isTargetRunning: boolean }
): boolean {
  const cleaned = stripNonSpeechAnnotations(rawTranscript);
  if (!cleaned || !/[A-Za-z0-9]/.test(cleaned)) return true;

  const norm = normalizeWords(cleaned);
  if (!norm) return true;
  if (HALLUCINATION_PHRASES.has(norm)) return true;

  const words = norm.split(' ').filter(Boolean);
  if (words.length === 0) return true;
  if (words.every((w) => PURE_FILLER_WORDS.has(w))) return true;

  if (!ctx.awaitingDirectReply) {
    if (words.length === 1) {
      const only = words[0]!;
      // Drop stray 1-letter fragments (`"k"`, `"s"`) and consonant-only grunts (`"khh"`, `"tst"`).
      if (only.length <= 1 || !/[aeiouy0-9]/.test(only)) return true;
    }
    if (IDLE_NON_COMMAND_PHRASES.has(norm)) return true;
    if (
      words.length <= 3 &&
      words.every((w) => PURE_FILLER_WORDS.has(w) || IDLE_BACKCHANNEL_WORDS.has(w))
    ) {
      return true;
    }
  }

  return false;
}
