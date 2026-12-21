/**
 * Pure classification, sorting, filtering and selection rules for cleaning up
 * unused git worktrees across the board's projects.
 *
 * Lives in `shared/` with zero Node/DOM dependencies so the server's inventory
 * builder, the cleanup drawer UI, and the test suite share one source of truth.
 */

import { normalizeFolder } from '../board/projectPaths.js';
import { isArchived } from '../task/archive.js';
import { taskTicket } from '../task/links.js';
import { listTaskSessions, sessionCwd } from '../task/sessions.js';
import { linkSettlement, settlementLabel } from '../trackers/linkStatus.js';
import { BoardColumn, BoardTask, TaskRunState } from '../types.js';
import { isWorktreeOfRepo, worktreeNameFromPath } from './worktree.js';

export interface WorktreeTaskRef {
  id: string;
  title: string;
  columnId: string;
  columnTitle: string;
  archived: boolean;
  runState: TaskRunState;
  settled: boolean;
  settlementLabel?: string;
  updatedAt: number;
  ticketRef?: string;
}

export type WorktreeUsage = 'running' | 'active' | 'finished' | 'untracked' | 'prunable';

export interface RawWorktreeProbe {
  path: string;
  branch?: string;
  head?: string;
  detached: boolean;
  prunable: boolean;
  projectId: string;
  projectName: string;
  repoRoot: string;
  mainBranch?: string;
  dirtyFilesCount: number;
  unpushedCount: number;
  mergedIntoBase: boolean;
  lastModifiedAt?: number;
}

export interface WorktreeItem extends RawWorktreeProbe {
  name: string;
  /** True when the checkout sits inside the configured central worktrees directory. */
  inCentralDir: boolean;
  dirty: boolean;
  usage: WorktreeUsage;
  reason: string;
  cleanable: boolean;
  safeToClean: boolean;
  allLinkedPrsMerged: boolean;
  tasks: WorktreeTaskRef[];
}

export interface WorktreeInventory {
  worktreesDir: string;
  items: WorktreeItem[];
  scannedAt: number;
}

export interface WorktreeRemoveTarget {
  repoRoot: string;
  path: string;
  branch?: string;
  prunable?: boolean;
  force?: boolean;
  deleteBranch?: boolean;
  forceBranch?: boolean;
}

export interface WorktreeRemoveResult {
  path: string;
  ok: boolean;
  branchDeleted?: boolean;
  branchNote?: string;
  error?: string;
}

export type WorktreeFilterTab = 'cleanable' | 'all' | 'active';

export interface TaskFinishVerdict {
  finished: boolean;
  reason: string;
}

/**
 * Whether a task is done with its worktree: archived, all linked tickets/PRs
 * settled, or sitting idle in the board's final column (when there are at least
 * two columns, so a single-column board does not mark new tasks finished).
 */
export function isTaskFinished(
  task: Pick<BoardTask, 'archivedAt' | 'columnId' | 'runState' | 'links'>,
  columns: Pick<BoardColumn, 'id' | 'title'>[]
): TaskFinishVerdict {
  if (isArchived(task)) return { finished: true, reason: 'Archived' };

  const settlement = linkSettlement(task.links);
  if (settlement.settled) {
    return { finished: true, reason: settlementLabel(settlement) || 'Merged' };
  }

  const col = columns.find((c) => c.id === task.columnId);
  const colTitle = col?.title || task.columnId;
  const lastColumn = columns.length > 1 ? columns[columns.length - 1] : undefined;
  if (lastColumn && task.columnId === lastColumn.id && task.runState === 'idle') {
    return { finished: true, reason: `In ${lastColumn.title}` };
  }

  return { finished: false, reason: `Active in ${colTitle}` };
}

/** Every task (live or archived) whose primary cwd or any session cwd uses `wtPath`. */
export function tasksUsingWorktree<T extends Pick<BoardTask, 'cwd' | 'sessionId' | 'sessions'>>(
  wtPath: string,
  tasks: T[]
): T[] {
  const target = normalizeFolder(wtPath);
  if (!target) return [];
  return tasks.filter((task) => {
    if (normalizeFolder(task.cwd) === target) return true;
    return listTaskSessions(task).some((link) => normalizeFolder(sessionCwd(task, link)) === target);
  });
}

function worktreeDisplayName(wtPath: string, repoRoot: string, worktreesRoot: string): string {
  const fromPath = worktreeNameFromPath(wtPath, repoRoot, worktreesRoot);
  if (fromPath) return fromPath;
  const normalized = normalizeFolder(wtPath);
  return normalized.split('/').filter(Boolean).pop() || normalized;
}

export function classifyWorktree(
  probe: RawWorktreeProbe,
  tasks: BoardTask[],
  columns: Pick<BoardColumn, 'id' | 'title'>[],
  worktreesRoot: string
): WorktreeItem {
  const matched = tasksUsingWorktree(probe.path, tasks);
  const colTitles = new Map(columns.map((c) => [c.id, c.title]));

  const verdicts = matched.map((task) => {
    const verdict = isTaskFinished(task, columns);
    const settlement = linkSettlement(task.links);
    const archived = isArchived(task);
    const ref: WorktreeTaskRef = {
      id: task.id,
      title: task.title,
      columnId: task.columnId,
      columnTitle: colTitles.get(task.columnId) || task.columnId,
      archived,
      runState: task.runState,
      settled: settlement.settled,
      settlementLabel: settlementLabel(settlement),
      updatedAt: task.updatedAt,
      ticketRef: taskTicket(task.links)?.ref
    };
    return { task, ref, verdict, settlement };
  });

  const taskRefs = verdicts
    .map((v) => v.ref)
    .sort((a, b) => (a.archived === b.archived ? b.updatedAt - a.updatedAt : a.archived ? 1 : -1));

  const running = verdicts.find(
    (v) => !v.ref.archived && (v.task.runState === 'running' || v.task.runState === 'awaiting_input')
  );

  let usage: WorktreeUsage;
  let reason: string;
  if (running) {
    usage = 'running';
    reason = running.task.runState === 'awaiting_input' ? 'Waiting for input' : 'Running';
  } else if (probe.prunable) {
    usage = 'prunable';
    reason = 'Missing folder';
  } else if (verdicts.length === 0) {
    usage = 'untracked';
    reason = 'No tasks';
  } else if (verdicts.every((v) => v.verdict.finished)) {
    usage = 'finished';
    const settled = verdicts.find((v) => v.settlement.settled);
    const archived = verdicts.find((v) => v.ref.archived);
    const doneCol = verdicts[0];
    reason = settled?.verdict.reason || archived?.verdict.reason || doneCol?.verdict.reason || 'Finished';
  } else {
    usage = 'active';
    const firstActive = verdicts.find((v) => !v.verdict.finished);
    reason = firstActive?.verdict.reason || 'Active';
  }

  const prCountTotal = verdicts.reduce((sum, v) => sum + v.settlement.prCount, 0);
  const allLinkedPrsMerged = prCountTotal > 0 && verdicts.every((v) => v.settlement.prCount === 0 || v.settlement.prsMerged);

  const cleanable = usage === 'finished' || usage === 'untracked' || usage === 'prunable';
  const dirty = probe.dirtyFilesCount > 0;
  const safeToClean =
    cleanable
    && !dirty
    && (probe.prunable || probe.mergedIntoBase || probe.unpushedCount === 0 || allLinkedPrsMerged);

  const normPath = normalizeFolder(probe.path);
  const normRoot = normalizeFolder(worktreesRoot);
  const inCentralDir =
    Boolean(normRoot)
    && normPath.startsWith(`${normRoot}/`)
    && isWorktreeOfRepo(normPath, probe.repoRoot, normRoot);

  return {
    ...probe,
    name: worktreeDisplayName(probe.path, probe.repoRoot, worktreesRoot),
    inCentralDir,
    dirty,
    usage,
    reason,
    cleanable,
    safeToClean,
    allLinkedPrsMerged,
    tasks: taskRefs
  };
}

function sortRank(item: WorktreeItem): number {
  if (item.usage === 'prunable') return 0;
  if (item.usage === 'finished') return item.safeToClean ? 1 : 2;
  if (item.usage === 'untracked') return item.safeToClean ? 3 : 4;
  if (item.usage === 'active') return 5;
  return 6;
}

export function sortWorktreeItems(items: WorktreeItem[]): WorktreeItem[] {
  return [...items].sort(
    (a, b) =>
      sortRank(a) - sortRank(b)
      || a.projectName.localeCompare(b.projectName)
      || a.name.localeCompare(b.name)
      || a.path.localeCompare(b.path)
  );
}

export interface WorktreeSummary {
  total: number;
  cleanable: number;
  safe: number;
  finished: number;
  untracked: number;
  prunable: number;
  active: number;
  running: number;
  dirty: number;
}

export function summarizeWorktrees(items: WorktreeItem[]): WorktreeSummary {
  let cleanable = 0;
  let safe = 0;
  let finished = 0;
  let untracked = 0;
  let prunable = 0;
  let active = 0;
  let running = 0;
  let dirty = 0;

  for (const item of items) {
    if (item.cleanable) cleanable += 1;
    if (item.safeToClean) safe += 1;
    if (item.usage === 'finished') finished += 1;
    else if (item.usage === 'untracked') untracked += 1;
    else if (item.usage === 'prunable') prunable += 1;
    else if (item.usage === 'active') active += 1;
    else running += 1;
    if (item.dirty) dirty += 1;
  }

  return { total: items.length, cleanable, safe, finished, untracked, prunable, active, running, dirty };
}

/** Paths pre-selected for cleanup when opening the Worktrees drawer. */
export function defaultSelectedWorktrees(items: WorktreeItem[]): string[] {
  return items
    .filter((item) => (item.usage === 'finished' || item.usage === 'prunable') && item.safeToClean)
    .map((item) => item.path);
}

export function filterWorktreeItems(
  items: WorktreeItem[],
  opts: { tab: WorktreeFilterTab; projectId?: string; query?: string }
): WorktreeItem[] {
  const q = (opts.query || '').trim().toLowerCase();
  return items.filter((item) => {
    if (opts.tab === 'cleanable' && !item.cleanable) return false;
    if (opts.tab === 'active' && item.cleanable) return false;
    if (opts.projectId && opts.projectId !== 'all' && item.projectId !== opts.projectId) return false;
    if (!q) return true;
    return (
      item.name.toLowerCase().includes(q)
      || (item.branch || '').toLowerCase().includes(q)
      || item.projectName.toLowerCase().includes(q)
      || item.path.toLowerCase().includes(q)
      || item.tasks.some(
        (t) =>
          t.id.toLowerCase().includes(q)
          || t.title.toLowerCase().includes(q)
          || (t.ticketRef || '').toLowerCase().includes(q)
      )
    );
  });
}
