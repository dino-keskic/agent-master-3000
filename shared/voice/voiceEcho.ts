/**
 * Pure TTS self-echo detection for full-duplex Voice Mode.
 *
 * When speaker audio bleeds into the microphone during or immediately after
 * playback, STT produces a snippet of what the agent just spoke. Matching
 * against recent spoken sentences (only when `bargedIn` or `nearTts` is true)
 * drops self-echo without ever blocking genuine single-word commands or answers.
 */

export interface SpokenUtterance {
  text: string;
  at: number;
}

export const ECHO_WINDOW_MS = 18_000;

function normalizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function wordsMatch(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 4 || b.length < 4) return false;
  if (a.startsWith(b) || b.startsWith(a)) return true;
  const prefixLen = Math.min(a.length, b.length, 5);
  return Math.abs(a.length - b.length) <= 2 && a.slice(0, prefixLen) === b.slice(0, prefixLen);
}

/** Appends a spoken line and prunes entries older than `ECHO_WINDOW_MS` or past `maxItems`. */
export function recordSpokenText(
  history: readonly SpokenUtterance[],
  text: string,
  now: number,
  maxItems = 12
): SpokenUtterance[] {
  const trimmed = text.trim();
  const cutoff = now - ECHO_WINDOW_MS;
  const fresh = history.filter((item) => item.text.trim() !== '' && item.at >= cutoff && item.at <= now + 1_000);
  if (!trimmed) return fresh.slice(-maxItems);
  const next = [...fresh, { text: trimmed, at: now }];
  return next.length > maxItems ? next.slice(next.length - maxItems) : next;
}

/**
 * Returns true when a transcribed utterance heard during or right after TTS
 * playback is a compact in-order fragment of what the board just spoke.
 */
export function isLikelyTtsEcho(
  transcript: string,
  recentSpoken: readonly SpokenUtterance[],
  now: number,
  opts?: { bargedIn?: boolean; nearTts?: boolean }
): boolean {
  if (!opts?.bargedIn && !opts?.nearTts) return false;

  const cutoff = now - ECHO_WINDOW_MS;
  const recent = recentSpoken.filter((item) => item.at >= cutoff && item.at <= now + 1_000);
  if (recent.length === 0) return false;

  const tWords = normalizeWords(transcript);
  if (tWords.length < 2) return false;

  const sWords = recent.flatMap((item) => normalizeWords(item.text));
  if (sWords.length < 2) return false;

  const maxSpan = Math.max(tWords.length + 2, Math.ceil(tWords.length * 1.4));
  let bestMatched = 0;

  for (let start = 0; start < sWords.length; start++) {
    const firstMatch = wordsMatch(sWords[start]!, tWords[0]!);
    const secondMatch = tWords.length >= 4 && wordsMatch(sWords[start]!, tWords[1]!);
    if (!firstMatch && !secondMatch) continue;

    let tIdx = firstMatch ? 0 : 1;
    let matched = 0;
    let skippedTranscriptWords = firstMatch ? 0 : 1;

    for (let j = start; j < sWords.length && j - start < maxSpan && tIdx < tWords.length; j++) {
      if (wordsMatch(sWords[j]!, tWords[tIdx]!)) {
        matched += 1;
        tIdx += 1;
      } else if (
        tWords.length >= 4 &&
        skippedTranscriptWords < 1 &&
        tIdx + 1 < tWords.length &&
        wordsMatch(sWords[j]!, tWords[tIdx + 1]!)
      ) {
        skippedTranscriptWords += 1;
        matched += 1;
        tIdx += 2;
      }
    }

    if (matched > bestMatched) bestMatched = matched;
  }

  return tWords.length <= 3 ? bestMatched === tWords.length : bestMatched / tWords.length >= 0.78;
}
