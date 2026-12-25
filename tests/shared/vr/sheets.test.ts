import test from 'node:test';
import assert from 'node:assert';
import { buildSheet, currentActivity, overviewTitle, taskStatus } from '../../../shared/vr/sheets.js';
import { BoardColumn, BoardTask, PendingQuestion } from '../../../shared/types.js';
import { permission, question, task } from '../../fixtures/boardTasks.js';

const columns = [{ id: 'execute', title: 'In progress' }] as BoardColumn[];
const context = (tasks: BoardTask[]) => ({ tasks, columns, changes: {} });
const tool = (kind: string, rawInput: Record<string, unknown>): BoardTask =>
  task({ runState: 'running', activeTools: [{ startedAt: 1, toolCall: { toolCallId: 't', name: kind, kind, status: 'in_progress', rawInput } }] });

test('the overview title says what matters first', () => {
  assert.equal(overviewTitle([]), 'No tasks yet');
  assert.equal(overviewTitle([task()]), 'Nothing is running');
  assert.equal(overviewTitle([task({ runState: 'running' })]), 'One task running');
  assert.equal(overviewTitle([task({ runState: 'running' }), task({ id: 'B', pendingRequest: question })]), 'One task needs you, 1 running');
});

test('a running task says what it is doing', () => {
  assert.equal(currentActivity(tool('execute', { command: 'npm test -- login' })), 'Running npm test -- login');
  assert.equal(currentActivity(tool('edit', { filePath: '/repo/src/app/App.tsx' })), 'Editing app/App.tsx');
  assert.equal(currentActivity(task({ runState: 'running' })), 'Working');
});

test('a status is the state and a line of why', () => {
  assert.equal(taskStatus(task({ lastTurnOutcome: 'completed', lastMessage: '**Fixed** it.\nMore' })), 'Finished: Fixed it.');
  assert.equal(taskStatus(task({ runState: 'error', error: 'boom' })), 'Failed: boom');
  assert.equal(taskStatus(task({ pendingRequest: permission })), 'Needs you: permission to run bash: npm test');
});

test('the overview lists active tasks, then the recent ones, and counts the rest', () => {
  const tasks = [task({ id: 'R', runState: 'running' }), ...Array.from({ length: 26 }, (_, i) => task({ id: `D${i}`, updatedAt: i }))];
  const sheet = buildSheet('overview', context(tasks))!;
  assert.deepStrictEqual(sheet.blocks.flatMap((b) => (b.type === 'task' ? [b.taskId] : [])).slice(0, 4), ['R', 'D25', 'D24', 'D23']);
  assert.deepStrictEqual(sheet.blocks.at(-1), { type: 'text', tone: 'soft', text: '2 more. Ask for one by name.' });
});

test('a permission sheet shows the whole command and answers with the option pressed', () => {
  const command = `rm -rf build && ${'x'.repeat(400)}`;
  const request = {
    ...permission,
    toolCall: { ...permission.toolCall, rawInput: { command } },
    options: [
      { optionId: 'no', name: 'Reject', kind: 'reject_once' as const },
      { optionId: 'ever', name: 'Always allow', kind: 'allow_always' as const },
      { optionId: 'yes', name: 'Allow once', kind: 'allow_once' as const }
    ]
  };
  const sheet = buildSheet('request:req-1', context([task({ pendingRequest: request })]))!;
  assert.ok(sheet.blocks.some((b) => b.type === 'code' && b.lines[0]!.text === command));
  const reject = sheet.buttons.find((b) => b.label === 'Reject')!;
  assert.equal(reject.look, 'danger');
  assert.equal(sheet.buttons.find((b) => b.label === 'Always allow')!.look, 'quiet');
  assert.equal(sheet.buttons.find((b) => b.label === 'Allow once')!.look, 'main');
  assert.deepStrictEqual(reject.action, { type: 'answer', taskId: 'TASK-1', answer: { kind: 'permission', requestId: 'req-1', optionId: 'no' } });
});

test('a one-field question can be tapped, a longer form is answered by voice', () => {
  const field = { name: 'branch', type: 'string' as const, required: true, options: [{ value: 'm', label: 'main' }] };
  const ask = (fields: PendingQuestion['fields']) =>
    buildSheet('request:q-1', context([task({ pendingRequest: { ...question, fields } })]))!.buttons;
  assert.deepStrictEqual(ask([field]).map((b) => b.label), ['main', 'Skip']);
  const { action } = ask([field])[0]!;
  assert.deepStrictEqual(action.type === 'answer' && action.answer, { kind: 'question', requestId: 'q-1', action: 'accept', content: { branch: 'm' } });
  assert.deepStrictEqual(ask([field, { ...field, name: 'b2' }]).map((b) => b.label), ['Skip']);
  assert.deepStrictEqual(ask([]).map((b) => b.label), ['Skip']);
});

test('a task sheet leads on to the next task and to its changes', () => {
  const tasks = [task({ changeSummary: { files: 2, additions: 1, deletions: 0 } }), task({ id: 'B' })];
  assert.deepStrictEqual(buildSheet('task:TASK-1', context(tasks))!.buttons.map((b) => b.label), ['See what changed', 'Next task', 'All tasks']);
  assert.deepStrictEqual(buildSheet('task:TASK-1', context([task()]))!.buttons.map((b) => b.label), ['All tasks']);
});

test('changes say loading, failed or empty rather than nothing', () => {
  const text = (changes: Parameters<typeof buildSheet>[1]['changes']) => {
    const [block] = buildSheet('changes:TASK-1', { ...context([task()]), changes })!.blocks;
    return block?.type === 'text' ? block.text : '';
  };
  assert.match(text({}), /Reading/);
  assert.match(text({ 'TASK-1': { status: 'error', message: 'no git' } }), /no git/);
  assert.match(text({ 'TASK-1': { status: 'ready', blocks: [] } }), /No changes left/);
});

test('a sheet about a task or request that is gone is no sheet', () => {
  assert.equal(buildSheet('task:nope', context([])), null);
  assert.equal(buildSheet('request:nope', context([task()])), null);
});

test('a task that is held up leads back to its question', () => {
  const [first] = buildSheet('task:TASK-1', context([task({ pendingRequest: question })]))!.buttons;
  assert.deepStrictEqual(first, { label: 'Answer it', look: 'main', action: { type: 'bring', id: 'request:q-1' } });
});

test('a task that has run is idle, not unstarted', () => {
  assert.equal(taskStatus(task({ logs: [], sessionId: 'ses_1' })), 'Idle');
  assert.equal(taskStatus(task({ logs: [], sessionId: undefined })), 'Not started');
});
