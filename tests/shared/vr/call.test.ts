import test from 'node:test';
import assert from 'node:assert';
import { CallState, captionOf, isPaused, lineMood } from '../../../shared/vr/call.js';

const call = (overrides: Partial<CallState> = {}): CallState => ({ active: true, phase: 'listening', muted: false, ...overrides });

test('the line follows whose turn it is', () => {
  assert.equal(lineMood(call()), 'listening');
  assert.equal(lineMood(call({ phase: 'transcribing' })), 'working');
  assert.equal(lineMood(call({ active: false })), 'off');
  assert.equal(lineMood(call({ muted: true })), 'muted');
  assert.equal(lineMood(call({ muted: true, phase: 'speaking' })), 'speaking');
});

test('finished work is only presented when nobody is mid-sentence', () => {
  assert.equal(isPaused(call()), true);
  assert.equal(isPaused(call({ active: false, phase: 'off' })), true);
  for (const phase of ['hearing', 'transcribing', 'thinking', 'speaking', 'starting'] as const) {
    assert.equal(isPaused(call({ phase })), false, phase);
  }
});

test('the caption says who is on the line and only the spoken part of a reply', () => {
  assert.deepStrictEqual(captionOf(call({ taskTitle: 'Fix login', lastEntry: { role: 'assistant', text: 'All **green**.\n\n---\n- a' } })), {
    status: 'Listening. Talking to: Fix login',
    text: 'All green.',
    fromUser: false,
    bad: false
  });
  assert.match(captionOf(call()).status, /all tasks/);
});

test('a problem is shown instead of the conversation', () => {
  const caption = captionOf(call({ active: false, phase: 'off', error: 'No microphone', lastEntry: { role: 'user', text: 'hi' } }));
  assert.deepStrictEqual([caption.text, caption.bad], ['No microphone', true]);
});
