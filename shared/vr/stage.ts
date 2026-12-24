/**
 * Which sheets are standing around the user in VR, and in what order.
 *
 * `advanceStage` is fed the board on every render and decides what arrives:
 * a request for permission at once, a finished task at the next pause in the
 * conversation, and whatever the agent wrote to be looked at. It returns the
 * same object when nothing changed, which is what lets it run during render.
 */
import { isManagerTask, MANAGER_TASK_ID } from '../manager/identity';
import { pendingRequestOf } from '../manager/digest';
import { BoardTask, TaskRunState } from '../types';
import { visualBlocks } from './content';

export type SheetId =
  | 'overview'
  | `task:${string}`
  | `finished:${string}`
  | `request:${string}`
  | `reply:${string}`
  | `changes:${string}`;

export interface Stage {
  /** Front first. */
  sheets: SheetId[];
  openTaskId?: string;
  runStates: Record<string, TaskRunState>;
  /** Tasks that finished and have not been presented yet, oldest first. */
  waiting: string[];
  /** Requests already put in front of the user, so closing one keeps it closed. */
  knownRequests: string[];
  /** The last reply looked at per conversation, so an old one is never replayed. */
  replies: Record<string, string>;
}

export interface StageInput {
  tasks: readonly BoardTask[];
  openTaskId?: string;
  /** Nobody is mid-sentence and nothing is being worked out. */
  paused: boolean;
}

/** One in front, two at each side. More than that is a pile, not a room. */
export const MAX_SHEETS = 5;

export function kindOf(id: SheetId): string {
  return id.split(':', 1)[0]!;
}

export function subjectOf(id: SheetId): string {
  return id.slice(id.indexOf(':') + 1);
}

function toFront(sheets: SheetId[], id: SheetId): SheetId[] {
  return sheets[0] === id ? sheets : [id, ...sheets.filter((other) => other !== id)];
}

function conversationId(openTaskId: string | undefined): string {
  return openTaskId ?? MANAGER_TASK_ID;
}

export function replyOf(task: BoardTask | undefined): string {
  return task?.turnLastMessage ?? task?.lastMessage ?? '';
}

function isBusy(state: TaskRunState | undefined): boolean {
  return state === 'running' || state === 'awaiting_input';
}

export function createStage(input: StageInput): Stage {
  const runStates: Stage['runStates'] = {};
  const replies: Stage['replies'] = {};
  for (const task of input.tasks) {
    runStates[task.id] = task.runState;
    replies[task.id] = replyOf(task);
  }
  const start: Stage = { sheets: ['overview'], runStates, waiting: [], knownRequests: [], replies };
  // Whoever steps in sees the whole board first; what was already waiting
  // stands beside it. Only what is asked from now on interrupts.
  const stage = advanceStage(start, input);
  return input.openTaskId ? stage : bringForward(stage, 'overview');
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

function sameRecord(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = Object.keys(b);
  return Object.keys(a).length === keys.length && keys.every((key) => a[key] === b[key]);
}

export function advanceStage(stage: Stage, { tasks, openTaskId, paused }: StageInput): Stage {
  const live = tasks.filter((task) => !task.archivedAt);
  const byId = new Map(live.map((task) => [task.id, task]));
  let sheets = stage.sheets;

  // Talking to someone else: their sheet comes forward, the last one's leaves.
  if (stage.openTaskId !== openTaskId) {
    sheets = sheets.filter((id) => kindOf(id) !== 'task' && kindOf(id) !== 'changes');
    sheets = toFront(sheets, openTaskId && byId.has(openTaskId) ? `task:${openTaskId}` : 'overview');
  }

  // What finished since the last look. The open task's own agent says so itself.
  let waiting = stage.waiting.filter((id) => byId.has(id) && !isBusy(byId.get(id)!.runState) && id !== openTaskId);
  const runStates: Stage['runStates'] = {};
  for (const task of live) {
    runStates[task.id] = task.runState;
    if (isManagerTask(task.id) || task.id === openTaskId || waiting.includes(task.id)) continue;
    if (!isBusy(stage.runStates[task.id])) continue;
    const completed = task.runState === 'idle' && (task.lastTurnOutcome ?? 'completed') === 'completed';
    if (completed || task.runState === 'error') waiting = [...waiting, task.id];
  }

  // A reply with something to look at, once it is whole.
  const replies = { ...stage.replies };
  const speakerId = conversationId(openTaskId);
  for (const task of live) {
    if (isBusy(task.runState)) continue;
    const reply = replyOf(task);
    const isNew = reply !== (stage.replies[task.id] ?? '');
    replies[task.id] = reply;
    if (isNew && task.id === speakerId && visualBlocks(reply).length > 0) {
      sheets = toFront(sheets, `reply:${task.id}`);
    }
  }

  // Requests hold the agent up, so they do not wait for a pause.
  const requests = live.flatMap((task) => {
    const request = pendingRequestOf(task);
    return request ? [{ taskId: task.id, requestId: request.requestId, askedAt: request.askedAt }] : [];
  });
  const requestIds = requests.map((request) => request.requestId);
  sheets = sheets.filter((id) => {
    if (id === 'overview') return true;
    if (kindOf(id) === 'request') return requestIds.includes(subjectOf(id));
    const task = byId.get(subjectOf(id));
    if (!task) return false;
    return kindOf(id) !== 'finished' || !isBusy(task.runState);
  });
  const fresh = requests
    .filter((request) => !stage.knownRequests.includes(request.requestId))
    // Oldest ends up in front, except that the task being talked to goes first.
    .sort((a, b) => Number(a.taskId === openTaskId) - Number(b.taskId === openTaskId) || b.askedAt - a.askedAt);
  for (const request of fresh) sheets = toFront(sheets, `request:${request.requestId}`);

  // One finished task at a time, never on top of a question.
  const frontKind = sheets[0] ? kindOf(sheets[0]) : '';
  if (waiting.length > 0 && paused && frontKind !== 'request' && frontKind !== 'finished') {
    sheets = toFront(sheets, `finished:${waiting[0]}`);
    waiting = waiting.slice(1);
  }

  if (sheets.length > MAX_SHEETS) sheets = sheets.slice(0, MAX_SHEETS);

  const unchanged =
    stage.openTaskId === openTaskId &&
    sameList(stage.sheets, sheets) &&
    sameList(stage.waiting, waiting) &&
    sameList(stage.knownRequests, requestIds) &&
    sameRecord(stage.runStates, runStates) &&
    sameRecord(stage.replies, replies);
  return unchanged ? stage : { sheets, openTaskId, runStates, waiting, knownRequests: requestIds, replies };
}

export function bringForward(stage: Stage, id: SheetId): Stage {
  const sheets = toFront(stage.sheets, id).slice(0, MAX_SHEETS);
  return sameList(sheets, stage.sheets) ? stage : { ...stage, sheets };
}

export function putAway(stage: Stage, id: SheetId): Stage {
  return stage.sheets.includes(id) ? { ...stage, sheets: stage.sheets.filter((other) => other !== id) } : stage;
}

/** Closing the open task's own sheet ends the talk with it, or the voice would go on to a task no longer in sight. */
export function endsTaskTalk(closed: SheetId, openTaskId: string | undefined): boolean {
  return !!openTaskId && closed === `task:${openTaskId}`;
}
