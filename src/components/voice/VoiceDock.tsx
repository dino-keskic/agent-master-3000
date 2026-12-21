import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Popover, Tooltip } from '@mantine/core';
import {
  AudioLines,
  Bot,
  GripVertical,
  ListChecks,
  MessageSquare,
  Mic,
  MicOff,
  PhoneOff,
  Send,
  SlidersHorizontal,
  Square
} from 'lucide-react';
import { BoardTask } from '../../../shared/types';
import { VoiceConversation, VoicePhase } from '../../voice/useVoiceConversation';
import { useDockDrag } from './useDockDrag';
import { VoiceSettingsControls } from './VoiceSettingsControls';
import { VoiceTranscriptList } from './VoiceTranscriptList';

/**
 * Floating Voice Dock shown across desktop and mobile while hands-free local
 * conversational Voice Mode is active. Uses direct DOM orb scaling via
 * `subscribeLevel` so audio-level animation causes zero React re-renders.
 */

interface VoiceDockProps {
  voice: VoiceConversation;
  tasks?: BoardTask[];
  onSelectTask: (task: BoardTask) => void;
}

function phaseLabel(phase: VoicePhase, muted: boolean): string {
  if (muted) return 'Muted';
  switch (phase) {
    case 'starting':
      return 'Opening mic…';
    case 'listening':
      return 'Listening';
    case 'hearing':
      return 'Hearing you…';
    case 'transcribing':
      return 'Understanding…';
    case 'thinking':
      return 'Agent working…';
    case 'speaking':
      return 'Speaking';
    default:
      return 'Off';
  }
}

function orbClass(phase: VoicePhase, muted: boolean): string {
  if (muted) return 'bg-s3 border-line text-ink-3';
  switch (phase) {
    case 'listening':
      return 'bg-emerald-500/20 border-emerald-500/50 text-emerald-400';
    case 'hearing':
      return 'bg-emerald-500/35 border-emerald-400 text-emerald-300';
    case 'speaking':
      return 'bg-acc-bg border-acc-bd text-acc-fg';
    case 'transcribing':
    case 'thinking':
      return 'bg-wait-bg border-wait-bd text-wait-fg';
    default:
      return 'bg-s3 border-line text-ink-2';
  }
}

function engineBadge(voice: VoiceConversation): string {
  if (voice.sttStatus?.state === 'downloading') {
    const pct = voice.sttStatus.progress !== undefined ? ` ${Math.round(voice.sttStatus.progress * 100)}%` : '';
    return `STT${pct}`;
  }
  if (voice.sttStatus?.state === 'starting') return 'Loading mic model…';
  const tts = voice.ttsStatus;
  if (tts?.state === 'downloading') {
    const pct = tts.progress !== undefined ? ` ${Math.round(tts.progress * 100)}%` : '';
    return `Kokoro${pct} · say`;
  }
  if (tts?.state === 'starting') return 'Loading Kokoro…';
  if (voice.lastEngine === 'kokoro' || (tts?.state === 'ready' && tts.engine === 'kokoro')) {
    return 'Kokoro MLX';
  }
  if (voice.lastEngine === 'say' || tts?.engine === 'say') return 'macOS voice';
  return 'Local voice';
}

export const VoiceDock: React.FC<VoiceDockProps> = ({ voice, tasks, onSelectTask }) => {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const orbRef = useRef<HTMLDivElement | null>(null);
  const dockRef = useRef<HTMLDivElement | null>(null);
  const handleRef = useRef<HTMLButtonElement | null>(null);
  const drag = useDockDrag(dockRef, handleRef);
  const { subscribeLevel, muted } = voice;

  useEffect(() => {
    if (muted) {
      if (orbRef.current) orbRef.current.style.transform = 'scale(1)';
      return;
    }
    return subscribeLevel((lvl) => {
      if (!orbRef.current) return;
      const scale = 1 + Math.min(0.32, lvl * 0.34);
      orbRef.current.style.transform = `scale(${scale.toFixed(3)})`;
    });
  }, [muted, subscribeLevel]);

  const badge = engineBadge(voice);
  const openTitle = voice.openTask ? voice.openTask.title || voice.openTask.id : undefined;
  const targetLabel =
    voice.scope === 'manager' || !voice.targetTask
      ? openTitle
        ? `Manager · ${openTitle}`
        : 'Manager'
      : voice.targetTask.title || voice.targetTask.id;
  const subtext = voice.error || voice.activity || voice.lastTranscript;

  const dock = (
    <div
      ref={dockRef}
      className={
        drag.position
          ? 'fixed z-[900] max-w-[calc(100vw-20px)]'
          : 'fixed bottom-3 left-1/2 -translate-x-1/2 z-[900] max-w-[calc(100vw-20px)]'
      }
      style={drag.position ? { left: drag.position.x, top: drag.position.y } : undefined}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && drawerOpen) {
          e.stopPropagation();
          setDrawerOpen(false);
        }
      }}
    >
      <div className="sr-only" aria-live="polite">
        {drag.announcement}
      </div>
      <Popover
        opened={drawerOpen}
        onChange={setDrawerOpen}
        position={drag.popoverPosition}
        width={348}
        withArrow
        withinPortal
        zIndex={910}
        shadow="lg"
        styles={{ dropdown: { maxWidth: 'calc(100vw - 24px)' } }}
      >
        <Popover.Target>
          <div
            onPointerDown={drag.onPointerDown}
            onPointerMove={drag.onPointerMove}
            onLostPointerCapture={drag.onLostPointerCapture}
            className={`glass-chrome flex items-center gap-2 px-2 py-1.5 rounded-full border border-line shadow-lg ${
              drag.dragging ? 'ring-1 ring-acc-bd' : ''
            }`}
          >
            <Tooltip label="Drag or use arrow keys to move · Double-click to reset" withArrow>
              <button
                ref={handleRef}
                type="button"
                onKeyDown={drag.onHandleKeyDown}
                onDoubleClick={drag.resetPosition}
                aria-label="Move voice call widget. Drag or use arrow keys to move, Home to reset."
                className={`voice-drag-handle${drag.dragging ? ' is-dragging' : ''} inline-flex items-center justify-center w-5 h-7 -ml-0.5 rounded-full text-ink-3 hover:text-ink shrink-0`}
              >
                <GripVertical className="w-3.5 h-3.5" />
              </button>
            </Tooltip>

            <div
              ref={orbRef}
              className={`voice-drag-handle${drag.dragging ? ' is-dragging' : ''} w-7 h-7 rounded-full border flex items-center justify-center shrink-0 transition-transform duration-75 ${orbClass(voice.phase, voice.muted)}`}
              aria-hidden="true"
            >
              <AudioLines className="w-3.5 h-3.5" />
            </div>

            <div
              className={`voice-drag-handle${drag.dragging ? ' is-dragging' : ''} flex flex-col min-w-0 pr-1`}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[12px] font-semibold text-ink whitespace-nowrap">
                  {phaseLabel(voice.phase, voice.muted)}
                </span>
                <span className="text-[10px] font-mono text-ink-3 hidden sm:inline truncate">
                  {badge}
                </span>
              </div>
              <div className="flex items-center gap-1 min-w-0 text-[10.5px] text-ink-3">
                <span
                  title={targetLabel}
                  className="truncate max-w-[170px] font-medium text-ink-2"
                >
                  {targetLabel}
                </span>
                {subtext && (
                  <span className={`truncate max-w-[150px] ${voice.error ? 'text-err-fg' : ''}`}>
                    · {subtext}
                  </span>
                )}
              </div>
            </div>

            <div className="hidden sm:flex items-center p-0.5 rounded-full bg-s3 border border-line text-[10.5px]">
              <button
                type="button"
                onClick={() => voice.setScope('task')}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full cursor-pointer transition-colors ${
                  voice.scope === 'task' ? 'bg-surface text-ink shadow-xs' : 'text-ink-3 hover:text-ink'
                }`}
              >
                <ListChecks className="w-3 h-3" />
                <span>Task</span>
              </button>
              <button
                type="button"
                onClick={() => voice.setScope('manager')}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full cursor-pointer transition-colors ${
                  voice.scope === 'manager' ? 'bg-surface text-ink shadow-xs' : 'text-ink-3 hover:text-ink'
                }`}
              >
                <Bot className="w-3 h-3" />
                <span>Manager</span>
              </button>
            </div>

            {voice.phase === 'hearing' && (
              <Tooltip label="Send spoken prompt now" withArrow>
                <button
                  type="button"
                  onClick={voice.commitNow}
                  aria-label="Send spoken prompt now"
                  className="icon-btn text-emerald-400"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </Tooltip>
            )}

            {voice.phase === 'speaking' && (
              <Tooltip label="Interrupt speech" withArrow>
                <button
                  type="button"
                  onClick={voice.interrupt}
                  aria-label="Interrupt speech"
                  className="icon-btn text-acc-fg"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                </button>
              </Tooltip>
            )}

            <Tooltip label={voice.muted ? 'Unmute mic' : 'Mute mic'} withArrow>
              <button
                type="button"
                onClick={voice.toggleMute}
                aria-label={voice.muted ? 'Unmute mic' : 'Mute mic'}
                aria-pressed={voice.muted}
                className={`icon-btn${voice.muted ? ' text-err-fg' : ''}`}
              >
                {voice.muted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
              </button>
            </Tooltip>

            <Tooltip label="Voice transcript & settings" withArrow>
              <button
                type="button"
                onClick={() => setDrawerOpen((o) => !o)}
                aria-label="Voice transcript & settings"
                aria-expanded={drawerOpen}
                className={`icon-btn${drawerOpen ? ' is-on' : ''}`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
              </button>
            </Tooltip>

            <Tooltip label="End voice conversation" withArrow>
              <button
                type="button"
                onClick={voice.stop}
                aria-label="End voice conversation"
                className="w-7 h-7 rounded-full inline-flex items-center justify-center bg-err-bg text-err-fg border border-err-bd cursor-pointer hover:opacity-90 transition-opacity shrink-0"
              >
                <PhoneOff className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
          </div>
        </Popover.Target>

        <Popover.Dropdown p={12}>
          <div className="flex flex-col gap-2.5 max-h-[70dvh] overflow-y-auto">
            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-line">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
                <SlidersHorizontal className="w-3.5 h-3.5 text-ink-2" />
                <span>Local Voice Chat</span>
              </div>
              <span className="text-[10.5px] font-mono text-ink-3">{badge}</span>
            </div>

            <div className="flex items-center justify-between gap-2 sm:hidden text-[11px]">
              <span className="text-ink-2">Target</span>
              <div className="flex gap-1">
                {(['task', 'manager'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => voice.setScope(mode)}
                    className={`px-2 py-0.5 rounded border cursor-pointer ${
                      voice.scope === mode
                        ? 'bg-acc-bg text-acc-fg border-acc-bd'
                        : 'bg-s3 text-ink-3 border-line'
                    }`}
                  >
                    {mode === 'task' ? 'Current task' : 'Manager'}
                  </button>
                ))}
              </div>
            </div>

            <VoiceSettingsControls
              compact
              voiceId={voice.voiceId}
              speed={voice.speed}
              autoAnnounce={voice.autoAnnounce}
              previewingVoiceId={voice.previewingVoiceId}
              loadingPreviewVoiceId={voice.loadingPreviewVoiceId}
              previewError={voice.previewError}
              onSelectVoice={voice.setVoiceId}
              onPreviewVoice={voice.previewVoice}
              onSelectSpeed={voice.setSpeed}
              onToggleAutoAnnounce={voice.setAutoAnnounce}
            />

            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-ink-2">Dock position</span>
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => drag.dockTo('top')}
                  className="px-2 py-0.5 rounded border border-line bg-s3 text-ink-2 hover:text-ink cursor-pointer"
                >
                  Top
                </button>
                <button
                  type="button"
                  onClick={() => drag.dockTo('bottom')}
                  className="px-2 py-0.5 rounded border border-line bg-s3 text-ink-2 hover:text-ink cursor-pointer"
                >
                  Bottom
                </button>
              </div>
            </div>

            <VoiceTranscriptList
              entries={voice.entries}
              targetTask={voice.targetTask}
              tasks={tasks}
              onSelectTask={onSelectTask}
            />
          </div>
        </Popover.Dropdown>
      </Popover>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(dock, document.body) : dock;
};
