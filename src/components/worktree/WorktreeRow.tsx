import React, { useState } from 'react';
import { Checkbox, Tooltip } from '@mantine/core';
import { AlertTriangle, Check, Folder, GitBranch, Trash2 } from 'lucide-react';
import { WorktreeItem } from '../../../shared/git/worktreeCleanup';
import { relativeTime } from '../../../shared/format';
import { Button, Chip, Surface } from '../ui';

/**
 * One worktree in the cleanup drawer: its repo, branch, git safety state, the
 * tasks that point at it, and inline-confirmed removal controls.
 */

interface WorktreeRowProps {
  item: WorktreeItem;
  selected: boolean;
  removing: boolean;
  onToggle: (path: string) => void;
  onRemove: (item: WorktreeItem, force?: boolean) => void;
  onOpenTask: (taskId: string) => void;
}

function usageTone(item: WorktreeItem): 'run' | 'wait' | 'accent' | 'neutral' {
  if (item.usage === 'running') return 'accent';
  if (item.usage === 'active') return 'wait';
  if (item.usage === 'finished') return 'run';
  return 'neutral';
}

export const WorktreeRow: React.FC<WorktreeRowProps> = ({
  item,
  selected,
  removing,
  onToggle,
  onRemove,
  onOpenTask
}) => {
  const [confirming, setConfirming] = useState(false);
  const isRunning = item.usage === 'running';

  return (
    <Surface level="s2" border="default" radius="lg" className="p-3 flex flex-col gap-2">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          <div className="pt-0.5 shrink-0">
            <Checkbox
              size="xs"
              checked={selected}
              disabled={isRunning || removing}
              onChange={() => onToggle(item.path)}
              aria-label={`Select worktree ${item.name}`}
            />
          </div>

          <div className="flex flex-col gap-1.5 min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap min-w-0">
              <span className="font-mono text-[13px] font-semibold text-ink truncate" title={item.name}>
                {item.name}
              </span>
              <Chip className="font-mono shrink-0">
                <GitBranch className="w-2.5 h-2.5 inline mr-1 opacity-70" />
                {item.branch || (item.detached ? 'detached' : 'no branch')}
              </Chip>
              <Chip tone={usageTone(item)} className="shrink-0">
                {item.reason}
              </Chip>
              {!item.inCentralDir && (
                <Tooltip label="Legacy checkout inside or beside the source repository" withArrow>
                  <Chip tone="wait" className="shrink-0">in repo</Chip>
                </Tooltip>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap text-[11px] font-mono text-ink-3">
              <span className="inline-flex items-center gap-1 truncate">
                <Folder className="w-3 h-3 opacity-60 shrink-0" />
                {item.projectName}
              </span>

              {item.safeToClean ? (
                <Chip tone="run">
                  <Check className="w-2.5 h-2.5 inline mr-0.5" />
                  clean
                </Chip>
              ) : (
                <>
                  {item.dirty && (
                    <Chip tone="wait">
                      <AlertTriangle className="w-2.5 h-2.5 inline mr-0.5" />
                      {item.dirtyFilesCount} uncommitted
                    </Chip>
                  )}
                  {item.unpushedCount > 0 && !item.allLinkedPrsMerged && (
                    <Chip tone="wait">
                      <AlertTriangle className="w-2.5 h-2.5 inline mr-0.5" />
                      {item.unpushedCount} unpushed
                    </Chip>
                  )}
                </>
              )}

              {item.mergedIntoBase && !item.prunable && (
                <Chip tone="run">merged</Chip>
              )}

              {item.lastModifiedAt && (
                <span className="text-ink-4 shrink-0">{relativeTime(item.lastModifiedAt)}</span>
              )}
            </div>

            {item.tasks.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                {item.tasks.map((t) =>
                  t.archived ? (
                    <span
                      key={t.id}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-surface border border-hairline text-[11px] text-ink-3 font-mono"
                      title={t.title}
                    >
                      {t.id} · Archived{t.ticketRef ? ` · ${t.ticketRef}` : ''}
                    </span>
                  ) : (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => onOpenTask(t.id)}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-surface hover:bg-s3h border border-line text-[11px] text-ink-2 font-mono cursor-pointer transition-colors"
                      title={`Open ${t.id}: ${t.title}`}
                    >
                      <span className="font-semibold text-ink">{t.id}</span>
                      <span>· {t.columnTitle}</span>
                      {t.ticketRef && <span className="text-acc-fg">· {t.ticketRef}</span>}
                    </button>
                  )
                )}
              </div>
            )}

            <div className="font-mono text-[10.5px] text-ink-4 truncate" title={item.path}>
              {item.path}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isRunning ? (
            <span className="text-[11px] font-mono text-ink-4 px-2">In use</span>
          ) : confirming ? (
            <>
              <Button
                size="xs"
                variant="danger"
                loading={removing}
                className="!bg-err-bg !border-err-bd !text-err-fg"
                onClick={() => {
                  setConfirming(false);
                  onRemove(item, item.dirty || item.unpushedCount > 0);
                }}
              >
                {item.dirty ? `Force remove (${item.dirtyFilesCount})` : 'Confirm remove'}
              </Button>
              <Button size="xs" variant="ghost" disabled={removing} onClick={() => setConfirming(false)}>
                Cancel
              </Button>
            </>
          ) : (
            <Tooltip
              label={
                item.prunable
                  ? 'Prune stale git worktree record'
                  : item.dirty
                    ? 'Worktree has uncommitted changes — click to confirm force remove'
                    : 'Remove worktree'
              }
              withArrow
            >
              <Button
                size="xs"
                variant={item.dirty ? 'danger' : 'secondary'}
                loading={removing}
                aria-label={`Remove worktree ${item.name}`}
                onClick={() => {
                  if (item.safeToClean && !item.dirty) {
                    onRemove(item, false);
                  } else {
                    setConfirming(true);
                  }
                }}
                leftSection={<Trash2 className="w-3 h-3" />}
              >
                {item.prunable ? 'Prune' : 'Remove'}
              </Button>
            </Tooltip>
          )}
        </div>
      </div>
    </Surface>
  );
};
