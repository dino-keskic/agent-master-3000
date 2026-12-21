import { BoardTask, TaskLogItem, TaskLogType } from '../types.js';
import { clipText } from '../sessions/list.js';
import { stripDcpArtifacts } from '../transcript/dcp.js';
import { isVoiceIgnoreReply } from '../voice/voicePrompt.js';
import { MAX_TASK_LOGS, combineLogItems, findMatchingLogIndex } from './logs.js';

/**
 * Writing to a task's transcript.
 *
 * `logs.ts` decides how two versions of a log line combine; this decides
 * what that does to the task holding them — the previews on the card, the
 * previews on the session it came from, and the cap on how much is kept.
 */

/** Tool output and thinking: kept for a glance, and they can run to megabytes. */
export const MAX_LOG_TEXT = 8_000;
/** Enough for 1–2 sentences in notifications and cards while keeping snapshots compact. */
const PREVIEW_CHARS = 320;
/**
 * What the agent and the user said is the transcript itself, read in full —
 * a long report cut off at the old 8,000 characters looked like the agent had
 * stopped mid-sentence. This only guards the state file against a runaway.
 */
export const MAX_SAY_TEXT = 200_000;

/** How much of a line's text the store keeps. */
export function textCapFor(type: TaskLogType): number {
  return type === 'agent_say' || type === 'user_say' ? MAX_SAY_TEXT : MAX_LOG_TEXT;
}

/** One log line, with anything unreasonably long cut down before it is stored. */
export function clipLogItem(log: TaskLogItem): TaskLogItem {
  const cap = textCapFor(log.type);
  const text = log.text && log.text.length > cap
    ? `${log.text.slice(0, cap)}\n…`
    : log.text;
  const output = log.toolCall?.output && log.toolCall.output.length > MAX_LOG_TEXT
    ? `${log.toolCall.output.slice(0, MAX_LOG_TEXT)}\n…`
    : log.toolCall?.output;
  if (text === log.text && output === log.toolCall?.output) return log;
  return {
    ...log,
    text,
    toolCall: log.toolCall ? { ...log.toolCall, output } : log.toolCall
  };
}

/** Caps and clips a task's transcript in place. True when anything moved. */
export function trimTaskLogs(task: BoardTask): boolean {
  let changed = false;
  if (task.logs.length > MAX_TASK_LOGS) {
    task.logs = task.logs.slice(-MAX_TASK_LOGS);
    changed = true;
  }
  for (let i = 0; i < task.logs.length; i++) {
    const log = task.logs[i];
    if (!log) continue;
    const clipped = clipLogItem(log);
    if (clipped !== log) {
      task.logs[i] = clipped;
      changed = true;
    }
  }
  return changed;
}

function previousAgentPreview(logs: TaskLogItem[], sessionId?: string): string | undefined {
  for (let i = logs.length - 1; i >= 0; i--) {
    const entry = logs[i];
    if (!entry || entry.type !== 'agent_say' || !entry.text) continue;
    if (sessionId && entry.sessionId !== sessionId) continue;
    if (isVoiceIgnoreReply(entry.text)) continue;
    const clean = stripDcpArtifacts(entry.text);
    if (!clean) continue;
    const clipped = clipText(clean, PREVIEW_CHARS);
    if (clipped) return clipped;
  }
  return undefined;
}

/**
 * The card's and the session's "last thing said" previews. `at` is when the
 * session last did something: now for a live line, the line's own time for a
 * replayed one. When `recordTurnReply` is true, also updates `turnLastMessage`
 * so end-of-turn notifications know this turn produced a fresh agent reply.
 */
function updatePreviews(
  task: BoardTask,
  log: TaskLogItem,
  at: number,
  recordTurnReply = true
): void {
  const isPrimaryScope = !log.sessionId || log.sessionId === task.sessionId || !task.sessionId;
  const cleanAgent = log.type === 'agent_say' && log.text ? stripDcpArtifacts(log.text) : '';
  if (log.type === 'agent_say' && log.text && (isVoiceIgnoreReply(log.text) || !cleanAgent)) {
    if (isPrimaryScope) {
      task.turnLastMessage = undefined;
      task.lastMessage = previousAgentPreview(task.logs);
    }
    if (log.sessionId && task.sessions) {
      const link = task.sessions.find((s) => s.sessionId === log.sessionId);
      if (link) {
        link.updatedAt = Math.max(link.updatedAt || 0, at);
        link.turnLastMessage = undefined;
        link.lastMessage = previousAgentPreview(task.logs, log.sessionId);
      }
    }
    return;
  }

  const replyClip = cleanAgent ? clipText(cleanAgent, PREVIEW_CHARS) : undefined;
  const userClip = log.type === 'user_say' && log.text ? clipText(log.text) : undefined;

  if (replyClip) {
    task.lastMessage = replyClip;
    if (recordTurnReply && isPrimaryScope) task.turnLastMessage = replyClip;
  }
  if (userClip) {
    task.lastUserMessage = userClip;
  }
  if (!log.sessionId || !task.sessions) return;
  const link = task.sessions.find((s) => s.sessionId === log.sessionId);
  if (!link) return;
  link.updatedAt = Math.max(link.updatedAt || 0, at);
  if (replyClip) {
    link.lastMessage = replyClip;
    if (recordTurnReply) link.turnLastMessage = replyClip;
  }
  if (userClip) {
    link.lastUserMessage = userClip;
  }
}

/**
 * Add one log line, or update the one already stored under its id — that is
 * what makes a streaming message replace itself instead of piling up.
 */
export function applyLogToTask(task: BoardTask, logItem: TaskLogItem): void {
  const existingIndex = task.logs.findIndex((l) => l.id === logItem.id);
  if (existingIndex >= 0) {
    task.logs[existingIndex] = clipLogItem({
      ...task.logs[existingIndex],
      ...logItem,
      timestamp: logItem.timestamp || Date.now()
    });
  } else {
    task.logs.push(clipLogItem(logItem));
  }

  if (task.logs.length > MAX_TASK_LOGS) {
    task.logs.splice(0, task.logs.length - MAX_TASK_LOGS);
  }

  updatePreviews(task, logItem, Date.now(), true);
  task.updatedAt = Date.now();
}

/**
 * Fold replayed history into the transcript. Same id-merge as
 * `applyLogToTask`, but for a batch, and the rows that actually changed come
 * back so the caller can push those instead of the whole log.
 */
export function mergeLogsIntoTask(task: BoardTask, incoming: TaskLogItem[]): TaskLogItem[] {
  const changed: TaskLogItem[] = [];
  const used = new Set<number>();
  const newestAgentAtBySession = new Map<string, number>();
  for (const existing of task.logs) {
    if (existing.type !== 'agent_say' || !existing.text || isVoiceIgnoreReply(existing.text) || !stripDcpArtifacts(existing.text)) continue;
    const key = existing.sessionId || '';
    const ts = existing.timestamp || 0;
    if (ts > (newestAgentAtBySession.get(key) ?? 0)) newestAgentAtBySession.set(key, ts);
  }

  for (const logItem of incoming) {
    const clipped = clipLogItem(logItem);
    const existingIndex = findMatchingLogIndex(task.logs, clipped, used);
    const previous = existingIndex >= 0 ? task.logs[existingIndex] : undefined;
    if (previous && existingIndex >= 0) {
      used.add(existingIndex);
      const next = clipLogItem(combineLogItems(previous, clipped));
      const same =
        previous.id === next.id
        && previous.text === next.text
        && previous.toolCall?.status === next.toolCall?.status
        && previous.toolCall?.output === next.toolCall?.output
        && previous.metadata?.model === next.metadata?.model;
      if (same) continue;
      task.logs[existingIndex] = next;
      changed.push(next);
    } else {
      task.logs.push(clipped);
      used.add(task.logs.length - 1);
      changed.push(clipped);
    }

    const sessionKey = clipped.sessionId || '';
    const prevNewest = newestAgentAtBySession.get(sessionKey) ?? 0;
    const hasReplyText = clipped.type === 'agent_say' && !!clipped.text && !!stripDcpArtifacts(clipped.text) && !isVoiceIgnoreReply(clipped.text);
    const isFreshReply = hasReplyText && (Boolean(previous) || (clipped.timestamp || 0) > prevNewest);
    if (hasReplyText && (clipped.timestamp || 0) > prevNewest) {
      newestAgentAtBySession.set(sessionKey, clipped.timestamp || 0);
    }
    updatePreviews(task, clipped, clipped.timestamp || 0, isFreshReply);
  }

  if (changed.length > 0) {
    task.logs.sort((a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id));
    if (task.logs.length > MAX_TASK_LOGS) {
      task.logs.splice(0, task.logs.length - MAX_TASK_LOGS);
    }
    // Dated by the activity, not by the read. Opening a task replays its whole
    // history, and rows the log cap trimmed come back as "changed" every time;
    // stamping now would put every task anyone looks at under "Updated today".
    const newest = Math.max(...changed.map((log) => log.timestamp || 0));
    if (newest > (task.updatedAt || 0)) task.updatedAt = newest;
  }
  return changed;
}
