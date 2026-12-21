/**
 * Pure stripping for OpenCode DCP (`opencode-dynamic-context-pruning`) plugin
 * metadata that leaks into model replies or ignored notifications:
 * `<dcp-system-reminder>...</dcp-system-reminder>`, `<dcp-message-id>...</dcp-message-id>`,
 * unclosed streaming `<dcp...>` tags, compact boundary markers (`@113@`, `@b1@`,
 * `@blocked@`), hallucinated `m12</parameter>` suffixes, and `▣ DCP | ...` banners.
 *
 * Used by Voice Mode ignore detection, TTS speech sanitization, notification
 * summaries, card previews, and transcript noise filtering.
 */

const DCP_BANNER_RE = /^\s*▣\s*DCP\s*\|[\s\S]*$/;
const DCP_PAIRED_TAG_RE = /<dcp\b[^>]*>[\s\S]*?<\/dcp\b[^>]*>/gi;
const DCP_UNCLOSED_TAG_RE = /<dcp\b[^>]*>[\s\S]*$/i;
const DCP_TRAILING_PARTIAL_TAG_RE = /<\/?dcp\b[^>]*$/i;
const DCP_STRAY_TAG_RE = /<\/?dcp\b[^>]*>/gi;
const DCP_COMPACT_MARKER_RE =
  /(?<![A-Za-z0-9._-])@(?:[1-9]\d*|b[1-9]\d*|blocked)@(?:[ \t]+\[(?:low|medium|high)\])?(?![A-Za-z0-9_])/gi;
const DCP_PARAMETER_SUFFIX_RE = /(?:^|\r?\n)m\d+<\/parameter>\s*$/gi;

/** Removes OpenCode DCP plugin tags, reminders, compact markers, and banners from `text`. */
export function stripDcpArtifacts(text: string, options?: { trim?: boolean }): string {
  if (!text) return '';
  if (DCP_BANNER_RE.test(text)) return '';

  const stripped = text
    .replace(DCP_PAIRED_TAG_RE, '\n')
    .replace(DCP_UNCLOSED_TAG_RE, '')
    .replace(DCP_TRAILING_PARTIAL_TAG_RE, '')
    .replace(DCP_STRAY_TAG_RE, '')
    .replace(DCP_COMPACT_MARKER_RE, '')
    .replace(DCP_PARAMETER_SUFFIX_RE, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n');

  return options?.trim === false ? stripped : stripped.trim();
}

/** True when `text` contains OpenCode DCP plugin artifacts that stripping removes. */
export function hasDcpArtifacts(text: string): boolean {
  return stripDcpArtifacts(text) !== text.trim();
}
