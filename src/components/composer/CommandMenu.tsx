import React, { useEffect, useRef } from 'react';
import { Loader } from '@mantine/core';
import { CornerDownLeft, FileCode, GitPullRequest, Sparkles, Terminal, Ticket } from 'lucide-react';
import { ComposerMenuEntry, isMenuEntryDisabled } from '../../../shared/composer/menu';
import { Chip, Surface } from '../ui';

function sectionOf(entry: ComposerMenuEntry): string {
  if (entry.kind === 'command') return entry.command.kind === 'skill' ? 'Skills' : 'Commands';
  if (entry.kind === 'file') return 'Files';
  return entry.mention.kind === 'jira' ? 'Jira' : 'GitHub';
}

function iconFor(entry: ComposerMenuEntry): React.ReactNode {
  if (entry.kind === 'command') {
    return entry.command.kind === 'skill' ? (
      <Sparkles className="w-3.5 h-3.5 text-wait-fg shrink-0 mt-0.5" />
    ) : (
      <Terminal className="w-3.5 h-3.5 text-accent shrink-0 mt-0.5" />
    );
  }
  if (entry.kind === 'file') return <FileCode className="w-3.5 h-3.5 text-acc-fg shrink-0 mt-0.5" />;
  return entry.mention.kind === 'jira' ? (
    <Ticket className="w-3.5 h-3.5 text-accent shrink-0 mt-0.5" />
  ) : (
    <GitPullRequest className="w-3.5 h-3.5 text-run-fg shrink-0 mt-0.5" />
  );
}

function titleOf(entry: ComposerMenuEntry): string {
  if (entry.kind === 'command') return `/${entry.command.label}`;
  if (entry.kind === 'file') return entry.file.name;
  return entry.mention.id;
}

function subtitleOf(entry: ComposerMenuEntry): string {
  if (entry.kind === 'command') return entry.command.description;
  if (entry.kind === 'file') return entry.file.path;
  return entry.mention.title;
}

/** The right-hand hint: where a command came from, or what state an item is in. */
function hintOf(entry: ComposerMenuEntry): string | undefined {
  if (entry.kind === 'command') return entry.command.source === 'board' ? undefined : entry.command.source;
  if (entry.kind === 'file') return undefined;
  return entry.mention.status;
}

interface CommandMenuProps {
  entries: ComposerMenuEntry[];
  active: number;
  listboxId?: string;
  /** True while the search behind the current query is in flight. */
  loading?: boolean;
  error?: string;
  /** Shown when nothing matched, so the two triggers explain themselves. */
  emptyHint?: string;
  onHover: (index: number) => void;
  onPick: (entry: ComposerMenuEntry) => void;
  placement?: 'above' | 'below';
}

/**
 * The menu behind both triggers. `/` fills it with commands and skills, `@`
 * with files, tickets and PRs — the sections are the same component either way
 * so the two never drift apart.
 */
export const CommandMenu: React.FC<CommandMenuProps> = ({
  entries,
  active,
  listboxId,
  loading,
  error,
  emptyHint,
  onHover,
  onPick,
  placement = 'above'
}) => {
  const activeRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const suppressHoverRef = useRef(false);

  useEffect(() => {
    if (active < 0 || !activeRef.current) return;
    const list = listRef.current;
    const before = list?.scrollTop;
    activeRef.current.scrollIntoView({ block: 'nearest' });
    // Suppress hover events fired by keyboard scrolling shifting rows under a
    // stationary pointer until the user actually moves the mouse.
    if (list && list.scrollTop !== before) {
      suppressHoverRef.current = true;
    }
  }, [active, entries.length]);

  const headers = entries.map((entry, index) => {
    const section = sectionOf(entry);
    return index > 0 && sectionOf(entries[index - 1]!) === section ? null : section;
  });

  return (
    <Surface
      level="s1"
      variant="panel"
      border="default"
      radius="lg"
      className={`absolute left-0 right-0 z-50 overflow-hidden ${
        placement === 'below' ? 'top-full mt-1.5' : 'bottom-full mb-1.5'
      }`}
    >
      <div
        ref={listRef}
        id={listboxId}
        role="listbox"
        aria-label="Composer suggestions"
        className="max-h-[min(18rem,45vh)] overflow-y-auto scroll-pt-8 scroll-pb-1"
      >
        <div className="flex flex-col">
          {entries.length === 0 && !loading && !error && (
            <span className="font-mono text-[12px] text-ink-3 px-3 py-2.5">
              {emptyHint || 'Nothing matches'}
            </span>
          )}
          {entries.map((entry, index) => {
            const header = headers[index];
            const disabled = isMenuEntryDisabled(entry);
            const isActive = !disabled && index === active;
            const hint = hintOf(entry);
            return (
              <React.Fragment key={entry.id}>
                {header && (
                  <span className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-ink-3 px-3 pt-2 pb-1 sticky top-0 bg-surface z-10 border-b border-hairline">
                    {header}
                  </span>
                )}
                <button
                  ref={isActive ? activeRef : undefined}
                  id={listboxId ? `${listboxId}-option-${index}` : undefined}
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  aria-disabled={disabled || undefined}
                  data-active={isActive ? 'true' : undefined}
                  disabled={disabled}
                  className={`flex items-start gap-2.5 w-full text-left px-3 py-2 border-0 transition-colors ${
                    disabled
                      ? 'bg-transparent opacity-50 cursor-default'
                      : isActive
                        ? 'bg-acc-bg cursor-pointer shadow-[inset_2px_0_0_rgb(var(--c-accent)),inset_0_0_0_1px_var(--acc-bd)]'
                        : 'bg-transparent cursor-pointer hover:bg-s3h'
                  }`}
                  onMouseMove={(e) => {
                    if (disabled) return;
                    const prev = lastPointerRef.current;
                    if (prev && prev.x === e.clientX && prev.y === e.clientY) return;
                    lastPointerRef.current = { x: e.clientX, y: e.clientY };
                    if (suppressHoverRef.current && !prev) {
                      suppressHoverRef.current = false;
                      return;
                    }
                    suppressHoverRef.current = false;
                    if (index !== active) onHover(index);
                  }}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    if (!disabled) onPick(entry);
                  }}
                >
                  {iconFor(entry)}
                  <div className="flex flex-col min-w-0 flex-1">
                    <span className="font-mono text-[12px] font-semibold text-ink truncate">
                      {titleOf(entry)}
                    </span>
                    <span className="text-[12px] text-ink-2 truncate">
                      {subtitleOf(entry)}
                    </span>
                  </div>
                  {hint && (
                    <Chip className="font-mono shrink-0 mt-0.5">{hint}</Chip>
                  )}
                  {isActive && <CornerDownLeft className="w-3.5 h-3.5 shrink-0 text-acc-fg mt-0.5" aria-hidden />}
                </button>
              </React.Fragment>
            );
          })}
          {loading && (
            <span className="font-mono text-[12px] text-ink-3 px-3 py-2 flex items-center gap-2">
              <Loader size={10} color="gray" />
              Searching…
            </span>
          )}
          {error && (
            <span className="font-mono text-[12px] px-3 py-2 text-wait-fg">
              {error}
            </span>
          )}
        </div>
      </div>
      {entries.length > 0 && (
        <div className="hidden sm:flex items-center gap-3 px-3 py-1.5 border-t border-hairline bg-surface-2 text-[11px] text-ink-3 select-none">
          <span className="inline-flex items-center gap-1"><span className="kbd">↑</span><span className="kbd">↓</span> navigate</span>
          <span className="inline-flex items-center gap-1"><span className="kbd">↵</span><span className="kbd">Tab</span> select</span>
          <span className="ml-auto inline-flex items-center gap-1"><span className="kbd">esc</span> close</span>
        </div>
      )}
    </Surface>
  );
};
