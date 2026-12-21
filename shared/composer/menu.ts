/**
 * What the composer's trigger menu offers, and what picking a row writes.
 *
 * The rows come from three places at once — the agent's commands, the repo's
 * files, and the tickets and PRs the user is on — so the ordering and the
 * insertion are worked out here, away from the box that renders them.
 */

import { FileItem, MentionItem, fileMention, mentionLink, mentionRef } from '../trackers/mentions.js';
import { SlashCommand, filterSlashCommands, insertSlashCommand } from './slashCommands.js';
import { Trigger, replaceTrigger } from './triggers.js';

/** One menu row: a command or skill from `/`, or a file, ticket or PR from `@`. */
export type ComposerMenuEntry =
  | { kind: 'command'; id: string; command: SlashCommand }
  | { kind: 'file'; id: string; file: FileItem }
  | { kind: 'mention'; id: string; mention: MentionItem };

/**
 * How many files a query may contribute. The repo has thousands and the
 * tickets have to stay reachable without scrolling past all of them.
 */
export const MENU_FILE_LIMIT = 10;

/** `@WEB-53` or `@web-app#94` is after a ticket, not a file. */
export function looksLikeTicket(query: string): boolean {
  return query.includes('#') || /^[A-Za-z][A-Za-z0-9]*-\d*$/.test(query);
}

export interface MenuSources {
  kind: 'slash' | 'at';
  query: string;
  commands: SlashCommand[];
  files: FileItem[];
  mentions: MentionItem[];
  fileLimit?: number;
}

/**
 * The rows for one open menu. `/` is commands alone; `@` mixes files with
 * tickets and PRs, and whichever the query reads like goes on top — a query
 * shaped like a ticket key is never a filename anyone is looking for.
 */
export function composerMenuEntries(sources: MenuSources): ComposerMenuEntry[] {
  if (sources.kind === 'slash') {
    return filterSlashCommands(sources.commands, sources.query).map((command) => ({
      kind: 'command' as const,
      id: `command:${command.id}`,
      command
    }));
  }

  const files = sources.files.slice(0, sources.fileLimit ?? MENU_FILE_LIMIT).map((file) => ({
    kind: 'file' as const,
    id: `file:${file.path}`,
    file
  }));
  const mentions = sources.mentions.map((mention) => ({
    kind: 'mention' as const,
    id: mentionRef(mention),
    mention
  }));
  return looksLikeTicket(sources.query) ? [...mentions, ...files] : [...files, ...mentions];
}

/** A disabled command is shown for discovery, not selection or execution. */
export function isMenuEntryDisabled(entry: ComposerMenuEntry): boolean {
  return entry.kind === 'command' && (Boolean(entry.command.disabled) || !entry.command.insert);
}

/**
 * The text that replaces the `/query` or `@query` token. Null when the row
 * inserts nothing — a disabled command is listed so it can be seen, not run.
 */
export function applyMenuEntry(
  entry: ComposerMenuEntry,
  text: string,
  trigger: Trigger,
  cursor: number
): { text: string; cursor: number } | null {
  if (entry.kind === 'command') {
    if (isMenuEntryDisabled(entry)) return null;
    return insertSlashCommand(text, trigger, cursor, entry.command);
  }
  const insertion = entry.kind === 'file' ? fileMention(entry.file) : mentionLink(entry.mention);
  return replaceTrigger(text, trigger, cursor, `${insertion} `);
}

/** What an empty menu says, which depends on what it was even able to search. */
export function composerMenuHint(kind: 'slash' | 'at', hasCwd: boolean): string {
  if (kind === 'slash') return 'No command or skill matches';
  return hasCwd
    ? 'No file, assigned ticket, or open PR matches'
    : 'No assigned ticket or open PR matches';
}

/** First selectable row index, or `-1` when every row is disabled or missing. */
export function firstEnabledMenuIndex(entries: readonly ComposerMenuEntry[]): number {
  return entries.findIndex((entry) => !isMenuEntryDisabled(entry));
}

/** Keep `candidate` when it names an enabled row; otherwise fall back to the first enabled row. */
export function resolveMenuActive(entries: readonly ComposerMenuEntry[], candidate: number): number {
  if (candidate >= 0 && candidate < entries.length) {
    const entry = entries[candidate];
    if (entry && !isMenuEntryDisabled(entry)) return candidate;
  }
  return firstEnabledMenuIndex(entries);
}

/** Arrow-key movement through selectable rows, skipping disabled ones and wrapping at both ends. */
export function moveMenuActive(
  entries: readonly ComposerMenuEntry[],
  active: number,
  delta: number
): number {
  const len = entries.length;
  if (len === 0) return -1;
  if (delta === 0) return resolveMenuActive(entries, active);

  const first = firstEnabledMenuIndex(entries);
  if (first < 0) return -1;

  const direction = delta > 0 ? 1 : -1;
  let remaining = Math.abs(delta);
  let current = active;

  if (current < 0 || current >= len) {
    if (direction > 0) {
      current = first;
    } else {
      for (let i = len - 1; i >= 0; i -= 1) {
        const candidate = entries[i];
        if (candidate && !isMenuEntryDisabled(candidate)) {
          current = i;
          break;
        }
      }
    }
    remaining -= 1;
  }

  while (remaining > 0) {
    let next = current;
    for (let step = 0; step < len; step += 1) {
      next = (next + direction + len) % len;
      const candidate = entries[next];
      if (candidate && !isMenuEntryDisabled(candidate)) {
        current = next;
        break;
      }
    }
    remaining -= 1;
  }

  return current;
}

export interface ComposerMenuKeyEvent {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  isComposing?: boolean;
}

export interface ComposerMenuKeyState {
  open: boolean;
  hasEntries: boolean;
  hasActive: boolean;
}

export type ComposerMenuKeyAction = 'dismiss' | 'next' | 'prev' | 'pick' | 'noop';

/**
 * Decide what a keydown does while the composer trigger menu is open.
 * Leaves IME composition, `⌘Enter` (send), `Shift+Enter` (newline), and
 * modified arrow selections untouched.
 */
export function composerMenuKeyAction(
  event: ComposerMenuKeyEvent,
  state: ComposerMenuKeyState
): ComposerMenuKeyAction | null {
  if (!state.open || event.isComposing) return null;
  if (event.key === 'Escape') return 'dismiss';
  if (!state.hasEntries) return null;

  const hasModifier = Boolean(event.ctrlKey || event.metaKey || event.altKey || event.shiftKey);
  if (!hasModifier) {
    if (event.key === 'ArrowDown') return 'next';
    if (event.key === 'ArrowUp') return 'prev';
    if (event.key === 'Enter' || event.key === 'Tab') return state.hasActive ? 'pick' : 'noop';
    return null;
  }

  if (event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
    const lower = event.key.toLowerCase();
    if (lower === 'n') return 'next';
    if (lower === 'p') return 'prev';
  }

  return null;
}
