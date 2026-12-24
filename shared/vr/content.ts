/**
 * Turning what an agent wrote into blocks a VR sheet can draw.
 *
 * A voice reply puts the part meant for the eyes under a standalone `---`
 * (see `shared/voice/voicePrompt.ts`). That part — or, when an agent skipped the
 * rule, any code or table in its reply — is what gets put in front of the user.
 * This is a small subset of markdown on purpose: a canvas is not a browser.
 */
import { DiffFile } from '../git/diff';

export type Tone = 'plain' | 'soft' | 'waiting' | 'running' | 'good' | 'bad';
export type CodeLineKind = 'add' | 'del' | 'ctx' | 'meta';

export interface CodeLine {
  text: string;
  kind: CodeLineKind;
}

export interface StepBeads {
  done: number;
  total: number;
}

export type Block =
  | { type: 'heading'; text: string }
  | { type: 'text'; text: string; tone?: Tone }
  | { type: 'bullet'; text: string; tone?: Tone }
  | { type: 'code'; lines: CodeLine[] }
  | { type: 'table'; rows: string[][] }
  | { type: 'task'; taskId: string; title: string; detail: string; tone: Tone; beads?: StepBeads };

const FENCE = /^\s*(```|~~~)/;
const RULE = /^\s*(-{3,}|\*{3,}|_{3,})\s*$/;
const TABLE_DIVIDER = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

/** Inline markup removed; the words are kept. */
export function plainInline(text: string): string {
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(^|\s)[*_]([^*_\s][^*_]*)[*_](?=\s|[.,;:!?)]|$)/g, '$1$2')
    .trim();
}

/** Splits a reply at its first `---` outside a code fence. */
export function splitReply(markdown: string): { spoken: string; visual: string } {
  const lines = markdown.split('\n');
  let fenced = false;
  for (const [i, line] of lines.entries()) {
    if (FENCE.test(line)) fenced = !fenced;
    // A rule on the very first line opens the message; it separates nothing.
    if (!fenced && RULE.test(line) && lines.slice(0, i).some((line) => line.trim())) {
      return { spoken: lines.slice(0, i).join('\n').trim(), visual: lines.slice(i + 1).join('\n').trim() };
    }
  }
  return { spoken: markdown.trim(), visual: '' };
}

function tableCells(line: string): string[] {
  return line.trim().replace(/^\||\|$/g, '').split('|').map(plainInline);
}

function codeLine(text: string, isDiff: boolean): CodeLine {
  if (!isDiff) return { text, kind: 'ctx' };
  if (/^(\+\+\+|---|@@|diff |index )/.test(text)) return { text, kind: 'meta' };
  if (text.startsWith('+')) return { text, kind: 'add' };
  if (text.startsWith('-')) return { text, kind: 'del' };
  return { text, kind: 'ctx' };
}

export function markdownBlocks(markdown: string): Block[] {
  const lines = markdown.split('\n');
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    const text = plainInline(paragraph.join(' '));
    if (text) blocks.push({ type: 'text', text });
    paragraph = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const below = lines[i + 1] ?? '';
    const fence = line.match(/^\s*(```|~~~)\s*(\w*)/);
    if (fence) {
      flush();
      const body: string[] = [];
      while (++i < lines.length && !lines[i]!.trim().startsWith(fence[1]!)) body.push(lines[i]!);
      const isDiff = fence[2] === 'diff' || fence[2] === 'patch';
      if (body.length) blocks.push({ type: 'code', lines: body.map((text) => codeLine(text, isDiff)) });
      continue;
    }
    if (line.includes('|') && TABLE_DIVIDER.test(below)) {
      flush();
      const rows = [tableCells(line)];
      i++;
      while (i + 1 < lines.length && lines[i + 1]!.includes('|')) rows.push(tableCells(lines[++i]!));
      blocks.push({ type: 'table', rows });
      continue;
    }
    if (!line.trim() || RULE.test(line)) {
      flush();
      continue;
    }
    const heading = line.match(/^\s*#{1,6}\s+(.*)$/);
    const bullet = line.match(/^\s*(?:[-*+]|(\d+)[.)])\s+(.*)$/);
    if (heading) {
      flush();
      blocks.push({ type: 'heading', text: plainInline(heading[1]!) });
    } else if (bullet) {
      flush();
      const text = plainInline(bullet[2]!);
      blocks.push({ type: 'bullet', text: bullet[1] ? `${bullet[1]}. ${text}` : text });
    } else {
      paragraph.push(line.trim());
    }
  }
  flush();
  return blocks;
}

/** What of a reply is worth showing, or nothing when hearing it was enough. */
export function visualBlocks(reply: string | undefined): Block[] {
  if (!reply) return [];
  const { visual } = splitReply(reply);
  if (visual) return markdownBlocks(visual);
  return markdownBlocks(reply).filter((block) => block.type === 'code' || block.type === 'table');
}

/** A diff long enough to be scrolled for minutes is not something to stand in front of. */
const DIFF_LINES_PER_FILE = 60;

/** The parts of a folder's diff this needs; the API's `WorkspaceDiff` has them. */
export interface FolderChanges {
  files: readonly DiffFile[];
  error?: string;
}

/**
 * What a task changed: the uncommitted work, or once that is all committed,
 * what its branch adds. Says which, since the two answer different questions.
 */
export function changeBlocks(uncommitted: readonly FolderChanges[], branch: readonly FolderChanges[] = []): Block[] {
  const fresh = uncommitted.some((folder) => folder.files.length > 0);
  const folders = fresh ? uncommitted : branch;
  const files = folders.flatMap((folder) => folder.files);
  const errorsOf = (list: readonly FolderChanges[]) => [...new Set(list.flatMap((folder) => (folder.error ? [folder.error] : [])))];
  const errors = errorsOf(uncommitted);
  // The folder itself was read and is clean; only the comparison was not possible.
  const unread = errorsOf(branch).filter((text) => !errors.includes(text));
  return [
    ...errors.map<Block>((text) => ({ type: 'text', text, tone: 'bad' })),
    ...unread.map<Block>((text) => ({ type: 'text', text: `Nothing uncommitted. Its branch could not be compared: ${text}.`, tone: 'soft' })),
    ...(files.length ? [{ type: 'text', text: fresh ? 'Not committed yet' : 'Committed on its branch', tone: 'soft' } satisfies Block] : []),
    ...diffBlocks(files)
  ];
}

export function diffBlocks(files: readonly DiffFile[]): Block[] {
  return files.flatMap<Block>((file) => {
    const heading: Block = { type: 'heading', text: `${file.path}  +${file.additions} −${file.deletions}` };
    if (file.binary) return [heading, { type: 'text', text: 'Binary file', tone: 'soft' }];
    const all = file.hunks.flatMap<CodeLine>((hunk) => [
      // A new file has one hunk and nothing to say about where it starts.
      ...(hunk.header ? [{ text: hunk.header, kind: 'meta' } satisfies CodeLine] : []),
      ...hunk.lines.map((line) => ({
        kind: line.kind,
        text: `${line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '}${line.text}`
      }))
    ]);
    const shown = all.slice(0, DIFF_LINES_PER_FILE);
    const hidden = all.length - shown.length;
    const blocks: Block[] = [heading];
    if (shown.length) blocks.push({ type: 'code', lines: shown });
    if (hidden > 0) blocks.push({ type: 'text', text: `${hidden} more lines on the board`, tone: 'soft' });
    else if (file.truncated) blocks.push({ type: 'text', text: 'Too large to show here', tone: 'soft' });
    return blocks;
  });
}
