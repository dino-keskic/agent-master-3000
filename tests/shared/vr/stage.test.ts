import test from 'node:test';
import assert from 'node:assert';
import { MANAGER_TASK_ID } from '../../../shared/manager/identity.js';
import { MAX_SHEETS, advanceStage, bringForward, createStage, endsTaskTalk, putAway } from '../../../shared/vr/stage.js';
import { permission, question, task } from '../../fixtures/boardTasks.js';

const running = task({ id: 'A', runState: 'running' });
const done = task({ id: 'A', runState: 'idle', lastTurnOutcome: 'completed', lastMessage: 'Done.' });

test('it opens on the overview, and a quiet board changes nothing at all', () => {
  const input = { tasks: [running], paused: true };
  const stage = createStage(input);
  assert.deepStrictEqual(stage.sheets, ['overview']);
  assert.strictEqual(advanceStage(stage, { ...input, tasks: [{ ...running }] }), stage);
});

test('what had already finished before the call is not announced', () => {
  assert.deepStrictEqual(createStage({ tasks: [done], paused: true }).sheets, ['overview']);
});

test('a finished task waits for a pause, then comes to the front', () => {
  let stage = createStage({ tasks: [running], paused: true });
  stage = advanceStage(stage, { tasks: [done], paused: false });
  assert.deepStrictEqual([stage.sheets, stage.waiting], [['overview'], ['A']]);
  stage = advanceStage(stage, { tasks: [done], paused: true });
  assert.deepStrictEqual([stage.sheets, stage.waiting], [['finished:A', 'overview'], []]);
});

test('two finishing together are presented one after the other', () => {
  const b = { ...running, id: 'B' };
  let stage = createStage({ tasks: [running, b], paused: true });
  const after = { tasks: [done, { ...done, id: 'B' }], paused: true };
  stage = advanceStage(stage, after);
  assert.equal(stage.sheets[0], 'finished:A');
  assert.strictEqual(advanceStage(stage, after), stage);
  stage = advanceStage(putAway(stage, 'finished:A'), after);
  assert.deepStrictEqual(stage.sheets, ['finished:B', 'overview']);
});

test('a stopped turn is not a finished one, an error is worth telling', () => {
  const stage = createStage({ tasks: [running], paused: true });
  assert.deepStrictEqual(advanceStage(stage, { tasks: [{ ...done, lastTurnOutcome: 'stopped' }], paused: true }).sheets, ['overview']);
  assert.equal(advanceStage(stage, { tasks: [{ ...running, runState: 'error' }], paused: true }).sheets[0], 'finished:A');
});

test('a task that starts again takes its finished sheet with it', () => {
  let stage = createStage({ tasks: [running], paused: true });
  stage = advanceStage(stage, { tasks: [done], paused: true });
  assert.deepStrictEqual(advanceStage(stage, { tasks: [running], paused: true }).sheets, ['overview']);
});

test('a request interrupts, holds finished work back, and leaves once answered', () => {
  const asking = task({ id: 'B', runState: 'awaiting_input', pendingRequest: permission });
  let stage = createStage({ tasks: [running, { ...asking, runState: 'running', pendingRequest: undefined }], paused: true });
  stage = advanceStage(stage, { tasks: [running, asking], paused: true });
  assert.equal(stage.sheets[0], 'request:req-1');
  stage = advanceStage(stage, { tasks: [done, asking], paused: true });
  assert.equal(stage.sheets[0], 'request:req-1');
  stage = advanceStage(stage, { tasks: [done, task({ id: 'B', runState: 'running' })], paused: true });
  assert.deepStrictEqual(stage.sheets, ['finished:A', 'overview']);
});

test('a request put away stays away', () => {
  const input = { tasks: [task({ id: 'B', runState: 'awaiting_input', pendingRequest: question })], paused: true };
  const stage = putAway(createStage(input), 'request:q-1');
  assert.deepStrictEqual(advanceStage(stage, input).sheets, ['overview']);
});

test('opening a task swaps who is in front, and going back returns the overview', () => {
  const tasks = [done, { ...done, id: 'B' }];
  let stage = createStage({ tasks, paused: true });
  stage = advanceStage(stage, { tasks, openTaskId: 'A', paused: true });
  assert.deepStrictEqual(stage.sheets, ['task:A', 'overview']);
  stage = advanceStage(bringForward(stage, 'changes:A'), { tasks, openTaskId: 'B', paused: true });
  assert.deepStrictEqual(stage.sheets, ['task:B', 'overview']);
  assert.deepStrictEqual(advanceStage(stage, { tasks, paused: true }).sheets, ['overview']);
});

test('the open task does not announce itself, but what it shows comes forward', () => {
  let stage = createStage({ tasks: [running], openTaskId: 'A', paused: true });
  stage = advanceStage(stage, { tasks: [{ ...running, lastMessage: 'x\n---\n- half' }], openTaskId: 'A', paused: true });
  assert.deepStrictEqual(stage.sheets, ['task:A', 'overview']);
  stage = advanceStage(stage, { tasks: [{ ...done, lastMessage: 'Look.\n---\n- one' }], openTaskId: 'A', paused: true });
  assert.deepStrictEqual(stage.sheets, ['reply:A', 'task:A', 'overview']);
});

test('the manager shows things in the overview, and never old ones', () => {
  const manager = task({ id: MANAGER_TASK_ID, lastMessage: 'Hi\n---\n- old' });
  let stage = createStage({ tasks: [manager], paused: true });
  assert.deepStrictEqual(stage.sheets, ['overview']);
  stage = advanceStage(stage, { tasks: [{ ...manager, lastMessage: 'Here\n---\n- new' }], paused: true });
  assert.equal(stage.sheets[0], `reply:${MANAGER_TASK_ID}`);
});

test('an archived task is gone, and the room never fills up', () => {
  const tasks = Array.from({ length: 8 }, (_, i) =>
    task({ id: `T${i}`, runState: 'awaiting_input', pendingRequest: { ...permission, requestId: `r${i}`, askedAt: i } })
  );
  const stage = createStage({ tasks, paused: true });
  assert.equal(stage.sheets.length, MAX_SHEETS);
  assert.deepStrictEqual(stage.sheets.slice(0, 2), ['overview', 'request:r0']);
  assert.ok(!advanceStage(stage, { tasks: [{ ...tasks[0]!, archivedAt: 1 }], paused: true }).sheets.includes('request:r0'));
});

test('only closing the open task itself ends the talk with it', () => {
  assert.equal(endsTaskTalk('task:A', 'A'), true);
  assert.equal(endsTaskTalk('changes:A', 'A'), false);
  assert.equal(endsTaskTalk('overview', undefined), false);
});
