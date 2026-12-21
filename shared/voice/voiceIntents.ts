/**
 * Pure fast-path voice command matching, permission option selection, and
 * proactive board milestone announcement formatting.
 */

import { isApproval, sortPermissionOptions } from '../agent/permissions.js';
import { describeRequest } from '../manager/digest.js';
import { isManagerTask } from '../manager/identity.js';
import { BoardTask, PendingRequest, WebSocketMessage } from '../types.js';
import { stripMarkdownForSpeech } from './speechFormat.js';
import { isVoiceIgnoreReply } from './voicePrompt.js';
import { formatQuestionPrompt } from './voiceQuestion.js';

export type VoiceScope = 'task' | 'manager';

export type VoiceIntent =
  | { type: 'stop' }
  | { type: 'permission'; approve: boolean; always: boolean }
  | { type: 'end_voice' };

const END_VOICE_PHRASES = new Set([
  'end voice',
  'stop listening',
  'turn off voice',
  'hang up',
  'disconnect voice'
]);

const APPROVE_ALWAYS_PHRASES = new Set(['always allow', 'allow always']);

const APPROVE_ONCE_PHRASES = new Set([
  'allow',
  'allow once',
  'allow this',
  'approve',
  'approve it',
  'approve once',
  'confirm',
  'go ahead',
  'sure',
  'yes',
  'yes allow',
  'yes please'
]);

const REJECT_PHRASES = new Set([
  'deny',
  'no',
  'reject',
  'decline',
  'block it',
  'do not allow',
  'dont allow'
]);

const STOP_PHRASES = new Set(['stop', 'cancel', 'abort', 'stop that', 'stop it', 'cancel that']);

function normalizeCommand(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Matches concise hands-free control phrases (`allow`, `deny`, `stop`,
 * `end voice`) while never hijacking full conversational prompts.
 */
export function matchVoiceIntent(
  transcript: string,
  ctx: { hasPendingPermission: boolean; isTargetRunning: boolean }
): VoiceIntent | null {
  const normalized = normalizeCommand(transcript);
  if (!normalized) return null;
  const wordCount = normalized.split(' ').length;
  if (wordCount > 5) return null;

  if (END_VOICE_PHRASES.has(normalized)) {
    return { type: 'end_voice' };
  }

  if (ctx.hasPendingPermission) {
    if (APPROVE_ALWAYS_PHRASES.has(normalized)) {
      return { type: 'permission', approve: true, always: true };
    }
    if (APPROVE_ONCE_PHRASES.has(normalized)) {
      return { type: 'permission', approve: true, always: false };
    }
    if (REJECT_PHRASES.has(normalized)) {
      return { type: 'permission', approve: false, always: false };
    }
  }

  if (ctx.isTargetRunning && STOP_PHRASES.has(normalized)) {
    return { type: 'stop' };
  }

  return null;
}

/** Picks the ACP `optionId` matching a spoken approve/reject decision. */
export function pickPermissionOptionId(
  request: PendingRequest,
  approve: boolean,
  always: boolean
): string | undefined {
  if (request.type !== 'permission') return undefined;
  const sorted = sortPermissionOptions(request.options);
  if (approve) {
    if (always) {
      return (
        sorted.find((opt) => opt.kind === 'allow_always')?.optionId ??
        sorted.find((opt) => isApproval(opt.kind))?.optionId
      );
    }
    return (
      sorted.find((opt) => opt.kind === 'allow_once')?.optionId ??
      sorted.find((opt) => isApproval(opt.kind))?.optionId
    );
  }
  return (
    sorted.find((opt) => opt.kind === 'reject_once')?.optionId ??
    sorted.find((opt) => !isApproval(opt.kind))?.optionId
  );
}

export interface VoiceAnnouncement {
  text: string;
  priority: 'normal' | 'high';
  taskId: string;
}

function clipForSpeech(text: string, max = 140): string {
  const clean = stripMarkdownForSpeech(text);
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trimEnd()}…`;
}

function spokenTaskName(title: string | undefined): string {
  return stripMarkdownForSpeech(title || '') || 'A task';
}

function spokenResponseSummary(raw: string | undefined, max = 220): string {
  if (!raw || isVoiceIgnoreReply(raw)) return '';
  const clean = stripMarkdownForSpeech(raw);
  if (!clean) return '';
  if (clean.length <= max) return clean;
  const slice = clean.slice(0, max);
  const minKeep = Math.floor(max * 0.45);
  const sentenceCut = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
  if (sentenceCut >= minKeep) {
    return slice.slice(0, sentenceCut + 1).trimEnd();
  }
  const wordCut = slice.lastIndexOf(' ');
  const clipped = (wordCut >= minKeep ? slice.slice(0, wordCut) : slice).trimEnd();
  return /[.!?…]$/.test(clipped) ? clipped : `${clipped}…`;
}

function formatPermissionSummary(request: Extract<PendingRequest, { type: 'permission' }>): string {
  const tool = request.toolCall.name.toLowerCase();
  const rawCmd = request.toolCall.rawInput?.command;
  if ((tool === 'bash' || tool === 'shell' || tool === 'execute') && typeof rawCmd === 'string') {
    const cmd = rawCmd.trim();
    if (cmd.length > 45 || /(?:\||&&|;|--|\bhttps?:\/\/)/.test(cmd)) {
      return 'permission to run a shell command';
    }
  }
  return clipForSpeech(describeRequest(request).blockedOn, 120) || `permission to use ${request.toolCall.name}`;
}

/**
 * Turns high-signal WebSocket board milestones into short spoken announcements
 * without reading raw task IDs, PR numbers, or flag-heavy shell commands.
 */
export function formatBoardAnnouncement(
  msg: WebSocketMessage,
  prevTask: BoardTask | undefined,
  focusedTaskId: string | undefined
): VoiceAnnouncement | null {
  if (msg.type === 'TASK_AWAITING_INPUT') {
    const title = spokenTaskName(msg.task.title);
    if (msg.request.type === 'permission') {
      const summary = formatPermissionSummary(msg.request);
      return {
        taskId: msg.taskId,
        priority: 'high',
        text: `${title} needs ${summary}. Say allow or deny.`
      };
    }
    return {
      taskId: msg.taskId,
      priority: 'high',
      text: formatQuestionPrompt(msg.task.title, msg.request, undefined, { includeTaskName: true })
    };
  }

  if (msg.type === 'ERROR') {
    const title = spokenTaskName(msg.task.title);
    const reason = clipForSpeech(msg.message, 120) || 'an error occurred';
    return {
      taskId: msg.taskId,
      priority: 'high',
      text: `${title} hit an error: ${reason}`
    };
  }

  if (msg.type === 'TASK_STATUS_CHANGED') {
    if (!isManagerTask(msg.taskId) && msg.taskId !== focusedTaskId && prevTask?.runState === 'running' && msg.status === 'idle') {
      const outcome = msg.task.lastTurnOutcome;
      if (outcome === 'stopped' || outcome === 'opened' || outcome === 'no_update') return null;
      const rawReply = msg.task.turnLastMessage ?? msg.task.lastMessage;
      if (rawReply && isVoiceIgnoreReply(rawReply)) return null;
      const title = spokenTaskName(msg.task.title);
      const summary = spokenResponseSummary(rawReply, 220);
      return {
        taskId: msg.taskId,
        priority: 'normal',
        text: summary ? `${title} finished: ${summary}` : `${title} finished.`
      };
    }
  }

  return null;
}
