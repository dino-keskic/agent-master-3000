import test from 'node:test';
import assert from 'node:assert';
import { activeThoughtId, foldSteps, stepsSummary } from '../../../shared/transcript/steps.js';
import { TaskLogItem, ToolCallStatus } from '../../../shared/types.js';

/** A run of tool calls between two messages reads as one line. */

let seq = 0;
function say(type: 'user_say' | 'agent_say' | 'thought', text = 'x'): TaskLogItem {
  return { id: `l${++seq}`, timestamp: seq, type, text };
}
function call(name: string, status: ToolCallStatus = 'completed', kind?: string): TaskLogItem {
  const id = `l${++seq}`;
  return { id, timestamp: seq, type: 'tool_call', text: '', toolCall: { toolCallId: id, name, status, kind } };
}

test('consecutive calls fold into one block with a tally and thoughts split adjacent runs', () => {
  const logs = [say('user_say'), call('read'), call('read'), say('thought'), call('edit'), call('bash'), say('agent_say')];
  const blocks = foldSteps(logs);
  assert.deepStrictEqual(blocks.map((block) => block.kind), ['entry', 'steps', 'entry', 'steps', 'entry']);

  const firstSteps = blocks[1];
  assert.ok(firstSteps?.kind === 'steps');
  assert.strictEqual(firstSteps.index, 1);
  assert.strictEqual(firstSteps.logs.length, 2);
  assert.strictEqual(firstSteps.summary, '2 steps · read 2 files');
  assert.strictEqual(firstSteps.live, false);

  const thought = blocks[2];
  assert.ok(thought?.kind === 'entry');
  assert.strictEqual(thought.log.type, 'thought');
  assert.strictEqual(thought.index, 3);

  const secondSteps = blocks[3];
  assert.ok(secondSteps?.kind === 'steps');
  assert.strictEqual(secondSteps.index, 4);
  assert.strictEqual(secondSteps.logs.length, 2);
  assert.strictEqual(secondSteps.summary, '2 steps · edited 1, ran 1 command');
  assert.strictEqual(secondSteps.live, false);
});

test('a single call stays as it is', () => {
  const blocks = foldSteps([say('user_say'), say('thought'), call('grep'), say('agent_say')]);
  assert.deepStrictEqual(blocks.map((block) => block.kind), ['entry', 'entry', 'entry', 'entry']);
  assert.deepStrictEqual(blocks.map((block) => block.index), [0, 1, 2, 3]);
});

test('a subagent call is a doorway and is never folded away', () => {
  const blocks = foldSteps([call('read'), call('read'), call('task'), call('read')]);
  assert.deepStrictEqual(blocks.map((block) => block.kind), ['steps', 'entry', 'entry']);
});

test('a run still in flight is live, and failures are counted', () => {
  const [block] = foldSteps([call('read', 'failed'), call('bash', 'in_progress')]);
  assert.ok(block?.kind === 'steps');
  assert.strictEqual(block.live, true);
  assert.strictEqual(block.failed, 1);
});

test('unnamed tools fall back to the kind the agent reported', () => {
  assert.strictEqual(stepsSummary([call('mcp_thing', 'completed', 'fetch'), call('odd')]), '2 steps · fetched 1 page, 1 other call');
});

test('activeThoughtId returns streaming thought while running', () => {
  const thought = say('thought', 'Exploring codebase');
  assert.strictEqual(activeThoughtId([say('user_say'), thought], 'running'), thought.id);
});

test('activeThoughtId returns latest thought followed by tool calls while running', () => {
  const older = say('thought', 'First thought');
  const latest = say('thought', 'Second thought');
  const logs = [say('user_say'), older, call('read'), latest, call('grep'), call('bash', 'in_progress')];
  assert.strictEqual(activeThoughtId(logs, 'running'), latest.id);
});

test('activeThoughtId stays active while awaiting_input', () => {
  const thought = say('thought', 'Need confirmation before running command');
  const logs = [say('user_say'), thought, call('bash', 'in_progress')];
  assert.strictEqual(activeThoughtId(logs, 'awaiting_input'), thought.id);
});

test('activeThoughtId clears after agent_say', () => {
  const logs = [say('user_say'), say('thought', 'Thinking'), call('read'), say('agent_say', 'Here is the answer')];
  assert.strictEqual(activeThoughtId(logs, 'running'), undefined);
});

test('activeThoughtId clears after user_say', () => {
  const logs = [say('thought', 'Previous turn thought'), say('user_say', 'Follow up')];
  assert.strictEqual(activeThoughtId(logs, 'running'), undefined);
});

test('activeThoughtId is undefined when idle or error', () => {
  const logs = [say('user_say'), say('thought', 'Done')];
  assert.strictEqual(activeThoughtId(logs, 'idle'), undefined);
  assert.strictEqual(activeThoughtId(logs, 'error'), undefined);
});

test('activeThoughtId skips blank thoughts', () => {
  const valid = say('thought', 'Real reasoning');
  const blank = say('thought', '  \n\t ');
  assert.strictEqual(activeThoughtId([say('user_say'), valid, blank], 'running'), valid.id);
  assert.strictEqual(activeThoughtId([say('user_say'), blank], 'running'), undefined);
});
