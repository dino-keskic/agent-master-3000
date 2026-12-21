/**
 * Pure decisions for Mermaid diagrams embedded in Markdown transcripts.
 *
 * Keeps language detection, theme configuration, cache keys, and error
 * formatting testable without a DOM or loading the Mermaid bundle; the lazy
 * renderer itself is `src/components/stream/MermaidBlock.tsx`.
 */

export type MermaidColorScheme = 'dark' | 'light';

export interface MermaidConfigOptions {
  startOnLoad: false;
  securityLevel: 'strict';
  suppressErrorRendering: true;
  theme: 'dark' | 'default';
  fontFamily: string;
}

const MERMAID_LANGS = new Set(['mermaid', 'mmd']);

/** True when a fenced code block's info string requests Mermaid rendering. */
export function isMermaidLanguage(lang?: string): boolean {
  if (!lang) return false;
  return MERMAID_LANGS.has(lang.trim().toLowerCase());
}

/** Configuration passed to `mermaid.initialize` for the active UI scheme. */
export function mermaidThemeConfig(scheme: MermaidColorScheme): MermaidConfigOptions {
  return {
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
    theme: scheme === 'dark' ? 'dark' : 'default',
    fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', Inter, system-ui, sans-serif"
  };
}

/** Deterministic cache key so sibling transcript updates never re-layout unchanged diagrams. */
export function mermaidRenderKey(code: string, scheme: MermaidColorScheme): string {
  return `${scheme}:${code.trim()}`;
}

/** Turns a Mermaid syntax or render error into a concise single-line message. */
export function normalizeMermaidError(error: unknown): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const firstLine = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return 'Could not render Mermaid diagram.';
  return firstLine.length > 180 ? `${firstLine.slice(0, 179).trimEnd()}…` : firstLine;
}
