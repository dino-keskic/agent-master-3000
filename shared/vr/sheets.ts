/**
 * What each VR sheet says and which buttons it carries. The scene draws a
 * `Sheet` without knowing what it is about; what a button does is a
 * `SheetAction`, carried out by `src/components/vr/`.
 */
import { extractTodoPlan } from '../agent/todoPlan';
import { sortPermissionOptions, isApproval } from '../agent/permissions';
import { ATTENTION_ORDER, attentionOf, describeRequest, pendingRequestOf, recentTurns } from '../manager/digest';
import { isManagerTask } from '../manager/identity';
import { isVoiceIgnoreReply } from '../voice/voicePrompt';
import { BoardColumn, BoardTask, PendingQuestion, PermissionAnswer } from '../types';
import { Block, Tone, markdownBlocks, plainInline, visualBlocks } from './content';
import { SheetId, kindOf, replyOf, subjectOf } from './stage';

export type SheetAction =
  | { type: 'open-task'; taskId: string }
  | { type: 'overview' }
  | { type: 'changes'; taskId: string }
  | { type: 'answer'; taskId: string; answer: PermissionAnswer }
  /** Also how a request that was put away is found again. */
  | { type: 'bring'; id: SheetId }
  | { type: 'close'; id: SheetId };

export interface SheetButton {
  label: string;
  look: 'main' | 'quiet' | 'danger';
  action: SheetAction;
}

export interface Sheet {
  id: SheetId;
  title: string;
  subtitle?: string;
  tone: Tone;
  blocks: Block[];
  buttons: SheetButton[];
}

export type ChangesState = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; blocks: Block[] };

export interface SheetContext {
  tasks: readonly BoardTask[];
  columns: readonly BoardColumn[];
  changes: Record<string, ChangesState>;
}

const OVERVIEW_RESTING = 24;
const NUMBER_WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];

function count(n: number, one: string, many: string): string {
  return `${NUMBER_WORDS[n] ?? n} ${n === 1 ? one : many}`;
}

function firstLine(text: string | undefined, max = 110): string {
  const clean = plainInline((text || '').split('\n').find((line) => line.trim()) || '').replace(/^#+\s*/, '');
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

/** What a running agent is doing this second, from the tool it has open. */
export function currentActivity(task: BoardTask): string {
  const tool = task.activeTools?.[task.activeTools.length - 1]?.toolCall;
  if (!tool) return 'Working';
  const input = tool.rawInput || {};
  const target = [input.command, input.filePath, input.path, input.pattern, input.description, tool.locations?.[0]].find(
    (value): value is string => typeof value === 'string' && !!value.trim()
  );
  const verb = tool.kind === 'edit' ? 'Editing' : tool.kind === 'read' ? 'Reading' : tool.kind === 'execute' ? 'Running' : tool.name;
  // A path is recognised by its end; a command by its beginning.
  const short = target && tool.kind !== 'execute' && target.includes('/') ? target.split('/').slice(-2).join('/') : target;
  return firstLine(short ? `${verb} ${short}` : verb);
}

export function taskTone(task: BoardTask): Tone {
  const attention = attentionOf(task);
  if (attention === 'needs-you') return 'waiting';
  if (attention === 'failed') return 'bad';
  if (attention === 'running') return 'running';
  return task.lastTurnOutcome === 'completed' ? 'good' : 'soft';
}

export function taskStatus(task: BoardTask): string {
  const request = pendingRequestOf(task);
  if (request) return `Needs you: ${firstLine(describeRequest(request).blockedOn)}`;
  if (task.runState === 'awaiting_input') return 'Needs you';
  if (task.runState === 'error') return `Failed: ${firstLine(task.error) || 'no reason given'}`;
  if (task.runState === 'running') return currentActivity(task);
  const reply = replyOf(task);
  const said = isVoiceIgnoreReply(reply) ? '' : firstLine(reply);
  if (task.lastTurnOutcome === 'completed') return said ? `Finished: ${said}` : 'Finished';
  return said || (task.sessionId ? 'Idle' : 'Not started');
}

function beadsOf(task: BoardTask) {
  const plan = extractTodoPlan(task.logs);
  return plan && plan.totalCount > 0 ? { done: plan.doneCount, total: plan.totalCount } : undefined;
}

/** Live tasks in the order the overview lists them, which "Next task" follows. */
export function overviewOrder(tasks: readonly BoardTask[]): BoardTask[] {
  return tasks
    .filter((task) => !task.archivedAt && !isManagerTask(task.id))
    .sort(
      (a, b) =>
        ATTENTION_ORDER.indexOf(attentionOf(a)) - ATTENTION_ORDER.indexOf(attentionOf(b)) || b.updatedAt - a.updatedAt
    );
}

export function overviewTitle(tasks: readonly BoardTask[]): string {
  const states = overviewOrder(tasks).map(attentionOf);
  const waiting = states.filter((state) => state === 'needs-you').length;
  const running = states.filter((state) => state === 'running').length;
  if (states.length === 0) return 'No tasks yet';
  if (waiting && running) return `${count(waiting, 'task needs', 'tasks need')} you, ${running} running`;
  if (waiting) return count(waiting, 'task needs you', 'tasks need you');
  if (running) return count(running, 'task running', 'tasks running');
  return 'Nothing is running';
}

function overviewSheet({ tasks }: SheetContext): Sheet {
  const order = overviewOrder(tasks);
  const active = order.filter((task) => attentionOf(task) !== 'resting');
  const resting = order.filter((task) => attentionOf(task) === 'resting');
  const row = (task: BoardTask): Block => ({
    type: 'task',
    taskId: task.id,
    title: task.title,
    detail: taskStatus(task),
    tone: taskTone(task),
    beads: beadsOf(task)
  });
  const shown = resting.slice(0, OVERVIEW_RESTING);
  const blocks: Block[] = active.map(row);
  if (shown.length) blocks.push({ type: 'heading', text: 'Recent' }, ...shown.map(row));
  if (resting.length > shown.length) {
    blocks.push({ type: 'text', tone: 'soft', text: `${resting.length - shown.length} more. Ask for one by name.` });
  }
  if (order.length === 0) blocks.push({ type: 'text', text: 'Say what you want done and a task is created for it.' });
  return { id: 'overview', title: overviewTitle(tasks), tone: 'plain', blocks, buttons: [] };
}

function nextTaskButton(tasks: readonly BoardTask[], taskId: string): SheetButton[] {
  const order = overviewOrder(tasks);
  const next = order[(order.findIndex((task) => task.id === taskId) + 1) % order.length];
  return next && next.id !== taskId
    ? [{ label: 'Next task', look: 'quiet', action: { type: 'open-task', taskId: next.id } }]
    : [];
}

function changesButton(task: BoardTask, look: SheetButton['look']): SheetButton[] {
  // No number: the summary counts what the session ever touched, not what the
  // sheet behind this button will list.
  return (task.changeSummary?.files ?? 0) > 0
    ? [{ label: 'See what changed', look, action: { type: 'changes', taskId: task.id } }]
    : [];
}

function taskSheet(task: BoardTask, context: SheetContext): Sheet {
  const column = context.columns.find((candidate) => candidate.id === task.columnId)?.title;
  const turns = recentTurns(task.logs, 4);
  const resting = attentionOf(task) === 'resting';
  // At rest the status is the last reply, which "Latest" is about to say in full.
  const blocks: Block[] = resting && turns.length ? [] : [{ type: 'text', text: taskStatus(task), tone: taskTone(task) }];
  const plan = extractTodoPlan(task.logs);
  if (plan?.items.length) {
    blocks.push({ type: 'heading', text: `Steps, ${plan.doneCount} of ${plan.totalCount} done` });
    for (const item of plan.items) {
      const tone: Tone = item.status === 'completed' ? 'good' : item.status === 'in_progress' ? 'running' : 'soft';
      blocks.push({ type: 'bullet', text: item.label, tone });
    }
  }
  const request = pendingRequestOf(task);
  if (turns.length) {
    blocks.push({ type: 'heading', text: 'Latest' });
    for (const turn of turns) {
      const who = turn.who === 'user' ? 'You: ' : '';
      blocks.push({
        type: 'text',
        text: `${who}${plainInline(turn.text)}`,
        tone: turn.who === 'error' ? 'bad' : turn.who === 'user' ? 'soft' : 'plain'
      });
    }
  } else if (task.logsOmitted) {
    blocks.push({ type: 'text', text: 'Loading the conversation…', tone: 'soft' });
  }
  return {
    id: `task:${task.id}`,
    title: task.title,
    subtitle: [task.projectName, column].filter(Boolean).join(', '),
    tone: taskTone(task),
    blocks,
    buttons: [
      ...(request
        ? [{ label: 'Answer it', look: 'main', action: { type: 'bring', id: `request:${request.requestId}` } } satisfies SheetButton]
        : []),
      ...changesButton(task, request ? 'quiet' : 'main'),
      ...nextTaskButton(context.tasks, task.id),
      { label: 'All tasks', look: 'quiet', action: { type: 'overview' } }
    ]
  };
}

function finishedSheet(task: BoardTask): Sheet {
  const failed = task.runState === 'error';
  const reply = replyOf(task);
  const blocks: Block[] = failed
    ? [{ type: 'text', text: task.error || 'It stopped without giving a reason.', tone: 'bad' }]
    : reply && !isVoiceIgnoreReply(reply)
      ? markdownBlocks(reply)
      : [{ type: 'text', text: 'It finished without a summary.', tone: 'soft' }];
  const id: SheetId = `finished:${task.id}`;
  return {
    id,
    title: task.title,
    subtitle: failed ? 'Hit an error' : 'Just finished',
    tone: failed ? 'bad' : 'good',
    blocks,
    buttons: [
      { label: 'Open it', look: 'main', action: { type: 'open-task', taskId: task.id } },
      ...changesButton(task, 'quiet'),
      { label: 'Later', look: 'quiet', action: { type: 'close', id } }
    ]
  };
}

function permissionBlocks(input: Record<string, unknown> | undefined, name: string): Block[] {
  const entries = Object.entries(input || {}).filter(([, value]) => value !== undefined && value !== '');
  if (!entries.length) return [{ type: 'text', text: name }];
  // The exact input, whole: this is what is being agreed to.
  return entries.flatMap<Block>(([key, value]) => [
    { type: 'heading', text: key },
    {
      type: 'code',
      lines: (typeof value === 'string' ? value : JSON.stringify(value, null, 2))
        .split('\n')
        .map((text) => ({ text, kind: 'ctx' }))
    }
  ]);
}

/** One tap can answer a question only when it has a single field with set choices. */
function questionButtons(taskId: string, request: PendingQuestion): SheetButton[] {
  const [field] = request.fields;
  const skip: SheetButton = {
    label: 'Skip',
    look: 'quiet',
    action: { type: 'answer', taskId, answer: { kind: 'question', requestId: request.requestId, action: 'decline' } }
  };
  if (!field || request.fields.length !== 1) return [skip];
  const accept = (label: string, value: string | boolean | string[]): SheetButton => ({
    label,
    look: 'main',
    action: {
      type: 'answer',
      taskId,
      answer: { kind: 'question', requestId: request.requestId, action: 'accept', content: { [field.name]: value } }
    }
  });
  if (field.type === 'boolean') return [accept('Yes', true), accept('No', false), skip];
  if (field.type === 'string' || field.type === 'array') {
    const options = field.options || [];
    return [...options.map((o) => accept(o.label, field.type === 'array' ? [o.value] : o.value)), skip];
  }
  return [skip];
}

function requestSheet(requestId: string, tasks: readonly BoardTask[]): Sheet | null {
  const task = tasks.find((candidate) => pendingRequestOf(candidate)?.requestId === requestId);
  const request = task && pendingRequestOf(task);
  if (!task || !request) return null;
  const id: SheetId = `request:${requestId}`;
  if (request.type === 'permission') {
    return {
      id,
      title: `Allow ${request.toolCall.name}?`,
      subtitle: task.title,
      tone: 'waiting',
      blocks: permissionBlocks(request.toolCall.rawInput, request.toolCall.name),
      buttons: sortPermissionOptions(request.options).map((option) => ({
        label: option.name,
        // Only the narrow yes stands out: a standing one should be a choice, not a slip.
        look: option.kind === 'allow_once' ? 'main' : isApproval(option.kind) ? 'quiet' : 'danger',
        action: { type: 'answer', taskId: task.id, answer: { kind: 'permission', requestId, optionId: option.optionId } }
      }))
    };
  }
  const blocks: Block[] = markdownBlocks(request.message);
  if (request.url) blocks.push({ type: 'text', text: request.url, tone: 'soft' });
  for (const field of request.fields) {
    if (request.fields.length > 1) blocks.push({ type: 'heading', text: field.title || field.name });
    if (field.description) blocks.push({ type: 'text', text: field.description, tone: 'soft' });
    for (const option of field.options || []) {
      if (request.fields.length > 1 || option.description) {
        blocks.push({ type: 'bullet', text: option.description ? `${option.label}: ${option.description}` : option.label });
      }
    }
  }
  blocks.push({ type: 'text', text: 'You can say your answer.', tone: 'soft' });
  return { id, title: 'A question for you', subtitle: task.title, tone: 'waiting', blocks, buttons: questionButtons(task.id, request) };
}

function changesSheet(task: BoardTask, state: ChangesState | undefined): Sheet {
  const blocks: Block[] =
    !state || state.status === 'loading'
      ? [{ type: 'text', text: 'Reading the changes…', tone: 'soft' }]
      : state.status === 'error'
        ? [{ type: 'text', text: `The changes could not be read: ${state.message}`, tone: 'bad' }]
        : state.blocks.length
          ? state.blocks
          : [{ type: 'text', text: 'No changes left to show, on disk or on its branch.', tone: 'soft' }];
  return {
    id: `changes:${task.id}`,
    title: 'What changed',
    subtitle: task.title,
    tone: 'plain',
    blocks,
    buttons: state?.status === 'error' ? [{ label: 'Try again', look: 'main', action: { type: 'changes', taskId: task.id } }] : []
  };
}

export function buildSheet(id: SheetId, context: SheetContext): Sheet | null {
  const kind = kindOf(id);
  if (id === 'overview') return overviewSheet(context);
  if (kind === 'request') return requestSheet(subjectOf(id), context.tasks);
  const task = context.tasks.find((candidate) => candidate.id === subjectOf(id));
  if (!task) return null;
  if (kind === 'task') return taskSheet(task, context);
  if (kind === 'finished') return finishedSheet(task);
  if (kind === 'changes') return changesSheet(task, context.changes[task.id]);
  return {
    id,
    title: isManagerTask(task.id) ? 'From the manager' : task.title,
    tone: 'plain',
    blocks: visualBlocks(replyOf(task)),
    buttons: []
  };
}
