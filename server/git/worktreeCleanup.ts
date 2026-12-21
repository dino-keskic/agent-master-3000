import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { normalizeFolder } from '../../shared/board/projectPaths.js';
import { errorField, errorMessage } from '../../shared/errors.js';
import { WorktreeEntry, parseGitPorcelain } from '../../shared/git/worktree.js';
import {
  RawWorktreeProbe,
  WorktreeInventory,
  WorktreeItem,
  WorktreeRemoveResult,
  WorktreeRemoveTarget,
  classifyWorktree,
  sortWorktreeItems,
  tasksUsingWorktree
} from '../../shared/git/worktreeCleanup.js';
import { mapLimit } from '../../shared/mapLimit.js';
import { isArchived } from '../../shared/task/archive.js';
import { BoardColumn, BoardTask, ProjectFolder } from '../../shared/types.js';
import { worktreesDir } from '../setup/locations.js';
import { listWorktrees, mainWorktreeRoot } from './worktree.js';

const execFileAsync = promisify(execFile);

/**
 * Inspect and safely remove linked git worktrees across every project on the board.
 *
 * Read operations probe git status/ancestry with bounded concurrency; removals run
 * sequentially per repo so `.git/worktrees` locks never race, and validate that
 * every target belongs to a registered board repository and is never a main checkout.
 */

const PROBE_CONCURRENCY = 4;

async function git(cwd: string, args: string[], timeout = 10000): Promise<string> {
  const { stdout } = await execFileAsync('git', args, {
    cwd,
    timeout,
    encoding: 'utf8',
    maxBuffer: 1024 * 1024
  });
  return stdout.trim();
}

async function isMergedIntoBase(repoRoot: string, head: string | undefined, base: string | undefined): Promise<boolean> {
  if (!head || !base) return false;
  try {
    await execFileAsync('git', ['-C', repoRoot, 'merge-base', '--is-ancestor', head, base], { timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

async function countUnpushed(wtPath: string, mainBranch: string | undefined): Promise<number> {
  try {
    const out = await git(wtPath, ['rev-list', '--count', '@{upstream}..HEAD'], 5000);
    return Number(out) || 0;
  } catch {
    if (!mainBranch) return 0;
    try {
      const out = await git(wtPath, ['rev-list', '--count', `${mainBranch}..HEAD`], 5000);
      return Number(out) || 0;
    } catch {
      return 0;
    }
  }
}

function folderMtime(target: string): number | undefined {
  try {
    return fs.statSync(target).mtimeMs;
  } catch {
    return undefined;
  }
}

async function lastCommitTime(wtPath: string): Promise<number | undefined> {
  try {
    const out = await git(wtPath, ['log', '-1', '--format=%ct'], 5000);
    const sec = Number(out);
    if (Number.isFinite(sec) && sec > 0) return sec * 1000;
  } catch {
    /* fallback to folder mtime */
  }
  return folderMtime(wtPath);
}

interface RepoContext {
  projectId: string;
  projectName: string;
  repoRoot: string;
  mainBranch?: string;
  entries: WorktreeEntry[];
}

async function collectRepoContexts(projects: ProjectFolder[]): Promise<Map<string, RepoContext>> {
  const byRepo = new Map<string, RepoContext>();
  for (const project of projects) {
    const root = await mainWorktreeRoot(project.path);
    if (!root) continue;
    const normRoot = normalizeFolder(root);
    if (byRepo.has(normRoot)) continue;
    const entries = await listWorktrees(root);
    if (entries.length === 0) continue;
    byRepo.set(normRoot, {
      projectId: project.id,
      projectName: project.name,
      repoRoot: root,
      mainBranch: entries[0]?.branch,
      entries
    });
  }
  return byRepo;
}

async function probeEntry(repo: RepoContext, entry: WorktreeEntry): Promise<RawWorktreeProbe> {
  const exists = !entry.prunable && fs.existsSync(entry.path);
  let dirtyFilesCount = 0;
  let unpushedCount = 0;
  let mergedIntoBase = false;
  let lastModifiedAt: number | undefined;

  if (exists) {
    try {
      const status = await git(entry.path, ['status', '--porcelain'], 5000);
      dirtyFilesCount = parseGitPorcelain(status).length;
    } catch {
      dirtyFilesCount = 0;
    }
    mergedIntoBase = await isMergedIntoBase(repo.repoRoot, entry.head, repo.mainBranch);
    unpushedCount = await countUnpushed(entry.path, repo.mainBranch);
    lastModifiedAt = await lastCommitTime(entry.path);
  }

  return {
    path: entry.path,
    branch: entry.branch,
    head: entry.head,
    detached: entry.detached,
    prunable: entry.prunable || !exists,
    projectId: repo.projectId,
    projectName: repo.projectName,
    repoRoot: repo.repoRoot,
    mainBranch: repo.mainBranch,
    dirtyFilesCount,
    unpushedCount,
    mergedIntoBase,
    lastModifiedAt
  };
}

function canonicalPath(target: string): string {
  const resolved = path.resolve(target);
  const tail: string[] = [];
  let current = resolved;
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) return resolved;
    tail.unshift(path.basename(current));
    current = parent;
  }
  try {
    return path.join(fs.realpathSync(current), ...tail);
  } catch {
    return resolved;
  }
}

export async function inspectBoardWorktrees(
  projects: ProjectFolder[],
  tasks: BoardTask[],
  columns: BoardColumn[],
  options: { worktreesDir?: string } = {}
): Promise<WorktreeInventory> {
  const baseDir = canonicalPath(options.worktreesDir || worktreesDir());
  const repos = await collectRepoContexts(projects);

  const candidates: Array<{ repo: RepoContext; entry: WorktreeEntry }> = [];
  for (const repo of repos.values()) {
    const normRoot = normalizeFolder(repo.repoRoot);
    for (const entry of repo.entries) {
      if (entry.bare) continue;
      if (normalizeFolder(entry.path) === normRoot) continue;
      candidates.push({ repo, entry });
    }
  }

  const probes = await mapLimit(candidates, PROBE_CONCURRENCY, ({ repo, entry }) =>
    probeEntry(repo, entry)
  );
  const items: WorktreeItem[] = probes.map((probe) => classifyWorktree(probe, tasks, columns, baseDir));

  return {
    worktreesDir: baseDir,
    items: sortWorktreeItems(items),
    scannedAt: Date.now()
  };
}

function removeEmptyParentBucket(wtPath: string, baseDir: string): void {
  const normBase = path.resolve(baseDir);
  const bucketDir = path.dirname(path.resolve(wtPath));
  if (!bucketDir.startsWith(`${normBase}${path.sep}`)) return;
  try {
    fs.rmdirSync(bucketDir);
  } catch {
    /* non-empty or already removed */
  }
}

export async function removeBoardWorktrees(
  targets: WorktreeRemoveTarget[],
  context: { projects: ProjectFolder[]; tasks: BoardTask[]; worktreesDir?: string }
): Promise<WorktreeRemoveResult[]> {
  const baseDir = canonicalPath(context.worktreesDir || worktreesDir());
  const repos = await collectRepoContexts(context.projects);
  const results: WorktreeRemoveResult[] = [];

  for (const target of targets) {
    const normRepo = normalizeFolder(canonicalPath(target.repoRoot));
    const normPath = normalizeFolder(canonicalPath(target.path));
    const repo = repos.get(normRepo) || repos.get(normalizeFolder(target.repoRoot));

    if (!repo) {
      results.push({ path: target.path, ok: false, error: 'Repository is not registered on the board' });
      continue;
    }
    if (!normPath || normPath === normalizeFolder(repo.repoRoot)) {
      results.push({ path: target.path, ok: false, error: 'Cannot remove the main repository checkout' });
      continue;
    }

    const listed = repo.entries.find(
      (entry) => normalizeFolder(entry.path) === normPath || normalizeFolder(entry.path) === normalizeFolder(target.path)
    );
    if (!listed) {
      results.push({ path: target.path, ok: false, error: 'Worktree is not registered in this repository' });
      continue;
    }

    const runningTask = tasksUsingWorktree(normPath, context.tasks).find(
      (task) => !isArchived(task) && (task.runState === 'running' || task.runState === 'awaiting_input')
    );
    if (runningTask) {
      results.push({
        path: target.path,
        ok: false,
        error: `Cannot remove while ${runningTask.id} is running in this worktree`
      });
      continue;
    }

    const missingOnDisk = listed.prunable || !fs.existsSync(listed.path);
    try {
      if (missingOnDisk) {
        await git(repo.repoRoot, ['worktree', 'prune'], 15000);
      } else {
        const args = ['worktree', 'remove', ...(target.force ? ['--force'] : []), listed.path];
        await git(repo.repoRoot, args, 30000);
      }
      removeEmptyParentBucket(listed.path, baseDir);
      repo.entries = repo.entries.filter((entry) => normalizeFolder(entry.path) !== normPath);
    } catch (e) {
      const detail = errorField(e, 'stderr') || errorMessage(e) || 'Failed to remove worktree';
      if (!target.force && /modified or untracked files|contains modified|untracked/i.test(detail)) {
        results.push({
          path: target.path,
          ok: false,
          error: 'Worktree has uncommitted changes — confirm force remove to discard them'
        });
      } else {
        results.push({ path: target.path, ok: false, error: detail });
      }
      continue;
    }

    let branchDeleted: boolean | undefined;
    let branchNote: string | undefined;
    const branch = listed.branch || target.branch;
    if (target.deleteBranch && branch && branch !== repo.mainBranch) {
      const stillCheckedOut = repo.entries.some((entry) => entry.branch === branch);
      if (stillCheckedOut) {
        branchDeleted = false;
        branchNote = 'Branch is still checked out elsewhere — kept';
      } else {
        try {
          await git(repo.repoRoot, ['branch', '-d', branch], 10000);
          branchDeleted = true;
        } catch (e) {
          const detail = errorField(e, 'stderr') || errorMessage(e) || '';
          if (target.force || target.forceBranch) {
            try {
              await git(repo.repoRoot, ['branch', '-D', branch], 10000);
              branchDeleted = true;
            } catch (forceErr) {
              branchDeleted = false;
              branchNote = errorMessage(forceErr) || 'Could not delete branch';
            }
          } else if (/not fully merged/i.test(detail)) {
            branchDeleted = false;
            branchNote = 'Branch not merged — kept';
          } else {
            branchDeleted = false;
            branchNote = detail || 'Could not delete branch';
          }
        }
      }
    }

    results.push({ path: target.path, ok: true, branchDeleted, branchNote });
  }

  return results;
}
