import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import {
  WORKTREE_DIR,
  WorktreeEntry,
  branchFolder,
  findMatchingWorktree,
  parseRemotes,
  pullRequestBranchName,
  parseWorktreeList,
  remoteForRepo,
  worktreeBranch,
  worktreeName,
  worktreePath
} from '../../shared/git/worktree.js';
import { TicketRef } from '../../shared/task/links.js';
import { worktreesDir } from '../setup/locations.js';

const execFileAsync = promisify(execFile);

async function git(cwd: string, args: string[], timeout = 15000): Promise<string> {
  const { stdout } = await execFileAsync('git', args, {
    cwd,
    timeout,
    encoding: 'utf8'
  });
  return stdout.trim();
}

export interface GitInfo {
  isRepo: boolean;
  branch?: string;
  root?: string;
}

export async function gitInfo(cwd: string): Promise<GitInfo> {
  if (!cwd || !fs.existsSync(cwd)) return { isRepo: false };
  try {
    const root = await git(cwd, ['rev-parse', '--show-toplevel']);
    const branch = await git(cwd, ['branch', '--show-current']);
    return { isRepo: true, root, branch: branch || undefined };
  } catch {
    return { isRepo: false };
  }
}

/** Every checkout of the repo `cwd` belongs to, main worktree first. Empty when not a repo. */
export async function listWorktrees(cwd: string): Promise<WorktreeEntry[]> {
  const info = await gitInfo(cwd);
  if (!info.isRepo || !info.root) return [];
  try {
    return parseWorktreeList(await git(info.root, ['worktree', 'list', '--porcelain']));
  } catch {
    return [];
  }
}

/**
 * The main checkout root for whatever checkout `cwd` points at.
 * `git worktree list --porcelain` always puts the main worktree first, so even
 * when `cwd` is a linked worktree, all siblings hash under the same repo root.
 */
export async function mainWorktreeRoot(cwd: string): Promise<string | undefined> {
  const entries = await listWorktrees(cwd);
  if (entries[0]?.path) return entries[0].path;
  const info = await gitInfo(cwd);
  return info.root;
}

export interface CreatedWorktree {
  path: string;
  name: string;
  branch: string;
  root: string;
  /** The branch the new one was cut from. */
  base?: string;
  /** True when that base was refreshed from its remote first. */
  baseUpdated?: boolean;
  /** The pull request whose branch this checkout holds. */
  pullRequest?: number;
  /** True when that branch already had a checkout, and this is it. */
  existing?: boolean;
}

export interface WorktreeRequest {
  /** Free text about the work — used for the name when there is no ticket. */
  name?: string;
  /** The tracked work this is for. Names the branch and the folder when present. */
  ticket?: TicketRef;
  /**
   * A pull request the work is on, with its branch already looked up. Its
   * branch is checked out rather than a new one cut — falling back to a new
   * branch only when this repository cannot reach it.
   */
  pullRequest?: { repo: string; number: number; branch: string; forkOwner?: string };
  /**
   * When true and a ticket is present, check if a usable worktree for that
   * ticket already exists and return it instead of cutting a duplicate.
   */
  reuseExisting?: boolean;
}

/** The remote to refresh from: `origin` when it exists, else whatever is configured. */
async function baseRemote(root: string): Promise<string | undefined> {
  try {
    const remotes = (await git(root, ['remote'])).split('\n').map((line) => line.trim()).filter(Boolean);
    return remotes.includes('origin') ? 'origin' : remotes[0];
  } catch {
    return undefined;
  }
}

/**
 * The commit a new branch should start from.
 *
 * Branching off whatever the checkout happens to be sitting on is how work
 * starts a week behind: the folder was last pulled whenever someone last
 * touched it. So the base branch is fetched first and the branch is cut from
 * the remote's tip. Only that new branch is moved — the checkout the user is
 * looking at keeps whatever it had.
 *
 * A fetch that fails is not a reason to refuse the worktree: offline, or a
 * repository with no remote at all, still gets a branch, just off the local
 * base, and says so.
 */
async function baseStartPoint(root: string, branch?: string): Promise<{ base?: string; startPoint: string; updated: boolean }> {
  const base = branch || undefined;
  if (!base) return { startPoint: 'HEAD', updated: false };

  const remote = await baseRemote(root);
  if (!remote) return { base, startPoint: base, updated: false };

  try {
    await git(root, ['fetch', '--quiet', remote, base], 60000);
  } catch (e) {
    console.warn(`[Git] Could not refresh ${remote}/${base}:`, e);
    return { base, startPoint: base, updated: false };
  }

  const tracked = `${remote}/${base}`;
  if (!(await refExists(root, `refs/remotes/${tracked}`))) return { base, startPoint: base, updated: false };
  return { base, startPoint: tracked, updated: true };
}

/**
 * A worktree cannot be committed, so keep it out of the repository's status
 * without editing a tracked `.gitignore` — `.git/info/exclude` is this
 * checkout's own ignore list and belongs to nobody else's diff.
 */
function excludeWorktreeDir(root: string): void {
  try {
    const gitDir = path.join(root, '.git');
    // A worktree of a worktree: `.git` is a file pointing at the real dir.
    if (!fs.statSync(gitDir).isDirectory()) return;
    const file = path.join(gitDir, 'info', 'exclude');
    const line = `/${WORKTREE_DIR}/`;
    const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    if (current.split('\n').some((entry) => entry.trim() === line)) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${current}${current.endsWith('\n') || !current ? '' : '\n'}${line}\n`);
  } catch (e) {
    console.warn('[Git] Could not exclude the worktree folder:', e);
  }
}

/** Resolve symlinks on an existing prefix of `target` (e.g. `/var` -> `/private/var` on macOS). */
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

/**
 * Cut a fresh checkout for a piece of work, in the configured central worktrees
 * folder outside the repository and off an up-to-date base.
 *
 * The name is the ticket's when the task has one — a branch called
 * `acp/web-1234` is the one everybody else can find — and only otherwise
 * derived from the text describing the work. Work on a pull request does not
 * get a branch at all: it gets the PR's.
 */
export async function createTaskWorktree(
  cwd: string,
  request: WorktreeRequest = {},
  options: { worktreesDir?: string } = {}
): Promise<CreatedWorktree> {
  const info = await gitInfo(cwd);
  if (!info.isRepo || !info.root) {
    throw new Error('Not a git repository — cannot create a worktree');
  }
  const repoRoot = (await mainWorktreeRoot(cwd)) || info.root;
  const baseDir = canonicalPath(options.worktreesDir || worktreesDir());

  if (request.pullRequest) {
    const checkout = await checkoutPullRequest(repoRoot, request.pullRequest, baseDir);
    if (checkout) return checkout;
  }

  if (request.reuseExisting && request.ticket?.ref) {
    const existing = findMatchingWorktree(await listWorktrees(repoRoot), {
      ticket: request.ticket,
      mainPath: repoRoot
    });
    if (existing) {
      return {
        path: existing.path,
        name: path.basename(existing.path),
        branch: existing.branch || '',
        root: repoRoot,
        existing: true
      };
    }
  }

  const slug = worktreeName(request.ticket, request.name || '', `task-${Date.now().toString(36)}`);
  let dest = worktreePath(baseDir, repoRoot, slug);
  let branch = worktreeBranch(slug);
  let n = 2;
  while (fs.existsSync(dest) || await refExists(repoRoot, `refs/heads/${branch}`)) {
    const next = `${slug}-${n}`;
    dest = worktreePath(baseDir, repoRoot, next);
    branch = worktreeBranch(next);
    n += 1;
    if (n > 20) throw new Error('Could not allocate a free worktree name');
  }

  const { base, startPoint, updated } = await baseStartPoint(repoRoot, info.branch);
  if (path.resolve(dest).startsWith(`${path.resolve(repoRoot)}${path.sep}`)) {
    excludeWorktreeDir(repoRoot);
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  await git(repoRoot, ['worktree', 'add', '-b', branch, dest, startPoint], 60000);

  const realDest = canonicalPath(dest);
  return { path: realDest, name: path.basename(realDest), branch, root: repoRoot, base, baseUpdated: updated };
}

/**
 * A checkout of a pull request's own branch, named after it.
 *
 * The branch is used as it is: a local one is checked out untouched — it may
 * hold commits nobody pushed — and otherwise it is fetched and set to track
 * the remote, so a push lands on the PR. A fork's branch is fetched through
 * `pull/N/head`, under the name `pullRequestBranchName` gives it.
 *
 * Undefined when the PR is not this repository's, or its branch cannot be
 * fetched: the caller cuts a new branch instead.
 */
async function checkoutPullRequest(
  root: string,
  pr: NonNullable<WorktreeRequest['pullRequest']>,
  baseDir: string
): Promise<CreatedWorktree | undefined> {
  const config = await git(root, ['config', '--get-regexp', '^remote\\..*\\.url$']).catch(() => '');
  const remote = remoteForRepo(parseRemotes(config), pr.repo);
  if (!remote) {
    console.warn(`[Git] ${pr.repo}#${pr.number} is not a pull request on ${root} — cutting a new branch`);
    return undefined;
  }

  const branch = pullRequestBranchName(pr);
  const made = { branch, root, pullRequest: pr.number };

  // Git checks a branch out in one place only, so an open checkout of it is the answer.
  const open = (await listWorktrees(root)).find((entry) => entry.branch === branch && !entry.prunable);
  if (open) return { ...made, path: open.path, name: path.basename(open.path), existing: true };

  const folder = branchFolder(branch) || `pr-${pr.number}`;
  let dest = worktreePath(baseDir, root, folder);
  for (let n = 2; fs.existsSync(dest); n += 1) {
    if (n > 20) throw new Error('Could not allocate a free worktree name');
    dest = worktreePath(baseDir, root, `${folder}-${n}`);
  }

  let args = ['worktree', 'add', dest, branch];
  if (!(await refExists(root, `refs/heads/${branch}`))) {
    const tracking = `refs/remotes/${remote}/${pr.branch}`;
    try {
      if (pr.forkOwner) {
        await git(root, ['fetch', '--quiet', remote, `+refs/pull/${pr.number}/head:refs/heads/${branch}`], 60000);
      } else {
        await git(root, ['fetch', '--quiet', remote, `+refs/heads/${pr.branch}:${tracking}`], 60000);
        args = ['worktree', 'add', '--track', '-b', branch, dest, `${remote}/${pr.branch}`];
      }
    } catch (e) {
      console.warn(`[Git] Could not fetch the branch of ${pr.repo}#${pr.number}:`, e);
      return undefined;
    }
  }

  if (path.resolve(dest).startsWith(`${path.resolve(root)}${path.sep}`)) {
    excludeWorktreeDir(root);
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  await git(root, args, 60000);
  const realDest = canonicalPath(dest);
  return { ...made, path: realDest, name: path.basename(realDest) };
}

/** `ref` is a full ref name — `refs/heads/x`, `refs/remotes/origin/x`. */
async function refExists(root: string, ref: string): Promise<boolean> {
  try {
    await git(root, ['show-ref', '--verify', '--quiet', ref]);
    return true;
  } catch {
    return false;
  }
}
