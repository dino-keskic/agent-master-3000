/**
 * Pure, race-free WebSocket event reducer for local Voice Mode.
 *
 * Tracks spoken sentence watermarks and spoken length budgets per `(taskId, logId)`
 * so even if `TASK_UPDATED(idle)` lands ahead of `TASK_STATUS_CHANGED(idle)` —
 * or vice versa — replies always flush once, stay concise for speech, and never
 * duplicate or stay silent.
 */

import { BoardTask, TaskRunState, WebSocketMessage } from '../types.js';
import { stripDcpArtifacts } from '../transcript/dcp.js';
import { extractSpokenSentences, splitSpokenChunks, stripMarkdownForSpeech } from './speechFormat.js';
import { formatBoardAnnouncement } from './voiceIntents.js';
import { isVoiceIgnorePrefix, isVoiceIgnoreReply } from './voicePrompt.js';

export const MAX_SPOKEN_CHUNKS_PER_MESSAGE = 6;
export const MAX_SPOKEN_CHARS_PER_MESSAGE = 650;
export const SPOKEN_TRUNCATION_NOTE = 'The rest of the details are on screen.';

export interface VoiceStreamState {
  spokenCounts: Map<string, number>;
  spokenChars: Map<string, number>;
  cappedMessages: Set<string>;
  latestAgentLog: Map<string, { logId: string; text: string }>;
  runStates: Map<string, TaskRunState>;
  announcedRequests: Set<string>;
}

export interface VoiceStreamEntry {
  id: string;
  role: 'assistant' | 'system';
  text: string;
  taskId: string;
}

export interface VoiceStreamEffect {
  speak: string[];
  entries: VoiceStreamEntry[];
  /** `string` sets live activity caption, `null` clears it, `undefined` keeps it unchanged. */
  activity?: string | null;
  turnIdle: boolean;
  /** Non-zero when a completed sentence without trailing whitespace should flush if streaming pauses. */
  scheduleTailFlushMs?: number;
  /** Task id when a `TASK_AWAITING_INPUT` question announcement just fired. */
  askedQuestionTaskId?: string;
  /** True when the agent returned `VOICE_IGNORE_SENTINEL` and stayed silent. */
  ignoredReply?: boolean;
}

export function createVoiceStreamState(tasks: readonly BoardTask[] = []): VoiceStreamState {
  const runStates = new Map<string, TaskRunState>();
  for (const task of tasks) {
    runStates.set(task.id, task.runState);
  }
  return {
    spokenCounts: new Map(),
    spokenChars: new Map(),
    cappedMessages: new Set(),
    latestAgentLog: new Map(),
    runStates,
    announcedRequests: new Set()
  };
}

function emptyEffect(): VoiceStreamEffect {
  return {
    speak: [],
    entries: [],
    turnIdle: false
  };
}

function formatToolActivity(toolName: string | undefined): string {
  const name = (toolName || '').trim().toLowerCase();
  if (!name) return 'Working…';
  if (name === 'bash' || name === 'execute' || name === 'shell') return 'Running command…';
  if (name === 'read' || name === 'grep' || name === 'glob' || name === 'search') return 'Reading code…';
  if (name === 'edit' || name === 'write') return 'Editing files…';
  return `Running ${toolName}…`;
}

function capSpokenSentences(
  state: VoiceStreamState,
  key: string,
  candidates: string[],
  alreadySpokenBeforeBatch: number,
  totalChunksKnown: number
): string[] {
  if (candidates.length === 0 || state.cappedMessages.has(key)) return [];

  const accepted: string[] = [];
  let count = alreadySpokenBeforeBatch;
  let chars = state.spokenChars.get(key) ?? 0;

  for (let i = 0; i < candidates.length; i++) {
    const sentence = candidates[i]!;
    const hasMoreAfterThis = i + 1 < candidates.length || alreadySpokenBeforeBatch + candidates.length < totalChunksKnown;
    const nextCount = count + 1;
    const nextChars = chars + sentence.length;
    const overChunkBudget = nextCount > MAX_SPOKEN_CHUNKS_PER_MESSAGE;
    const overCharBudget = count > 0 && nextChars > MAX_SPOKEN_CHARS_PER_MESSAGE;

    if (overChunkBudget || overCharBudget) {
      state.cappedMessages.add(key);
      accepted.push(SPOKEN_TRUNCATION_NOTE);
      break;
    }

    accepted.push(sentence);
    count = nextCount;
    chars = nextChars;

    if (count === MAX_SPOKEN_CHUNKS_PER_MESSAGE && hasMoreAfterThis) {
      state.cappedMessages.add(key);
      accepted.push(SPOKEN_TRUNCATION_NOTE);
      break;
    }
  }

  state.spokenChars.set(key, chars);
  return accepted;
}

/** Idempotently flushes any remaining spoken sentences from the target task's latest agent reply. */
export function flushVoiceTail(state: VoiceStreamState, taskId: string): string[] {
  const latest = state.latestAgentLog.get(taskId);
  if (!latest || isVoiceIgnoreReply(latest.text) || !stripDcpArtifacts(latest.text)) return [];
  const key = `${taskId}:${latest.logId}`;
  if (state.cappedMessages.has(key)) return [];
  const emitted = state.spokenCounts.get(key) ?? 0;
  const { sentences, nextEmittedCount } = extractSpokenSentences(latest.text, emitted, true);
  state.spokenCounts.set(key, nextEmittedCount);
  const totalChunks = splitSpokenChunks(stripMarkdownForSpeech(latest.text)).length;
  return capSpokenSentences(state, key, sentences, emitted, totalChunks);
}

/**
 * Processes one incoming WebSocket event and produces ordered TTS sentences,
 * transcript entries, activity text, and idle/error state transitions.
 */
export function processVoiceSocketMessage(
  state: VoiceStreamState,
  msg: WebSocketMessage,
  ctx: { targetTaskId?: string; autoAnnounce: boolean; userSpeaking?: boolean }
): VoiceStreamEffect {
  const effect = emptyEffect();
  if (!('taskId' in msg)) return effect;

  if (msg.type === 'TASK_LOG') {
    const log = msg.log;
    if (msg.taskId !== ctx.targetTaskId) return effect;

    if (log.type === 'tool_call') {
      effect.activity = formatToolActivity(log.toolCall?.name);
      return effect;
    }

    if (log.type !== 'agent_say') return effect;

    const key = `${msg.taskId}:${log.id}`;
    state.latestAgentLog.set(msg.taskId, { logId: log.id, text: log.text });

    if (isVoiceIgnoreReply(log.text)) {
      state.cappedMessages.add(key);
      effect.activity = null;
      effect.ignoredReply = true;
      return effect;
    }
    if (isVoiceIgnorePrefix(log.text)) {
      return effect;
    }

    effect.activity = null;
    const cleanedRaw = stripDcpArtifacts(log.text);
    const clean = stripMarkdownForSpeech(log.text);
    const allChunks = splitSpokenChunks(clean);

    if (!state.cappedMessages.has(key)) {
      const emitted = state.spokenCounts.get(key) ?? 0;
      const { sentences, nextEmittedCount } = extractSpokenSentences(log.text, emitted, false);
      state.spokenCounts.set(key, nextEmittedCount);
      effect.speak.push(...capSpokenSentences(state, key, sentences, emitted, allChunks.length));

      if (
        !state.cappedMessages.has(key) &&
        clean &&
        nextEmittedCount < allChunks.length &&
        /[.!?]["')\]]*$/.test(cleanedRaw)
      ) {
        effect.scheduleTailFlushMs = 400;
      }
    }

    if (clean) {
      effect.entries.push({
        id: `a-${key}`,
        role: 'assistant',
        text: clean,
        taskId: msg.taskId
      });
    }
    return effect;
  }

  const prevState = state.runStates.get(msg.taskId);
  if ('task' in msg) {
    state.runStates.set(msg.taskId, msg.task.runState);
  }

  const isTarget = msg.taskId === ctx.targetTaskId;
  const settledIdle =
    (msg.type === 'TASK_STATUS_CHANGED' && msg.status === 'idle') ||
    (msg.type === 'TASK_UPDATED' && msg.task.runState === 'idle');

  if (isTarget && settledIdle) {
    effect.speak.push(...flushVoiceTail(state, msg.taskId));
    effect.activity = null;
    effect.turnIdle = true;
  }

  if (isTarget && msg.type === 'ERROR') {
    effect.activity = null;
    effect.turnIdle = true;
  }

  if (
    msg.type === 'TASK_AWAITING_INPUT' ||
    msg.type === 'ERROR' ||
    (msg.type === 'TASK_STATUS_CHANGED' && ctx.autoAnnounce)
  ) {
    // Focused task's own question/permission must ALWAYS be read aloud so the user can answer it.
    if (!ctx.autoAnnounce && !isTarget) return effect;

    if (msg.type === 'TASK_AWAITING_INPUT') {
      const dedupKey = `${msg.taskId}:${msg.request.requestId}`;
      if (state.announcedRequests.has(dedupKey)) return effect;
      state.announcedRequests.add(dedupKey);
    }

    const announcement = formatBoardAnnouncement(
      msg,
      prevState ? ({ runState: prevState } as BoardTask) : undefined,
      ctx.targetTaskId
    );
    if (announcement) {
      if (msg.type === 'TASK_AWAITING_INPUT' && msg.request.type === 'question') {
        effect.askedQuestionTaskId = msg.taskId;
        if (isTarget) effect.turnIdle = true;
      }
      effect.entries.push({
        id: `ann-${msg.type}-${msg.taskId}-${effect.entries.length}`,
        role: 'system',
        text: announcement.text,
        taskId: announcement.taskId
      });
      if (!(msg.type === 'TASK_STATUS_CHANGED' && ctx.userSpeaking)) {
        effect.speak.push(announcement.text);
      }
    }
  }

  return effect;
}
