import { useEffect, useMemo, useState } from 'react';
import { api, GitInfo } from '../../api';
import {
  ManualWorktreeChoice,
  WorktreeAutoMode,
  WorktreeEntry,
  findMatchingWorktree,
  resolveWorktreeSelection
} from '../../../shared/git/worktree';
import { TicketRef, pullRequestIn, ticketInText } from '../../../shared/task/links';
import { usePullRequestBranch } from '../worktree/usePullRequestBranch';

/**
 * Where the next task will run.
 *
 * A project folder is not necessarily one checkout: the board offers every
 * worktree of the repo, and can cut a fresh one so a task starts on its own
 * branch. When a ticket or GitHub PR is linked, it checks for a matching
 * checkout first and otherwise selects "New worktree" by default.
 */

export interface WorktreeTarget {
  git: GitInfo | null;
  /** Worktrees that can actually be worked in — no bare repos, no stale ones. */
  checkouts: WorktreeEntry[];
  /** The chosen checkout, or the project folder when there is no repo. */
  target: string;
  setTarget: (path: string) => void;
  /** Cut a new worktree for the next task instead of using the chosen one. */
  createNew: boolean;
  setCreateNew: (on: boolean) => void;
  /** How the current selection was chosen ('new', 'existing', or 'none' for manual/plain). */
  autoMode: WorktreeAutoMode;
  /** Existing checkout matched automatically for the linked ticket or PR, if any. */
  matchedWorktree?: WorktreeEntry;
  /** Resolved PR branch name when the linked item is a GitHub PR. */
  prBranch?: string;
  /**
   * The cwd a new task should run in, cutting the worktree first when that is
   * what was asked for. Named after the task's ticket when it has one, and
   * otherwise from its own text, so the branch says what the work is.
   *
   * @param taskId the task the worktree is for, when it is already on the
   *   board — it is what the server reads the ticket off.
   */
  resolveCwd: (
    text: string,
    taskId?: string,
    overrides?: { forceReuseForTicket?: boolean }
  ) => Promise<{ cwd: string; worktreeName?: string; existing?: boolean }>;
}

export interface WorktreeTargetOptions {
  ticket?: TicketRef;
  pullRequest?: { repo: string; number: number };
  relatedCwds?: string[];
}

/**
 * @param preferredPath a checkout to start on when the project has it — the
 *   folder work already runs in, so moving it somewhere else starts from where
 *   it is rather than from the repo root.
 */
export function useWorktreeTarget(
  projectPath: string | undefined,
  fallbackCwd: string,
  preferredPath?: string,
  options?: WorktreeTargetOptions
): WorktreeTarget {
  const [loaded, setLoaded] = useState<{
    projectPath: string;
    git: GitInfo;
    worktrees: WorktreeEntry[];
  } | null>(null);
  const [manual, setManual] = useState<ManualWorktreeChoice | null>(null);

  useEffect(() => {
    if (!projectPath) return;
    let cancelled = false;
    Promise.all([api.gitInfo(projectPath), api.listWorktrees(projectPath)])
      .then(([info, list]) => {
        if (!cancelled) setLoaded({ projectPath, git: info, worktrees: list });
      })
      .catch(() => {
        if (!cancelled) setLoaded({ projectPath, git: { isRepo: false }, worktrees: [] });
      });
    return () => { cancelled = true; };
  }, [projectPath]);

  const git = projectPath && loaded?.projectPath === projectPath ? loaded.git : null;
  const worktrees = useMemo(
    () => (projectPath && loaded?.projectPath === projectPath ? loaded.worktrees : []),
    [projectPath, loaded]
  );
  const checkouts = worktrees.filter((w) => !w.bare && !w.prunable);
  const isRepo = Boolean(git?.isRepo);
  const prBranch = usePullRequestBranch(isRepo ? options?.pullRequest : undefined);

  const selection = resolveWorktreeSelection({
    isRepo,
    mainPath: git?.root,
    projectPath,
    checkouts,
    preferredPath,
    ticket: options?.ticket,
    pullRequest: options?.pullRequest,
    prBranch,
    taskCwds: options?.relatedCwds,
    manual
  });

  const basename = (p: string) => p.replace(/\/+$/, '').split('/').pop() || p;

  const refreshWorktrees = (projectCwd: string) => {
    api.listWorktrees(projectCwd)
      .then((list) => {
        if (projectPath) {
          setLoaded((prev) =>
            prev && prev.projectPath === projectPath
              ? { ...prev, worktrees: list }
              : { projectPath, git: git || { isRepo: true }, worktrees: list }
          );
        }
      })
      .catch(() => { /* keep the list we have */ });
  };

  return {
    git,
    checkouts,
    target: selection.target,
    setTarget: (path: string) =>
      setManual({ scopeKey: selection.scopeKey, createNew: false, target: path }),
    createNew: selection.createNew,
    setCreateNew: (on: boolean) =>
      setManual({ scopeKey: selection.scopeKey, createNew: on, target: selection.target }),
    autoMode: selection.autoMode,
    matchedWorktree: selection.matchedWorktree,
    prBranch,

    async resolveCwd(text, taskId, overrides) {
      const projectCwd = projectPath || fallbackCwd;

      if (overrides?.forceReuseForTicket && isRepo) {
        const ticket = ticketInText(text);
        const pr = pullRequestIn(undefined, text);
        if (ticket || pr) {
          const matched = findMatchingWorktree(checkouts, {
            ticket,
            mainPath: git?.root,
            taskCwds: options?.relatedCwds
          });
          if (matched && !pr) {
            return { cwd: matched.path, worktreeName: basename(matched.path), existing: true };
          }
          const created = await api.createWorktree(projectCwd, text, taskId, true);
          setManual(null);
          refreshWorktrees(projectCwd);
          return { cwd: created.path, worktreeName: created.name, existing: created.existing };
        }
      }

      if (!selection.createNew || !isRepo) {
        const matchedExisting =
          selection.autoMode === 'existing'
          || (selection.matchedWorktree && selection.target === selection.matchedWorktree.path);
        return {
          cwd: selection.target || projectCwd,
          ...(matchedExisting && selection.target ? { worktreeName: basename(selection.target), existing: true } : {})
        };
      }

      const created = await api.createWorktree(projectCwd, text, taskId, selection.autoMode === 'new');
      setManual(null);
      // Offer the fresh checkout in the picker without waiting on a project switch.
      refreshWorktrees(projectCwd);
      return { cwd: created.path, worktreeName: created.name, existing: created.existing };
    }
  };
}
