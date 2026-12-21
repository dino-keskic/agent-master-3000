/**
 * Pure markdown-to-speech sanitization and incremental sentence chunking so
 * streaming OpenCode responses speak cleanly as natural prose without reading
 * code blocks, tables, PR numbers, ticket keys, SHAs, URLs, or visual footers.
 */

import { stripDcpArtifacts } from '../transcript/dcp.js';
import { isVoiceIgnorePrefix, isVoiceIgnoreReply } from './voicePrompt.js';

const FENCED_BLOCK_RE = /```[\s\S]*?```/g;
const MARKDOWN_LINK_RE = /\[([^\]]+)\]\(([^)]+)\)/g;
const IMAGE_LINK_RE = /!\[([^\]]*)\]\(([^)]+)\)/g;
const URL_RE = /\b(?:https?|file|wss?|ftp):\/\/[^\s<>)\]]+/gi;
const BARE_DOMAIN_RE =
  /(^|[\s(])((?:www\.[a-z0-9-]+(?:\.[a-z0-9-]+)+|localhost:\d{2,5}|[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:com|org|net|io|dev|co|gov|edu|ai|uk|eu)(?=$|[/\s).,!?;:\]])|[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)*\.app\/)(?:\/[^\s<>)\],;!?.]*)?(?:[?#][^\s<>)\]]*)?)/gi;
const ABS_PATH_RE = /(?:^|[\s(])((?:\/[\w.@-]+){2,}(?:\/[\w.@-]+)?)/g;
const REL_FILE_PATH_RE = /(^|[\s(])(?:\.\.?\/)?(?:[\w.@-]+\/)+([\w.@-]+\.[A-Za-z][A-Za-z0-9]{0,7})(?=[\s).,;!?:\]]|$)/g;
const LINE_SUFFIX_RE = /\b([\w.-]+\.[A-Za-z][A-Za-z0-9]{0,7})(?::\d+(?:[-–]\d+)?|#L\d+(?:[-–]L?\d+)?)(?=[\s).,;!?:\]]|$)/g;
const TABLE_SEP_RE = /^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/gm;
const TABLE_ROW_RE = /^\s*\|[^\n]*\|\s*$/gm;
const VISUAL_FOOTER_RE = /\r?\n[ \t]*\r?\n[ \t]*(?:---+|\*\*\*+|___+)[ \t]*(?:\r?\n|$)/;
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const HEX_SHA_RE = /(^|[^-_./A-Za-z0-9#])([0-9a-f]{7,40})(?=$|[^-_./A-Za-z0-9])/g;

const URL_SENTINEL = '\u0000URL\u0000';
const GENERIC_LINK_LABELS = new Set(['link', 'this link', 'here', 'click here', 'url', 'source', 'details']);
const DETERMINER_WORD_RE =
  /\b(?:the|this|that|these|those|a|an|your|my|our|their|each|every|another)\s+(?:(?:open|new|merged|draft|latest|last|same)\s+)?$/i;

/** Well-known uppercase technical tokens (`UTF-8`, `SHA-256`) that are not ticket keys. */
const TECH_KEY_PREFIXES = new Set([
  'AES',
  'AMD',
  'ANSI',
  'ARM',
  'ASCII',
  'BASE',
  'COVID',
  'CRC',
  'ECMA',
  'ES',
  'GPT',
  'HDMI',
  'HMAC',
  'HTTP',
  'IEEE',
  'ISO',
  'MD',
  'MP',
  'PBKDF',
  'PCM',
  'RFC',
  'RSA',
  'SHA',
  'SSL',
  'TLS',
  'USB',
  'UTF',
  'WAV'
]);

function isAtSentenceStart(source: string, index: number): boolean {
  const before = source.slice(0, index);
  return before.trim() === '' || /(?:^|[.!?]|^\s*[-*+])\s*$/.test(before);
}

function isUrlOrDomainText(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (/^(?:https?|file|wss?|ftp):\/\//i.test(trimmed)) return true;
  if (GENERIC_LINK_LABELS.has(trimmed.toLowerCase())) return true;
  BARE_DOMAIN_RE.lastIndex = 0;
  const domainMatch = BARE_DOMAIN_RE.exec(trimmed);
  return !!domainMatch && domainMatch[0].trim() === trimmed;
}

function splitBeforeVisualFooter(text: string): { text: string; cut: boolean } {
  const match = VISUAL_FOOTER_RE.exec(text);
  if (!match) return { text, cut: false };
  const head = text.slice(0, match.index);
  const proseChars = head.replace(/[^A-Za-z0-9]+/g, '').length;
  if (proseChars < 6) return { text, cut: false };
  return { text: head, cut: true };
}

function stripUrlsAndDomains(text: string): string {
  let out = text.replace(URL_RE, (raw) => {
    const punct = /[.,!?;:]+$/.exec(raw)?.[0] || '';
    return `${URL_SENTINEL}${punct}`;
  });

  out = out.replace(BARE_DOMAIN_RE, (_m, prefix: string, domain: string) => {
    const punct = /[.,!?;:]+$/.exec(domain)?.[0] || '';
    return `${prefix}${URL_SENTINEL}${punct}`;
  });

  // Drop standalone link-only clauses along with their own trailing sentence punctuation,
  // while leaving surrounding prose punctuation intact.
  out = out
    .replace(new RegExp(`\\(\\s*(?:see|at|in|link:?)?\\s*${URL_SENTINEL}\\s*\\)`, 'gi'), ' ')
    .replace(new RegExp(`\\[\\s*${URL_SENTINEL}\\s*\\]`, 'g'), ' ')
    .replace(
      new RegExp(
        `(^|\\r?\\n|[.!?]\\s+)(?:see|visit|view|open|check\\s+out|check|read\\s+more\\s+at|available\\s+at|hosted\\s+at|link:?)\\s+${URL_SENTINEL}(?:\\s+for\\s+(?:more\\s+)?(?:details|info(?:rmation)?))?\\s*[.!?]?`,
        'gi'
      ),
      '$1'
    )
    .replace(
      new RegExp(
        `\\b(?:see|visit|view|open|check\\s+out|check|read\\s+more\\s+at|available\\s+at|hosted\\s+at|link:?)\\s+${URL_SENTINEL}(?:\\s+for\\s+(?:more\\s+)?(?:details|info(?:rmation)?))?`,
        'gi'
      ),
      ' '
    )
    .replace(
      new RegExp(`\\b(?:at|in|on|from|via|to)\\s+${URL_SENTINEL}(?:\\s*([.!?]))?`, 'gi'),
      (_m, punct: string | undefined) => (punct || ' ')
    )
    .replace(new RegExp(URL_SENTINEL, 'g'), ' ');

  return out;
}

function stripPullRequestAndIssueNumbers(text: string): string {
  let out = text
    // Parenthetical/bracketed numeric PR or issue tags: `(#9605)`, `(PR #9605)`, `[PR #42]`, `(fixes #12, #13)`
    .replace(
      /\(\s*(?:(?:PRs?|MRs?|pull requests?|merge requests?|issues?|fixes|fixed|closes|closed|resolves|resolved|see)\s*)?#\d+(?:[\s,;&]+(?:and\s+)?#\d+)*\s*\)/gi,
      ' '
    )
    .replace(/\[\s*(?:(?:PRs?|MRs?|pull requests?|merge requests?|issues?)\s*)?#\d+(?:[\s,;&]+#\d+)*\s*\]/gi, ' ')
    .replace(/\(\s*(?:PR|MR)\s+\d{2,}\s*\)/gi, ' ');

  // Plural lists: `PRs #12 and #13`, `issues #4, #5`
  out = out.replace(
    /\b(PRs|MRs|pull requests|merge requests|issues)\s+#?\d+(?:(?:\s*,\s*|\s+(?:and|or)\s+)#?\d+)*/gi,
    (_m, noun: string) => noun
  );

  // Singular noun + number: `PR #9605` -> `the PR` (or keep existing determiner)
  out = out.replace(
    /\b(PR|MR|pull request|merge request|issue)\s*(?:#\d+|\d{2,})\b/gi,
    (match, noun: string, offset: number, full: string) => {
      const before = full.slice(0, offset);
      if (DETERMINER_WORD_RE.test(before)) return noun;
      const article = isAtSentenceStart(full, offset) ? 'The' : 'the';
      return match.length > 0 ? `${article} ${noun}` : noun;
    }
  );

  // Remaining verb + bare `#123` (`fixes #42` -> `fixes the issue`) and bare `#9605` (2+ digits, keep `#1`)
  out = out
    .replace(/\b(fixes|fixed|closes|closed|resolves|resolved)\s+#\d+\b/gi, '$1 the issue')
    .replace(/(^|\s)#\d{2,}\b/g, '$1');

  return out;
}

function stripTicketKeysAndTaskIds(text: string): string {
  // UUIDs and internal AM3000 task slugs (`task-abc123...`).
  let out = text
    .replace(UUID_RE, ' ')
    .replace(/\(\s*task-[a-z0-9]{4,}\s*\)/gi, ' ')
    .replace(/\[\s*task-[a-z0-9]{4,}\s*\]/gi, ' ')
    .replace(/\b(?:task|card)\s+task-[a-z0-9]{4,}\b/gi, (m, offset: number, full: string) => {
      const noun = /^card\b/i.test(m) ? 'card' : 'task';
      if (DETERMINER_WORD_RE.test(full.slice(0, offset))) return noun;
      return `${isAtSentenceStart(full, offset) ? 'The' : 'the'} ${noun}`;
    })
    .replace(/\btask-[a-z0-9]{4,}\b/gi, ' ');

  const isTrackerPrefix = (prefix: string) => !TECH_KEY_PREFIXES.has(prefix);

  // Bracketed or parenthetical Jira/Linear keys (`[PROJ-4821]`, `(ENG-42)`)
  out = out
    .replace(/\(\s*([A-Z]{2,10}-\d{1,6})\s*\)/g, (full, key: string) => {
      const prefix = key.slice(0, key.indexOf('-'));
      return isTrackerPrefix(prefix) ? ' ' : full;
    })
    .replace(/\[\s*([A-Z]{2,10}-\d{1,6})\s*\]/g, (full, key: string) => {
      const prefix = key.slice(0, key.indexOf('-'));
      return isTrackerPrefix(prefix) ? ' ' : full;
    });

  // `task TASK-104` / `ticket PROJ-4821`
  out = out.replace(
    /\b(task|ticket|card|issue)\s+([A-Z]{2,10})-\d{1,6}(?![A-Za-z0-9])/gi,
    (full, noun: string, prefix: string, offset: number, source: string) => {
      if (!isTrackerPrefix(prefix.toUpperCase())) return full;
      if (DETERMINER_WORD_RE.test(source.slice(0, offset))) return noun;
      return `${isAtSentenceStart(source, offset) ? 'The' : 'the'} ${noun}`;
    }
  );

  // Leading `TASK-104: Fix login` or bare `PROJ-4821`
  out = out.replace(
    /\b([A-Z]{2,10})-\d{1,6}(?![A-Za-z0-9])(\s*[:—-]\s*)?/g,
    (full, prefix: string) => (isTrackerPrefix(prefix) ? ' ' : full)
  );

  return out;
}

function stripCommitShasAndDiffStats(text: string): string {
  // Diff counters like `(+142/-38)`, `(+142, -38)`, `+142/-38`.
  let out = text
    .replace(/\(\s*\+\d[\d,]*\s*(?:\/|,)\s*-\d[\d,]*\s*\)/g, ' ')
    .replace(/(^|[\s(])\+\d[\d,]*\s*(?:\/|,)\s*-\d[\d,]*(?=[\s).,;!?]|$)/g, '$1');

  // Strip 7-40 hex commit SHAs that contain both digits and a-f letters.
  const isSha = (token: string) => /[0-9]/.test(token) && /[a-f]/.test(token);

  out = out
    .replace(/\(\s*(?:commit\s+)?([0-9a-f]{7,40})\s*\)/g, (full, hex: string) => (isSha(hex) ? ' ' : full))
    .replace(/\[\s*([0-9a-f]{7,40})\s*\]/g, (full, hex: string) => (isSha(hex) ? ' ' : full))
    .replace(/\bcommit\s+([0-9a-f]{7,40})\b/gi, (full, hex: string, offset: number, source: string) => {
      if (!isSha(hex.toLowerCase())) return full;
      if (DETERMINER_WORD_RE.test(source.slice(0, offset))) return 'commit';
      return `${isAtSentenceStart(source, offset) ? 'The' : 'the'} commit`;
    })
    .replace(/(?:^|\s)(?:at|in|on|from|since)\s+([0-9a-f]{7,40})(?=$|[\s).,;!?])/g, (full, hex: string) =>
      isSha(hex) ? ' ' : full
    )
    .replace(HEX_SHA_RE, (full, lead: string, hex: string) => (isSha(hex) ? lead : full));

  return out;
}

function stripFilePathsAndLineSuffixes(text: string): string {
  return text
    .replace(LINE_SUFFIX_RE, '$1')
    .replace(ABS_PATH_RE, (full, filePath: string) => {
      const prefix = full.startsWith('(') || /\s/.test(full.charAt(0)) ? full.charAt(0) : '';
      const trimmed = filePath.replace(/\/+$/, '');
      const slash = trimmed.lastIndexOf('/');
      const base = slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
      return `${prefix}${base || filePath}`;
    })
    .replace(REL_FILE_PATH_RE, (_full, prefix: string, base: string) => `${prefix}${base}`);
}

/** Strips markdown formatting, technical IDs, links, tables, and visual footers for TTS. */
export function stripMarkdownForSpeech(markdown: string): string {
  const source = stripDcpArtifacts(markdown);
  if (!source || isVoiceIgnoreReply(source)) return '';

  const hadCodeBlock = /```[\s\S]*?```/.test(source);
  const hadVisualExtras =
    hadCodeBlock || /\[[^\]]+\]\([^)]+\)|(?:https?|file):\/\/|^\s*\|/m.test(source);

  // Drop fenced code blocks and tables first so rules inside them don't leak or split footer cuts.
  let text = source.replace(FENCED_BLOCK_RE, ' ');
  text = text.replace(TABLE_SEP_RE, ' ').replace(TABLE_ROW_RE, ' ');

  const splitFooter = splitBeforeVisualFooter(text);
  text = splitFooter.text;

  // Keep readable non-URL labels from images and links, turning URL-like or filler links into sentinels.
  text = text.replace(IMAGE_LINK_RE, (_m, alt: string) => {
    const trimmed = alt.trim();
    return trimmed && !isUrlOrDomainText(trimmed) ? trimmed : ' ';
  });
  text = text.replace(MARKDOWN_LINK_RE, (_m, label: string) => {
    const trimmed = label.trim();
    if (!trimmed || isUrlOrDomainText(trimmed)) return URL_SENTINEL;
    return trimmed;
  });

  // Unwrap inline code ticks and drop ignore-sentinel tags if mixed into prose.
  text = text.replace(/`([^`]*)`/g, '$1').replace(/\[\[AM3000_NO_REPLY\]\]/gi, ' ');

  // Strip headings, blockquotes, and list bullets before URL cleanup so standalone
  // list items like "- See https://... for details." lose their dangling period cleanly.
  text = text
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, '');

  text = stripUrlsAndDomains(text);
  text = stripPullRequestAndIssueNumbers(text);
  text = stripTicketKeysAndTaskIds(text);
  text = stripCommitShasAndDiffStats(text);
  text = stripFilePathsAndLineSuffixes(text);

  // Replace arrows, strip emojis/bullets, and emphasis.
  text = text
    .replace(/\s*[→⇒➜]\s*/g, ' to ')
    .replace(/(?:[\u2022\u25AA\u25B8\u2605\u2606\u26A0]|\p{Extended_Pictographic})\uFE0F?/gu, '')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/(^|\s)_([^_\n]+)_(\s|[.,!?;:]|$)/g, '$1$2$3')
    .replace(/\(\s*\)|\[\s*\]/g, ' ')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/([.!?])(?:\s*[.!?])+/g, '$1')
    .replace(/\s+[—–-]\s+([.!?])/g, '$1')
    .replace(/^[\s.,;:—–-]+/, '')
    .trim();

  if (!text) {
    if (hadCodeBlock) return "I've put the code on screen.";
    if (hadVisualExtras || splitFooter.cut) return "I've put the details on screen.";
  }
  return text;
}

const ABBREVIATIONS = new Set(['e.g.', 'i.e.', 'mr.', 'mrs.', 'ms.', 'dr.', 'vs.', 'etc.', 'no.']);

function isDecimalOrIdentifierBoundary(text: string, dotIndex: number): boolean {
  const prev = dotIndex > 0 ? text[dotIndex - 1]! : '';
  const next = dotIndex + 1 < text.length ? text[dotIndex + 1]! : '';
  // e.g. `2.10.0`, `App.tsx`, `src/voice/tts.ts`
  if (/[A-Za-z0-9_]/.test(prev) && /[A-Za-z0-9_]/.test(next)) return true;

  // Check abbreviations like `e.g.` or `Mr.`
  const windowStart = Math.max(0, dotIndex - 6);
  const before = text.slice(windowStart, dotIndex + 1).toLowerCase();
  const tokenMatch = /(?:^|\s)([a-z.]+)$/.exec(before);
  if (tokenMatch?.[1] && ABBREVIATIONS.has(tokenMatch[1])) return true;

  return false;
}

function splitLongSentence(sentence: string, maxChunkChars: number): string[] {
  if (sentence.length <= maxChunkChars) return [sentence];
  const parts: string[] = [];
  let rest = sentence.trim();
  while (rest.length > maxChunkChars) {
    const window = rest.slice(0, maxChunkChars);
    let cut = Math.max(window.lastIndexOf('; '), window.lastIndexOf(': '), window.lastIndexOf(', '));
    if (cut < Math.floor(maxChunkChars * 0.4)) {
      cut = window.lastIndexOf(' ');
    }
    if (cut <= 0) cut = maxChunkChars;
    const head = rest.slice(0, cut + 1).trim();
    if (head) parts.push(head);
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

/**
 * Splits normalized plain prose into natural TTS sentence chunks without
 * breaking version numbers (`2.10.0`), filenames (`tts.ts`), or abbreviations.
 */
export function splitSpokenChunks(cleanText: string, maxChunkChars = 220): string[] {
  const text = cleanText.replace(/\s+/g, ' ').trim();
  if (!text) return [];

  const rawSentences: string[] = [];
  let start = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch !== '.' && ch !== '!' && ch !== '?') continue;
    if (ch === '.' && isDecimalOrIdentifierBoundary(text, i)) continue;

    // Consume consecutive terminal punctuation (`...`, `?!`)
    let end = i + 1;
    while (end < text.length && (text[end] === '.' || text[end] === '!' || text[end] === '?')) {
      end += 1;
    }

    const nextChar = text[end];
    if (nextChar !== undefined && !/\s/.test(nextChar)) {
      i = end - 1;
      continue;
    }

    const piece = text.slice(start, end).trim();
    if (piece) rawSentences.push(piece);
    start = end;
    while (start < text.length && /\s/.test(text[start]!)) start += 1;
    i = Math.max(end - 1, start - 1);
  }

  const tail = text.slice(start).trim();
  if (tail) rawSentences.push(tail);

  return rawSentences.flatMap((sentence) => splitLongSentence(sentence, maxChunkChars));
}

function stablePrefixBeforeUnclosedFence(markdown: string): string {
  const fenceMatches = [...markdown.matchAll(/(?:^|\n)```/g)];
  if (fenceMatches.length % 2 === 1) {
    const lastFence = fenceMatches[fenceMatches.length - 1]!;
    return markdown.slice(0, lastFence.index);
  }
  return markdown;
}

const COMPLETE_SENTENCE_END_RE = /[.!?]["')\]]*\s+$/;

/**
 * Incrementally extracts newly completed spoken sentences from a streaming
 * markdown message, emitting immediately once a sentence finishes with trailing
 * whitespace or reaches a visual `---` divider.
 */
export function extractSpokenSentences(
  fullMarkdown: string,
  emittedCount: number,
  isFinal: boolean
): { sentences: string[]; nextEmittedCount: number } {
  if (isVoiceIgnoreReply(fullMarkdown) || (!isFinal && isVoiceIgnorePrefix(fullMarkdown))) {
    return { sentences: [], nextEmittedCount: emittedCount };
  }
  const cleaned = stripDcpArtifacts(fullMarkdown, { trim: false });
  if (!cleaned.trim()) {
    return { sentences: [], nextEmittedCount: emittedCount };
  }
  const prefix = isFinal ? cleaned : stablePrefixBeforeUnclosedFence(cleaned);
  const { cut: hasFooterCut } = splitBeforeVisualFooter(prefix.replace(FENCED_BLOCK_RE, ' '));
  const clean = stripMarkdownForSpeech(prefix);
  const chunks = splitSpokenChunks(clean);

  const readyCount =
    isFinal || hasFooterCut || COMPLETE_SENTENCE_END_RE.test(prefix)
      ? chunks.length
      : Math.max(0, chunks.length - 1);
  if (readyCount <= emittedCount) {
    return { sentences: [], nextEmittedCount: emittedCount };
  }

  return {
    sentences: chunks.slice(emittedCount, readyCount),
    nextEmittedCount: readyCount
  };
}
