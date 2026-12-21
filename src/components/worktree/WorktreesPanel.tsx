import React, { useMemo, useState } from 'react';
import { Checkbox, Drawer, Loader, ScrollArea, Tooltip } from '@mantine/core';
import { AlertTriangle, CheckCheck, FolderCog, GitBranch, RefreshCw, Trash2 } from 'lucide-react';
import {
  WorktreeFilterTab,
  filterWorktreeItems,
  summarizeWorktrees
} from '../../../shared/git/worktreeCleanup';
import { Banner, Button, Chip, EmptyState, PaneToolbar, SearchInput, SegmentedControl } from '../ui';
import { WorktreeRow } from './WorktreeRow';
import { useWorktreeInventory } from './useWorktreeInventory';

/**
 * Drawer for inspecting and cleaning unused git worktrees across board projects.
 *
 * Groups worktrees by whether their tasks are finished/archived/merged or still
 * active, highlights dirty or unpushed checkouts before deleting, and surfaces
 * the central worktrees folder configured in Settings.
 */

interface WorktreesPanelProps {
  opened: boolean;
  onClose: () => void;
  onSelectTask: (taskId: string) => void;
  onOpenSettings: () => void;
}

const DRAWER_STYLES = {
  content: { backgroundColor: 'var(--glass-pane)', color: 'rgb(var(--c-ink))' },
  header: { backgroundColor: 'rgb(var(--c-surface))', borderBottom: '1px solid rgb(var(--c-line))' },
  body: { padding: 0, height: 'calc(100vh - 60px)', display: 'flex', flexDirection: 'column' }
} as const;

export const WorktreesPanel: React.FC<WorktreesPanelProps> = ({
  opened,
  onClose,
  onSelectTask,
  onOpenSettings
}) => {
  const wt = useWorktreeInventory(opened);
  const [tab, setTab] = useState<WorktreeFilterTab | null>(null);
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [confirmBatch, setConfirmBatch] = useState(false);

  const items = useMemo(() => wt.inventory?.items || [], [wt.inventory]);
  const summary = useMemo(() => summarizeWorktrees(items), [items]);
  const activeTab: WorktreeFilterTab = tab ?? (summary.cleanable > 0 ? 'cleanable' : 'all');

  const projectFilters = useMemo(() => {
    const counts = new Map<string, { id: string; name: string; count: number }>();
    for (const item of items) {
      const existing = counts.get(item.projectId);
      if (existing) existing.count += 1;
      else counts.set(item.projectId, { id: item.projectId, name: item.projectName, count: 1 });
    }
    return [...counts.values()].sort((a, b) => b.count - a.count);
  }, [items]);

  const activeProject =
    projectFilter === 'all' || projectFilters.some((p) => p.id === projectFilter)
      ? projectFilter
      : 'all';

  const filtered = useMemo(
    () => filterWorktreeItems(items, { tab: activeTab, projectId: activeProject, query }),
    [items, activeTab, activeProject, query]
  );

  const selectedItems = useMemo(
    () => items.filter((item) => wt.selected.has(item.path)),
    [items, wt.selected]
  );
  const selectedDirtyCount = selectedItems.filter((i) => i.dirty).length;
  const selectedUnpushedCount = selectedItems.filter((i) => i.unpushedCount > 0 && !i.allLinkedPrsMerged).length;
  const cleanSafeInView = useMemo(
    () => filtered.filter((i) => i.cleanable && i.safeToClean),
    [filtered]
  );
  const anyRemoving = wt.removing.size > 0;

  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      position="right"
      size="min(800px, 95vw)"
      title={
        <div className="flex items-center gap-2">
          <GitBranch className="w-4 h-4 text-accent" />
          <span className="text-[14px] font-semibold text-ink">Worktrees</span>
          {summary.total > 0 && <Chip className="font-mono">{summary.total}</Chip>}
          {summary.cleanable > 0 && <Chip tone="run">{summary.cleanable} unused</Chip>}
          {wt.loading && <Loader size="xs" color="gray" />}
        </div>
      }
      styles={DRAWER_STYLES}
    >
      {wt.inventory && (
        <div className="flex items-center justify-between gap-2 px-3.5 py-2 border-b border-hairline bg-surface/60 shrink-0 text-[11.5px]">
          <div className="flex items-center gap-1.5 min-w-0 text-ink-3">
            <span className="shrink-0">New worktrees:</span>
            <code className="font-mono text-ink-2 truncate" title={wt.inventory.worktreesDir}>
              {wt.inventory.worktreesDir}
            </code>
          </div>
          <Button
            size="xs"
            variant="ghost"
            onClick={onOpenSettings}
            leftSection={<FolderCog className="w-3 h-3" />}
            className="shrink-0"
          >
            Change…
          </Button>
        </div>
      )}

      <PaneToolbar
        left={
          <SegmentedControl<WorktreeFilterTab>
            size="sm"
            value={activeTab}
            onChange={(next) => {
              setTab(next);
              setConfirmBatch(false);
            }}
            options={[
              { value: 'cleanable', label: 'Unused / finished', count: summary.cleanable },
              { value: 'all', label: 'All', count: summary.total },
              { value: 'active', label: 'Active', count: summary.active + summary.running }
            ]}
          />
        }
        right={
          <div className="flex items-center gap-1.5">
            <SearchInput
              value={query}
              onChange={setQuery}
              placeholder="Filter worktrees…"
              containerClassName="w-52 max-w-full"
            />
            <Tooltip label="Re-scan worktrees" withArrow>
              <button
                type="button"
                className="icon-btn"
                onClick={wt.reload}
                aria-label="Refresh worktrees"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
          </div>
        }
      />

      {projectFilters.length > 1 && (
        <div className="flex items-center gap-1.5 flex-wrap px-3.5 py-2 border-b border-hairline bg-surface/50 shrink-0">
          <button
            type="button"
            onClick={() => setProjectFilter('all')}
            className={`h-6 px-2.5 rounded-full text-[11.5px] font-medium border cursor-pointer transition-colors ${
              activeProject === 'all'
                ? 'bg-acc-bg border-acc-bd text-acc-fg'
                : 'bg-surface border-line text-ink-3 hover:text-ink'
            }`}
          >
            All <span className="font-mono opacity-75 ml-0.5">{items.length}</span>
          </button>
          {projectFilters.map((proj) => (
            <button
              key={proj.id}
              type="button"
              onClick={() => setProjectFilter(proj.id)}
              className={`h-6 px-2.5 rounded-full text-[11.5px] font-medium border cursor-pointer transition-colors ${
                activeProject === proj.id
                  ? 'bg-acc-bg border-acc-bd text-acc-fg'
                  : 'bg-surface border-line text-ink-3 hover:text-ink'
              }`}
            >
              {proj.name} <span className="font-mono opacity-75 ml-0.5">{proj.count}</span>
            </button>
          ))}
        </div>
      )}

      <ScrollArea className="flex-1" type="auto">
        <div className="flex flex-col gap-2.5 p-3.5">
          {wt.error && (
            <Banner tone="err" icon={<AlertTriangle className="w-4 h-4" />}>
              {wt.error}
            </Banner>
          )}

          {!wt.error && filtered.length === 0 && (
            <EmptyState
              icon={<GitBranch className="w-4 h-4" />}
              title={
                wt.loading
                  ? 'Scanning worktrees…'
                  : query.trim()
                    ? 'No matching worktrees'
                    : activeTab === 'cleanable'
                      ? 'No unused worktrees to clean'
                      : 'No linked worktrees found'
              }
              description={
                query.trim()
                  ? `No worktree matches "${query}".`
                  : activeTab === 'cleanable'
                    ? 'Linked worktrees on archived, merged, or completed tasks will appear here.'
                    : 'Only extra git worktrees are listed here — main project checkouts are never removed.'
              }
            />
          )}

          {filtered.map((item) => (
            <WorktreeRow
              key={item.path}
              item={item}
              selected={wt.selected.has(item.path)}
              removing={wt.removing.has(item.path)}
              onToggle={(p) => {
                setConfirmBatch(false);
                wt.toggleSelect(p);
              }}
              onRemove={(target, force) => void wt.removeOne(target, force)}
              onOpenTask={(taskId) => {
                onClose();
                onSelectTask(taskId);
              }}
            />
          ))}
        </div>
      </ScrollArea>

      {items.length > 0 && (
        <div className="flex items-center justify-between gap-2 flex-wrap px-3.5 py-2.5 border-t border-line bg-surface shrink-0">
          <div className="flex items-center gap-2 flex-wrap">
            {cleanSafeInView.length > 0 && (
              <Button
                size="xs"
                variant="secondary"
                disabled={anyRemoving}
                onClick={() => {
                  setConfirmBatch(false);
                  wt.selectClean(cleanSafeInView);
                }}
                leftSection={<CheckCheck className="w-3 h-3" />}
              >
                Select clean ({cleanSafeInView.length})
              </Button>
            )}
            {wt.selected.size > 0 && (
              <Button
                size="xs"
                variant="ghost"
                disabled={anyRemoving}
                onClick={() => {
                  setConfirmBatch(false);
                  wt.clearSelection();
                }}
              >
                Clear ({wt.selected.size})
              </Button>
            )}
            <Checkbox
              size="xs"
              checked={wt.deleteBranches}
              onChange={(e) => wt.setDeleteBranches(e.currentTarget.checked)}
              label="Delete local branches"
              classNames={{ label: 'text-[12px] text-ink-2' }}
            />
          </div>

          <div className="flex items-center gap-1.5">
            {confirmBatch ? (
              <>
                <span className="text-[11.5px] text-wait-fg mr-1">
                  {selectedDirtyCount > 0
                    ? `Discard uncommitted changes in ${selectedDirtyCount} dirty?`
                    : selectedUnpushedCount > 0
                      ? `${selectedUnpushedCount} have unpushed commits — force remove?`
                      : `Remove ${selectedItems.length} worktrees?`}
                </span>
                <Button
                  size="xs"
                  variant="danger"
                  loading={anyRemoving}
                  className="!bg-err-bg !border-err-bd !text-err-fg"
                  onClick={() => {
                    setConfirmBatch(false);
                    void wt.removeSelected(selectedItems, selectedDirtyCount > 0 || selectedUnpushedCount > 0);
                  }}
                >
                  Confirm
                </Button>
                <Button size="xs" variant="ghost" disabled={anyRemoving} onClick={() => setConfirmBatch(false)}>
                  Cancel
                </Button>
              </>
            ) : (
              <Button
                size="xs"
                variant="danger"
                disabled={selectedItems.length === 0 || anyRemoving}
                loading={anyRemoving}
                leftSection={<Trash2 className="w-3 h-3" />}
                onClick={() => {
                  if (selectedDirtyCount > 0 || selectedUnpushedCount > 0 || selectedItems.length > 1) {
                    setConfirmBatch(true);
                  } else {
                    void wt.removeSelected(selectedItems, false);
                  }
                }}
              >
                Remove {selectedItems.length > 0 ? `${selectedItems.length} selected` : 'selected'}
              </Button>
            )}
          </div>
        </div>
      )}

      <span className="sr-only" aria-live="polite">
        {wt.statusMessage}
      </span>
    </Drawer>
  );
};
