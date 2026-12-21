import test from 'node:test';
import assert from 'node:assert';
import { worktreePath } from '../../../shared/git/worktree.js';
import {
  RawWorktreeProbe,
  classifyWorktree,
  defaultSelectedWorktrees,
  filterWorktreeItems,
  isTaskFinished,
  sortWorktreeItems,
  summarizeWorktrees
} from '../../../shared/git/worktreeCleanup.js';
import { BoardColumn, TaskLink } from '../../../shared/types.js';
import { link, task } from '../../fixtures/boardTasks.js';

const columns: BoardColumn[] = [
  { id: 'backlog', title: 'Backlog', prompt: '', autoRun: false },
  { id: 'execute', title: 'Execute', prompt: 'Do it', autoRun: true },
  { id: 'deliver', title: 'Deliver', prompt: '', autoRun: false }
];

const wtRoot = '/home/me/.local/share/agent-master-3000/worktrees';
const repoPath = '/code/web-app';
const wt = (slug: string) => worktreePath(wtRoot, repoPath, slug);

function probe(overrides: Partial<RawWorktreeProbe> = {}): RawWorktreeProbe {
  return {
    path: wt('web-1'),
    branch: 'acp/web-1',
    head: 'abc',
    detached: false,
    prunable: false,
    projectId: 'p1',
    projectName: 'web-app',
    repoRoot: repoPath,
    mainBranch: 'main',
    dirtyFilesCount: 0,
    unpushedCount: 0,
    mergedIntoBase: true,
    ...overrides
  };
}

function prLink(state: 'open' | 'merged' | 'closed'): TaskLink {
  return {
    id: 'pr1',
    url: 'https://github.com/acme/web-app/pull/10',
    title: 'acme/web-app#10',
    kind: 'pr',
    ref: 'acme/web-app#10',
    source: 'user',
    createdAt: 1,
    status: { state, label: state, checkedAt: 1 }
  };
}

test('isTaskFinished handles archived, settled PR, and final column', () => {
  assert.strictEqual(isTaskFinished(task({ archivedAt: 100, columnId: 'execute' }), columns).finished, true);
  assert.strictEqual(
    isTaskFinished(task({ columnId: 'execute', links: [prLink('merged')] }), columns).finished,
    true
  );
  assert.strictEqual(isTaskFinished(task({ columnId: 'deliver', runState: 'idle' }), columns).finished, true);
  assert.strictEqual(isTaskFinished(task({ columnId: 'deliver', runState: 'running' }), columns).finished, false);
  assert.strictEqual(isTaskFinished(task({ columnId: 'execute', runState: 'idle' }), columns).finished, false);
});

test('classifyWorktree categorizes running, active, finished, untracked and prunable worktrees', () => {
  const runningWt = classifyWorktree(
    probe({ path: wt('run') }),
    [task({ id: 'T-1', cwd: wt('run'), columnId: 'execute', runState: 'running' })],
    columns,
    wtRoot
  );
  assert.strictEqual(runningWt.usage, 'running');
  assert.strictEqual(runningWt.cleanable, false);
  assert.strictEqual(runningWt.inCentralDir, true);

  const activeWt = classifyWorktree(
    probe({ path: wt('act') }),
    [
      task({
        id: 'T-2',
        cwd: repoPath,
        columnId: 'execute',
        sessions: [link({ sessionId: 's1', cwd: wt('act') })]
      })
    ],
    columns,
    wtRoot
  );
  assert.strictEqual(activeWt.usage, 'active');
  assert.strictEqual(activeWt.cleanable, false);

  const finishedWt = classifyWorktree(
    probe({ path: wt('done'), unpushedCount: 2, mergedIntoBase: false }),
    [task({ id: 'T-3', cwd: wt('done'), archivedAt: 10, links: [prLink('merged')] })],
    columns,
    wtRoot
  );
  assert.strictEqual(finishedWt.usage, 'finished');
  assert.strictEqual(finishedWt.cleanable, true);
  assert.strictEqual(finishedWt.allLinkedPrsMerged, true);
  assert.strictEqual(finishedWt.safeToClean, true);

  const dirtyWt = classifyWorktree(
    probe({ path: '/code/web-app/.worktrees/dirty', dirtyFilesCount: 3 }),
    [task({ id: 'T-4', cwd: '/code/web-app/.worktrees/dirty', archivedAt: 20 })],
    columns,
    wtRoot
  );
  assert.strictEqual(dirtyWt.usage, 'finished');
  assert.strictEqual(dirtyWt.dirty, true);
  assert.strictEqual(dirtyWt.safeToClean, false);
  assert.strictEqual(dirtyWt.inCentralDir, false);

  const untrackedWt = classifyWorktree(probe({ path: wt('orphan') }), [], columns, wtRoot);
  assert.strictEqual(untrackedWt.usage, 'untracked');
  assert.strictEqual(untrackedWt.cleanable, true);
  assert.strictEqual(untrackedWt.safeToClean, true);

  const prunableWt = classifyWorktree(probe({ path: wt('gone'), prunable: true }), [], columns, wtRoot);
  assert.strictEqual(prunableWt.usage, 'prunable');
  assert.strictEqual(prunableWt.safeToClean, true);

  const all = sortWorktreeItems([runningWt, activeWt, dirtyWt, untrackedWt, finishedWt, prunableWt]);
  assert.strictEqual(all[0]?.usage, 'prunable');
  assert.strictEqual(all[all.length - 1]?.usage, 'running');

  const summary = summarizeWorktrees(all);
  assert.strictEqual(summary.total, 6);
  assert.strictEqual(summary.cleanable, 4);
  assert.strictEqual(summary.safe, 3);
  assert.strictEqual(summary.dirty, 1);

  // Default selection picks finished + prunable safe worktrees (not untracked or dirty).
  assert.deepStrictEqual(defaultSelectedWorktrees(all), [prunableWt.path, finishedWt.path]);

  assert.strictEqual(filterWorktreeItems(all, { tab: 'cleanable' }).length, 4);
  assert.strictEqual(filterWorktreeItems(all, { tab: 'active' }).length, 2);
  assert.strictEqual(filterWorktreeItems(all, { tab: 'all', query: 'orphan' }).length, 1);
});
