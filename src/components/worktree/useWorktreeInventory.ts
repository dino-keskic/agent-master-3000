import { useCallback, useEffect, useState } from 'react';
import {
  WorktreeInventory,
  WorktreeItem,
  WorktreeRemoveResult,
  defaultSelectedWorktrees
} from '../../../shared/git/worktreeCleanup';
import { api } from '../../api';
import { notifySuccess, reportError } from '../../app/notify';

/**
 * Loads the board's linked worktrees when the Worktrees drawer opens, tracks
 * selection and branch-deletion preferences, and executes safe/forced removals.
 */
export interface WorktreeInventoryState {
  inventory: WorktreeInventory | null;
  loading: boolean;
  error: string | null;
  removing: Set<string>;
  selected: Set<string>;
  deleteBranches: boolean;
  statusMessage: string;
  reload: () => void;
  toggleSelect: (path: string) => void;
  selectClean: (items: WorktreeItem[]) => void;
  clearSelection: () => void;
  setDeleteBranches: (on: boolean) => void;
  removeOne: (item: WorktreeItem, force?: boolean) => Promise<void>;
  removeSelected: (items: WorktreeItem[], force?: boolean) => Promise<void>;
}

export function useWorktreeInventory(opened: boolean): WorktreeInventoryState {
  const [inventory, setInventory] = useState<WorktreeInventory | null>(null);
  const [loadedKey, setLoadedKey] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Set<string>>(() => new Set());
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [deleteBranches, setDeleteBranches] = useState(true);
  const [statusMessage, setStatusMessage] = useState('');
  const [revision, setRevision] = useState(0);

  const reload = useCallback(() => setRevision((r) => r + 1), []);
  const requestKey = opened ? `open:${revision}` : '';

  useEffect(() => {
    if (!opened) return;
    let cancelled = false;
    api.worktreeInventory()
      .then((data) => {
        if (cancelled) return;
        setError(null);
        setInventory(data);
        setLoadedKey(requestKey);
        setSelected((prev) => {
          if (revision > 0 && prev.size > 0) {
            const valid = new Set(data.items.filter((item) => item.usage !== 'running').map((item) => item.path));
            return new Set([...prev].filter((p) => valid.has(p)));
          }
          return new Set(defaultSelectedWorktrees(data.items));
        });
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to inspect worktrees');
        setLoadedKey(requestKey);
      });
    return () => { cancelled = true; };
  }, [opened, revision, requestKey]);

  const loading = opened && loadedKey !== requestKey;

  const runRemoval = useCallback(
    async (targets: WorktreeItem[], force: boolean) => {
      if (targets.length === 0) return;
      const paths = targets.map((t) => t.path);
      setRemoving((prev) => new Set([...prev, ...paths]));
      try {
        const { results } = await api.removeWorktrees(
          targets.map((item) => ({
            repoRoot: item.repoRoot,
            path: item.path,
            branch: item.branch,
            prunable: item.prunable,
            force,
            deleteBranch: deleteBranches,
            forceBranch: force
          }))
        );

        const succeeded = results.filter((r) => r.ok);
        const failed = results.filter((r) => !r.ok);
        const branchesRemoved = succeeded.filter((r) => r.branchDeleted).length;

        if (succeeded.length > 0) {
          const branchText = branchesRemoved > 0 ? ` (${branchesRemoved} local ${branchesRemoved === 1 ? 'branch' : 'branches'} deleted)` : '';
          const msg = `Removed ${succeeded.length} ${succeeded.length === 1 ? 'worktree' : 'worktrees'}${branchText}`;
          notifySuccess('Worktrees cleaned', msg);
          setStatusMessage(msg);
          const removedSet = new Set(succeeded.map((r) => r.path));
          setSelected((prev) => new Set([...prev].filter((p) => !removedSet.has(p))));
        }

        if (failed.length > 0) {
          const firstErr = failed[0]?.error || 'Could not remove worktree';
          reportError(
            failed.length === 1 ? 'Could not remove worktree' : `${failed.length} worktrees could not be removed`,
            new Error(firstErr)
          );
          setStatusMessage(firstErr);
        }

        reload();
      } catch (err) {
        reportError('Failed to remove worktrees', err);
      } finally {
        setRemoving((prev) => {
          const next = new Set(prev);
          for (const p of paths) next.delete(p);
          return next;
        });
      }
    },
    [deleteBranches, reload]
  );

  return {
    inventory,
    loading,
    error,
    removing,
    selected,
    deleteBranches,
    statusMessage,
    reload,
    toggleSelect(path: string) {
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(path)) next.delete(path);
        else next.add(path);
        return next;
      });
    },
    selectClean(items: WorktreeItem[]) {
      setSelected(new Set(items.filter((i) => i.cleanable && i.safeToClean).map((i) => i.path)));
    },
    clearSelection() {
      setSelected(new Set());
    },
    setDeleteBranches,
    removeOne: (item, force = false) => runRemoval([item], force),
    removeSelected: (items, force = false) => runRemoval(items, force)
  };
}

export type { WorktreeRemoveResult };
