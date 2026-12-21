import test from 'node:test';
import assert from 'node:assert';
import { BoardTask } from '../../../shared/types.js';
import {
  SPOKEN_TRUNCATION_NOTE,
  createVoiceStreamState,
  flushVoiceTail,
  processVoiceSocketMessage
} from '../../../shared/voice/voiceStream.js';

/** Unit tests verifying race-free voice streaming and spoken length caps across WebSocket updates. */

function makeTask(id: string, runState: BoardTask['runState'] = 'running'): BoardTask {
  return {
    id,
    title: `Task ${id}`,
    columnId: 'in-progress',
    runState,
    prompt: 'Do the thing',
    logs: []
  } as unknown as BoardTask;
}

test('single-sentence reply still speaks and clears turnIdle even when TASK_UPDATED(idle) beats TASK_STATUS_CHANGED(idle)', () => {
  const state = createVoiceStreamState([makeTask('TASK-1', 'running')]);

  const toolEff = processVoiceSocketMessage(
    state,
    {
      type: 'TASK_LOG',
      taskId: 'TASK-1',
      task: makeTask('TASK-1', 'running'),
      log: {
        id: 'tc-1',
        timestamp: 1000,
        type: 'tool_call',
        text: 'Running bash',
        toolCall: { toolCallId: 'tc-1', name: 'bash', status: 'in_progress' }
      }
    },
    { targetTaskId: 'TASK-1', autoAnnounce: true }
  );
  assert.equal(toolEff.activity, 'Running command…');

  const logEff = processVoiceSocketMessage(
    state,
    {
      type: 'TASK_LOG',
      taskId: 'TASK-1',
      task: makeTask('TASK-1', 'running'),
      log: { id: 'msg-1', timestamp: 1100, type: 'agent_say', text: 'Done, all tests pass.' }
    },
    { targetTaskId: 'TASK-1', autoAnnounce: true }
  );
  assert.equal(logEff.activity, null);
  assert.deepEqual(logEff.speak, []);
  assert.equal(logEff.scheduleTailFlushMs, 400);

  const updatedEff = processVoiceSocketMessage(
    state,
    { type: 'TASK_UPDATED', taskId: 'TASK-1', task: makeTask('TASK-1', 'idle') },
    { targetTaskId: 'TASK-1', autoAnnounce: true }
  );
  assert.deepEqual(updatedEff.speak, ['Done, all tests pass.']);
  assert.equal(updatedEff.turnIdle, true);

  const statusEff = processVoiceSocketMessage(
    state,
    { type: 'TASK_STATUS_CHANGED', taskId: 'TASK-1', task: makeTask('TASK-1', 'idle'), status: 'idle' },
    { targetTaskId: 'TASK-1', autoAnnounce: true }
  );
  assert.deepEqual(statusEff.speak, []);
  assert.equal(statusEff.turnIdle, true);
});

test('flushVoiceTail flushes idempotently and TASK_AWAITING_INPUT deduplicates by requestId', () => {
  const task = makeTask('TASK-2', 'running');
  const state = createVoiceStreamState([task]);

  processVoiceSocketMessage(
    state,
    {
      type: 'TASK_LOG',
      taskId: 'TASK-2',
      task,
      log: { id: 'm1', timestamp: 10, type: 'agent_say', text: 'Checking config now.' }
    },
    { targetTaskId: 'TASK-2', autoAnnounce: true }
  );

  assert.deepEqual(flushVoiceTail(state, 'TASK-2'), ['Checking config now.']);
  assert.deepEqual(flushVoiceTail(state, 'TASK-2'), []);

  const permMsg = {
    type: 'TASK_AWAITING_INPUT' as const,
    taskId: 'TASK-2',
    task,
    request: {
      type: 'permission' as const,
      requestId: 'req-42',
      askedAt: 20,
      toolCall: { toolCallId: 't1', name: 'edit', status: 'pending' as const, rawInput: { path: 'a.ts' } },
      options: []
    }
  };
  const firstAlert = processVoiceSocketMessage(state, permMsg, { targetTaskId: 'TASK-1', autoAnnounce: true });
  const dupAlert = processVoiceSocketMessage(state, permMsg, { targetTaskId: 'TASK-1', autoAnnounce: true });
  assert.equal(firstAlert.speak.length, 1);
  assert.equal(dupAlert.speak.length, 0);
});

test('long agent monologues cap spoken output once with SPOKEN_TRUNCATION_NOTE across stream and flush', () => {
  const task = makeTask('TASK-3', 'running');
  const state = createVoiceStreamState([task]);

  const longSentences = [
    'Sentence one passed cleanly.',
    'Sentence two updated the server routes.',
    'Sentence three fixed the retry loop.',
    'Sentence four added unit tests.',
    'Sentence five updated the desktop build.',
    'Sentence six verified the cache.',
    'Sentence seven should stay on screen.',
    'Sentence eight should also stay on screen.'
  ];

  const streamEff = processVoiceSocketMessage(
    state,
    {
      type: 'TASK_LOG',
      taskId: 'TASK-3',
      task,
      log: { id: 'long-1', timestamp: 100, type: 'agent_say', text: longSentences.join(' ') }
    },
    { targetTaskId: 'TASK-3', autoAnnounce: true }
  );

  assert.equal(streamEff.speak.length, 7);
  assert.equal(streamEff.speak[6], SPOKEN_TRUNCATION_NOTE);
  assert.equal(streamEff.scheduleTailFlushMs, undefined);

  const idleEff = processVoiceSocketMessage(
    state,
    { type: 'TASK_STATUS_CHANGED', taskId: 'TASK-3', task: makeTask('TASK-3', 'idle'), status: 'idle' },
    { targetTaskId: 'TASK-3', autoAnnounce: true }
  );
  assert.deepEqual(idleEff.speak, []);
  assert.equal(flushVoiceTail(state, 'TASK-3').length, 0);
});

test('semantic ignore sentinel suppresses partial chunks, speech, entries, and tail flush', () => {
  const task = makeTask('TASK-4', 'running');
  const state = createVoiceStreamState([task]);

  for (const partial of ['[', '[[', '[[AM3000_NO']) {
    const pEff = processVoiceSocketMessage(
      state,
      {
        type: 'TASK_LOG',
        taskId: 'TASK-4',
        task,
        log: { id: 'ign-1', timestamp: 1, type: 'agent_say', text: partial }
      },
      { targetTaskId: 'TASK-4', autoAnnounce: true }
    );
    assert.deepEqual(pEff.speak, []);
    assert.deepEqual(pEff.entries, []);
  }

  const finalEff = processVoiceSocketMessage(
    state,
    {
      type: 'TASK_LOG',
      taskId: 'TASK-4',
      task,
      log: { id: 'ign-1', timestamp: 2, type: 'agent_say', text: '[[AM3000_NO_REPLY]]' }
    },
    { targetTaskId: 'TASK-4', autoAnnounce: true }
  );
  assert.equal(finalEff.ignoredReply, true);
  assert.deepEqual(finalEff.speak, []);
  assert.deepEqual(finalEff.entries, []);

  const idleEff = processVoiceSocketMessage(
    state,
    { type: 'TASK_STATUS_CHANGED', taskId: 'TASK-4', task: makeTask('TASK-4', 'idle'), status: 'idle' },
    { targetTaskId: 'TASK-4', autoAnnounce: true }
  );
  assert.deepEqual(idleEff.speak, []);
});

test('userSpeaking suppresses background TASK_STATUS_CHANGED speech announcements', () => {
  const bgTask = makeTask('TASK-9', 'running');
  const state = createVoiceStreamState([bgTask]);

  const eff = processVoiceSocketMessage(
    state,
    { type: 'TASK_STATUS_CHANGED', taskId: 'TASK-9', task: makeTask('TASK-9', 'idle'), status: 'idle' },
    { targetTaskId: 'TASK-1', autoAnnounce: true, userSpeaking: true }
  );
  assert.deepEqual(eff.speak, []);
  assert.equal(eff.entries.length, 1);
  assert.match(eff.entries[0]?.text ?? '', /finished\./);
});

test('DCP-wrapped [[AM3000_NO_REPLY]] stays silent across stream and flush; real replies drop DCP tags', () => {
  const task = makeTask('TASK-10', 'running');
  const state = createVoiceStreamState([task]);
  const dcpIgnore = [
    '[[AM3000_NO_REPLY]]',
    '',
    '<dcp-system-reminder> Evaluate the conversation for compressible ranges.',
    '',
    'If any messages are cleanly closed and unlikely to be needed again, use the compress tool on them.',
    '</dcp-system-reminder>',
    '',
    '@113@'
  ].join('\n');

  const partialEff = processVoiceSocketMessage(
    state,
    {
      type: 'TASK_LOG',
      taskId: 'TASK-10',
      task,
      log: { id: 'dcp-1', timestamp: 1, type: 'agent_say', text: '[[AM3000_NO_REPLY]]\n\n<dcp-system-reminder> Evaluate' }
    },
    { targetTaskId: 'TASK-10', autoAnnounce: true }
  );
  assert.equal(partialEff.ignoredReply, true);
  assert.deepEqual(partialEff.speak, []);
  assert.deepEqual(partialEff.entries, []);

  const finalEff = processVoiceSocketMessage(
    state,
    {
      type: 'TASK_LOG',
      taskId: 'TASK-10',
      task,
      log: { id: 'dcp-1', timestamp: 2, type: 'agent_say', text: dcpIgnore }
    },
    { targetTaskId: 'TASK-10', autoAnnounce: true }
  );
  assert.equal(finalEff.ignoredReply, true);
  assert.deepEqual(finalEff.speak, []);
  assert.deepEqual(finalEff.entries, []);
  assert.deepEqual(flushVoiceTail(state, 'TASK-10'), []);

  const realEff = processVoiceSocketMessage(
    state,
    {
      type: 'TASK_LOG',
      taskId: 'TASK-10',
      task,
      log: {
        id: 'dcp-2',
        timestamp: 3,
        type: 'agent_say',
        text: 'Fixed the auth bug.\n\n<dcp-system-reminder>Compress earlier context.</dcp-system-reminder>\n@114@'
      }
    },
    { targetTaskId: 'TASK-10', autoAnnounce: true }
  );
  assert.deepEqual(realEff.speak, ['Fixed the auth bug.']);
  assert.deepEqual(realEff.entries.map((e) => e.text), ['Fixed the auth bug.']);
  assert.deepEqual(flushVoiceTail(state, 'TASK-10'), []);
});
