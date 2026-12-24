import React from 'react';
import { Tooltip } from '@mantine/core';
import { AudioLines, Bell, BellOff, Bot, Glasses, Plus, Search, X } from 'lucide-react';
import { TaskRunState } from '../../../shared/types';
import { BoardLoadPhase, connectionLabel } from '../../../shared/board/load';
import { ProjectFilterChip } from '../../../shared/board/projectFilter';
import { attentionLabel } from '../../../shared/attention/attention';
import { formatUsd } from '../../../shared/sessions/cost';
import { Severity } from '../../../shared/setup/report';
import { VOICE_SHORTCUT_LABEL } from '../../../shared/voice/voiceShortcut';
import { VoicePhase } from '../../voice/useVoiceConversation';
import { LogoMark } from '../brand/LogoMark';
import { BoardMenu } from './BoardMenu';
import { ViewMenu, ViewToggle } from './ViewMenu';
import './topbar.css';

/**
 * The top bar: one row, built around one field.
 *
 * The field is the way into everything — finding a task, running a command,
 * or writing a new one — so it sits in the middle and takes the width. Left of
 * it is what the board is showing; right of it is what wants you, the manager,
 * what the week has cost, and a menu for the rest.
 */

interface HeaderProps {
  /** Where the board is between a first connect and a live feed. */
  connection: BoardLoadPhase;

  chips: ProjectFilterChip[];
  taskCount: number;
  onToggleProject: (id: string) => void;
  onClearProjects: () => void;
  updatedToday: ViewToggle;
  changedFiles: ViewToggle;
  onToggleUpdatedToday: () => void;
  onToggleChangedFiles: () => void;

  /** Raises the command palette — the same thing ⌘K does. */
  onOpenPalette: () => void;
  /** Opens the sheet a new task is written in. */
  onNewTask: () => void;

  /** How many things are waiting on the operator: the strip's length. */
  attentionCount: number;
  /** Set when desktop alerts are switched on but cannot reach this browser. */
  desktopAlertWarning?: string;
  unreadNotificationCount: number;
  onOpenNotifications: () => void;

  /** What the manager is doing; absent until it has been started. */
  managerState?: TaskRunState;
  onOpenManager: () => void;

  /** Local hands-free voice conversation toggle. */
  voiceActive: boolean;
  voicePhase: VoicePhase;
  voiceShortcutHint?: string;
  onToggleVoice: () => void;
  onEnterVr: () => void;

  /** This week's board-wide spend, once it has been read. */
  weekSpend?: number;
  spendReady?: boolean;
  onOpenSpend: () => void;

  openCommentsCount: number;
  setupSeverity: Severity;
  onOpenComments: () => void;
  onOpenTools: () => void;
  onOpenAgents: () => void;
  onOpenSkills: () => void;
  onOpenColumnEditor: () => void;
  onOpenArchive: () => void;
  onOpenWorktrees: () => void;
  onOpenSessionImport: () => void;
  onOpenSettings: () => void;
}

function managerTooltip(state: TaskRunState | undefined): string {
  if (!state) return 'Start a manager: one conversation that keeps track of every task for you';
  if (state === 'awaiting_input') return 'The manager is waiting for you';
  if (state === 'error') return 'The manager hit an error';
  if (state === 'running') return 'The manager is looking at the board';
  return 'Talk to the manager about the board';
}

export const Header: React.FC<HeaderProps> = (props) => {
  const { connection, managerState, attentionCount, desktopAlertWarning, unreadNotificationCount } = props;
  const live = connection === 'ready';
  const managerAlert = managerState === 'awaiting_input' || managerState === 'error';
  const narrowed =
    props.chips.some((chip) => chip.selected) ||
    props.updatedToday.selected ||
    props.changedFiles.selected;

  const clearAllFilters = () => {
    props.onClearProjects();
    if (props.updatedToday.selected) props.onToggleUpdatedToday();
    if (props.changedFiles.selected) props.onToggleChangedFiles();
  };

  return (
    <header className="glass-chrome topbar sticky top-3 z-40 mx-3 mt-3 rounded-[20px]">
      <div className="topbar-side">
        <Tooltip label={`Agent Master 3000 · ${connectionLabel(connection)}`} withArrow>
          <span className="relative inline-flex shrink-0" aria-label={connectionLabel(connection)}>
            <LogoMark size={26} />
            <span className={`topbar-dot ${live ? 'bg-ok' : 'bg-err'}`} aria-hidden />
          </span>
        </Tooltip>
        <ViewMenu
          chips={props.chips}
          total={props.taskCount}
          onToggle={props.onToggleProject}
          onClear={props.onClearProjects}
          updatedToday={props.updatedToday}
          changedFiles={props.changedFiles}
          onToggleUpdatedToday={props.onToggleUpdatedToday}
          onToggleChangedFiles={props.onToggleChangedFiles}
        />
        {narrowed && (
          <Tooltip label="Clear active view filters" withArrow>
            <button
              type="button"
              className="icon-btn w-7 h-7"
              onClick={clearAllFilters}
              aria-label="Clear active view filters"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
        )}
      </div>

      <div className="topbar-field">
        <button
          type="button"
          className="omnibox"
          onClick={props.onOpenPalette}
          aria-label="Search the board, run a command, or describe a new task"
        >
          <Search className="w-4 h-4 shrink-0" />
          <span className="truncate hidden sm:inline">Search, run a command, or describe a new task</span>
          <span className="truncate sm:hidden">Search or new task…</span>
          <span className="kbd ml-auto hidden sm:inline-flex">⌘K</span>
        </button>
        <Tooltip label="Write a new task with a project, worktree and attachments (N)" withArrow>
          <button type="button" className="omnibox-new" onClick={props.onNewTask} aria-label="New task">
            <Plus className="w-4 h-4 shrink-0" />
            <span className="topbar-wide">New</span>
            <span className="kbd topbar-wide !bg-white/20 !border-white/25 !text-white">N</span>
          </button>
        </Tooltip>
      </div>

      <div className="topbar-side justify-end">
        {attentionCount > 0 || desktopAlertWarning ? (
          <Tooltip label={desktopAlertWarning || 'Waiting on you — listed above the columns'} withArrow>
            <button type="button" className="hdr-btn is-alert" onClick={props.onOpenNotifications}>
              {desktopAlertWarning && <BellOff className="w-3.5 h-3.5" />}
              {attentionLabel(attentionCount) || 'Alerts off'}
            </button>
          </Tooltip>
        ) : unreadNotificationCount > 0 ? (
          <Tooltip label={`${unreadNotificationCount} unread notification${unreadNotificationCount === 1 ? '' : 's'}`} withArrow>
            <button type="button" className="hdr-btn" onClick={props.onOpenNotifications}>
              <Bell className="w-3.5 h-3.5 text-acc-fg" />
              <span className="bubble">{unreadNotificationCount}</span>
            </button>
          </Tooltip>
        ) : (
          <Tooltip label="Notifications & background runs" withArrow>
            <button
              type="button"
              className="hdr-btn is-icon"
              aria-label="Notifications"
              onClick={props.onOpenNotifications}
            >
              <Bell className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
        )}
        <Tooltip label={managerTooltip(managerState)} withArrow>
          <button type="button" className={`hdr-btn${managerAlert ? ' is-alert' : ''}`} onClick={props.onOpenManager}>
            <Bot className="w-3.5 h-3.5" />
            <span className="topbar-wide">Manager</span>
            {managerState === 'running' && (
              <span className="w-1.5 h-1.5 rounded-full bg-run animate-pulse" aria-label="working" />
            )}
          </button>
        </Tooltip>
        <Tooltip
          label={
            props.voiceActive
              ? `Stop local voice conversation (${props.voiceShortcutHint ?? VOICE_SHORTCUT_LABEL})`
              : `Start hands-free local voice conversation (${props.voiceShortcutHint ?? VOICE_SHORTCUT_LABEL})`
          }
          withArrow
        >
          <button
            type="button"
            className={`hdr-btn${props.voiceActive ? ' is-on' : ''}`}
            aria-label="Voice chat"
            aria-pressed={props.voiceActive}
            onClick={props.onToggleVoice}
          >
            <AudioLines className="w-3.5 h-3.5" />
            <span className="topbar-wide">Voice</span>
            {props.voiceActive && (
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  props.voicePhase === 'speaking' || props.voicePhase === 'thinking'
                    ? 'bg-acc-fg animate-pulse'
                    : 'bg-ok'
                }`}
                aria-hidden="true"
              />
            )}
          </button>
        </Tooltip>
        <Tooltip label="Talk to the board in VR" withArrow>
          <button type="button" className="hdr-btn" aria-label="Open the VR call" onClick={props.onEnterVr}>
            <Glasses className="w-3.5 h-3.5" />
            <span className="topbar-wide">VR</span>
          </button>
        </Tooltip>
        <Tooltip label="What the board has cost this week — open the spend report" withArrow>
          <button type="button" className="hdr-btn" onClick={props.onOpenSpend}>
            {props.spendReady ? formatUsd(props.weekSpend) || '$0.00' : 'Spend'}
          </button>
        </Tooltip>
        <BoardMenu
          openCommentsCount={props.openCommentsCount}
          unreadNotificationCount={props.unreadNotificationCount}
          setupSeverity={props.setupSeverity}
          onOpenNotifications={props.onOpenNotifications}
          onOpenComments={props.onOpenComments}
          onOpenTools={props.onOpenTools}
          onOpenAgents={props.onOpenAgents}
          onOpenSkills={props.onOpenSkills}
          onOpenColumnEditor={props.onOpenColumnEditor}
          onOpenArchive={props.onOpenArchive}
          onOpenWorktrees={props.onOpenWorktrees}
          onOpenSessionImport={props.onOpenSessionImport}
          onOpenSettings={props.onOpenSettings}
        />
      </div>
    </header>
  );
};
