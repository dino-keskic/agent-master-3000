import test from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createTaskWorktree } from '../../../server/git/worktree.js';
import { inspectBoardWorktrees, removeBoardWorktrees } from '../../../server/git/worktreeCleanup.js';
import { BoardColumn, ProjectFolder } from '../../../shared/types.js';
import { task } from '../../fixtures/boardTasks.js';

const run = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

const columns: BoardColumn[] = [
  { id: 'backlog', title: 'Backlog', prompt: '', autoRun: false },
  { id: 'deliver', title: 'Deliver', prompt: '', autoRun: false }
];

test('inspectBoardWorktrees and removeBoardWorktrees enforce safety checks and clean up branches', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acp-wt-clean-'));
  const repo = path.join(dir, 'repo');
  const wtRoot = path.join(dir, 'worktrees');
  fs.mkdirSync(repo);

  run(repo, ['init', '-b', 'main']);
  run(repo, ['config', 'user.email', 'test@example.com']);
  run(repo, ['config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(repo, 'README.md'), 'init\n');
  run(repo, ['add', '.']);
  run(repo, ['commit', '-m', 'init']);

  const projects: ProjectFolder[] = [{ id: 'p1', name: 'repo', path: repo, createdAt: 1 }];

  const cleanWt = await createTaskWorktree(repo, { name: 'clean-done' }, { worktreesDir: wtRoot });
  const dirtyWt = await createTaskWorktree(repo, { name: 'dirty-done' }, { worktreesDir: wtRoot });
  fs.writeFileSync(path.join(dirtyWt.path, 'scratch.txt'), 'uncommitted');

  const unmergedWt = await createTaskWorktree(repo, { name: 'unmerged-done' }, { worktreesDir: wtRoot });
  run(unmergedWt.path, ['config', 'user.email', 'test@example.com']);
  run(unmergedWt.path, ['config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(unmergedWt.path, 'feat.txt'), 'new commit');
  run(unmergedWt.path, ['add', '.']);
  run(unmergedWt.path, ['commit', '-m', 'feat']);

  const runningWt = await createTaskWorktree(repo, { name: 'still-running' }, { worktreesDir: wtRoot });
  const missingWt = await createTaskWorktree(repo, { name: 'missing-folder' }, { worktreesDir: wtRoot });
  fs.rmSync(missingWt.path, { recursive: true, force: true });

  const tasks = [
    task({ id: 'TASK-1', cwd: cleanWt.path, archivedAt: 100, columnId: 'deliver' }),
    task({ id: 'TASK-2', cwd: dirtyWt.path, columnId: 'deliver' }),
    task({ id: 'TASK-3', cwd: unmergedWt.path, columnId: 'deliver' }),
    task({ id: 'TASK-4', cwd: runningWt.path, columnId: 'backlog', runState: 'running' })
  ];

  const inv = await inspectBoardWorktrees(projects, tasks, columns, { worktreesDir: wtRoot });
  assert.strictEqual(inv.worktreesDir, fs.realpathSync(wtRoot));
  assert.strictEqual(inv.items.length, 5);

  const cleanItem = inv.items.find((i) => i.path === cleanWt.path)!;
  assert.strictEqual(cleanItem.usage, 'finished');
  assert.strictEqual(cleanItem.safeToClean, true);

  const dirtyItem = inv.items.find((i) => i.path === dirtyWt.path)!;
  assert.strictEqual(dirtyItem.dirty, true);
  assert.strictEqual(dirtyItem.safeToClean, false);

  const runningItem = inv.items.find((i) => i.path === runningWt.path)!;
  assert.strictEqual(runningItem.usage, 'running');
  assert.strictEqual(runningItem.cleanable, false);

  const missingItem = inv.items.find((i) => i.path === missingWt.path)!;
  assert.strictEqual(missingItem.usage, 'prunable');

  // Refuses main checkout, running task, and dirty worktree without force.
  const refused = await removeBoardWorktrees(
    [
      { repoRoot: repo, path: repo },
      { repoRoot: repo, path: runningWt.path },
      { repoRoot: repo, path: dirtyWt.path }
    ],
    { projects, tasks, worktreesDir: wtRoot }
  );
  assert.strictEqual(refused[0]?.ok, false);
  assert.strictEqual(refused[1]?.ok, false);
  assert.strictEqual(refused[2]?.ok, false);

  // Clean merged worktree + branch removal, unmerged keeps branch, prunable prunes, dirty force removes.
  const removed = await removeBoardWorktrees(
    [
      { repoRoot: repo, path: cleanWt.path, branch: cleanWt.branch, deleteBranch: true },
      { repoRoot: repo, path: unmergedWt.path, branch: unmergedWt.branch, deleteBranch: true },
      { repoRoot: repo, path: missingWt.path, prunable: true },
      { repoRoot: repo, path: dirtyWt.path, branch: dirtyWt.branch, force: true, deleteBranch: true }
    ],
    { projects, tasks, worktreesDir: wtRoot }
  );

  assert.strictEqual(removed[0]?.ok, true);
  assert.strictEqual(removed[0]?.branchDeleted, true);
  assert.strictEqual(fs.existsSync(cleanWt.path), false);

  assert.strictEqual(removed[1]?.ok, true);
  assert.strictEqual(removed[1]?.branchDeleted, false);
  assert.match(removed[1]?.branchNote || '', /not merged/i);

  assert.strictEqual(removed[2]?.ok, true);

  assert.strictEqual(removed[3]?.ok, true);
  assert.strictEqual(removed[3]?.branchDeleted, true);

  // Only the running worktree remains besides main.
  const after = await inspectBoardWorktrees(projects, tasks, columns, { worktreesDir: wtRoot });
  assert.strictEqual(after.items.length, 1);
  assert.strictEqual(after.items[0]?.path, runningWt.path);

  fs.rmSync(dir, { recursive: true, force: true });
});
