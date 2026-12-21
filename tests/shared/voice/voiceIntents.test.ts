import test from 'node:test';
import assert from 'node:assert';
import {
  formatBoardAnnouncement,
  matchVoiceIntent,
  pickPermissionOptionId
} from '../../../shared/voice/voiceIntents.js';
import { BoardTask, PendingPermission } from '../../../shared/types.js';

/** Unit tests for fast-path spoken commands, permission choices, and board announcements. */

test('matchVoiceIntent resolves short permission, stop, and exit phrases without hijacking prompts', () => {
  assert.deepEqual(
    matchVoiceIntent('Allow.', { hasPendingPermission: true, isTargetRunning: true }),
    { type: 'permission', approve: true, always: false }
  );
  assert.deepEqual(
    matchVoiceIntent('Always allow!', { hasPendingPermission: true, isTargetRunning: true }),
    { type: 'permission', approve: true, always: true }
  );
  assert.deepEqual(
    matchVoiceIntent('Deny', { hasPendingPermission: true, isTargetRunning: true }),
    { type: 'permission', approve: false, always: false }
  );
  assert.deepEqual(
    matchVoiceIntent('Stop it', { hasPendingPermission: false, isTargetRunning: true }),
    { type: 'stop' }
  );
  assert.deepEqual(
    matchVoiceIntent('End voice', { hasPendingPermission: false, isTargetRunning: false }),
    { type: 'end_voice' }
  );

  // Full conversational prompt mentioning "yes" or "stop" must pass through to the agent.
  assert.equal(
    matchVoiceIntent('Yes, can you also stop caching invalid results and add tests?', {
      hasPendingPermission: true,
      isTargetRunning: true
    }),
    null
  );
});

test('pickPermissionOptionId picks allow_once, allow_always, or reject_once', () => {
  const req: PendingPermission = {
    type: 'permission',
    requestId: 'req-1',
    askedAt: 1000,
    toolCall: { toolCallId: 'tc-1', name: 'bash', status: 'pending', rawInput: { command: 'npm test' } },
    options: [
      { optionId: 'opt-reject', name: 'Deny', kind: 'reject_once' },
      { optionId: 'opt-once', name: 'Allow once', kind: 'allow_once' },
      { optionId: 'opt-always', name: 'Always allow', kind: 'allow_always' }
    ]
  };

  assert.equal(pickPermissionOptionId(req, true, false), 'opt-once');
  assert.equal(pickPermissionOptionId(req, true, true), 'opt-always');
  assert.equal(pickPermissionOptionId(req, false, false), 'opt-reject');
});

test('formatBoardAnnouncement builds spoken alerts without reciting ticket keys or flag-heavy shell commands', () => {
  const task = {
    id: 'TASK-4',
    title: 'PROJ-42: Fix auth bug (PR #9605)',
    columnId: 'in-progress',
    runState: 'running',
    prompt: 'Fix it',
    logs: []
  } as unknown as BoardTask;

  const permAlert = formatBoardAnnouncement(
    {
      type: 'TASK_AWAITING_INPUT',
      taskId: 'TASK-4',
      task,
      request: {
        type: 'permission',
        requestId: 'r1',
        askedAt: 1000,
        toolCall: { toolCallId: 't1', name: 'bash', status: 'pending', rawInput: { command: 'npm test' } },
        options: []
      }
    },
    task,
    'TASK-4'
  );
  assert.equal(permAlert?.text, 'Fix auth bug needs permission to run bash: npm test. Say allow or deny.');

  const noisyBashAlert = formatBoardAnnouncement(
    {
      type: 'TASK_AWAITING_INPUT',
      taskId: 'TASK-4',
      task,
      request: {
        type: 'permission',
        requestId: 'r2',
        askedAt: 1001,
        toolCall: {
          toolCallId: 't2',
          name: 'bash',
          status: 'pending',
          rawInput: { command: 'gh pr view 9605 --json title,url && curl -s https://example.com' }
        },
        options: []
      }
    },
    task,
    'TASK-4'
  );
  assert.equal(noisyBashAlert?.text, 'Fix auth bug needs permission to run a shell command. Say allow or deny.');

  const errAlert = formatBoardAnnouncement(
    { type: 'ERROR', taskId: 'TASK-4', task, message: 'ACP process died' },
    task,
    'TASK-4'
  );
  assert.equal(errAlert?.text, 'Fix auth bug hit an error: ACP process died');

  // Background task finishing triggers announcement including cleaned agent response; focused task already spoke its answer cleanly.
  const bgDone = formatBoardAnnouncement(
    { type: 'TASK_STATUS_CHANGED', taskId: 'TASK-4', task, status: 'idle' },
    task,
    'TASK-1'
  );
  assert.equal(bgDone?.text, 'Fix auth bug finished.');

  const bgWithResponse = formatBoardAnnouncement(
    {
      type: 'TASK_STATUS_CHANGED',
      taskId: 'TASK-4',
      task: {
        ...task,
        lastTurnOutcome: 'completed',
        turnLastMessage: 'Fixed [PR #9605](https://github.com/org/repo/pull/9605) in `voiceIntents.ts` and verified **14 tests pass**.'
      },
      status: 'idle'
    },
    task,
    'TASK-1'
  );
  assert.equal(bgWithResponse?.text, 'Fix auth bug finished: Fixed the PR in voiceIntents.ts and verified 14 tests pass.');

  for (const outcome of ['stopped', 'opened', 'no_update'] as const) {
    assert.equal(
      formatBoardAnnouncement(
        {
          type: 'TASK_STATUS_CHANGED',
          taskId: 'TASK-4',
          task: { ...task, lastTurnOutcome: outcome, lastMessage: 'Stale reply' },
          status: 'idle'
        },
        task,
        'TASK-1'
      ),
      null
    );
  }

  assert.equal(
    formatBoardAnnouncement(
      {
        type: 'TASK_STATUS_CHANGED',
        taskId: 'TASK-4',
        task: { ...task, lastTurnOutcome: 'completed', turnLastMessage: '[[AM3000_NO_REPLY]]' },
        status: 'idle'
      },
      task,
      'TASK-1'
    ),
    null
  );

  const focusedDone = formatBoardAnnouncement(
    { type: 'TASK_STATUS_CHANGED', taskId: 'TASK-4', task, status: 'idle' },
    task,
    'TASK-4'
  );
  assert.equal(focusedDone, null);

  const managerDone = formatBoardAnnouncement(
    { type: 'TASK_STATUS_CHANGED', taskId: 'MANAGER', task: { ...task, id: 'MANAGER' }, status: 'idle' },
    task,
    'TASK-1'
  );
  assert.equal(managerDone, null);

  const qAlert = formatBoardAnnouncement(
    {
      type: 'TASK_AWAITING_INPUT',
      taskId: 'TASK-4',
      task,
      request: {
        type: 'question',
        requestId: 'q1',
        askedAt: 1002,
        message: 'Which environment should I deploy to?',
        mode: 'form',
        fields: [
          {
            name: 'env',
            type: 'string',
            title: 'Target environment',
            required: true,
            options: [
              { value: 'staging', label: 'Staging' },
              { value: 'production', label: 'Production' }
            ]
          }
        ]
      }
    },
    task,
    'TASK-4'
  );
  assert.equal(
    qAlert?.text,
    'Fix auth bug asks: Which environment should I deploy to? Target environment. Options are Staging, or Production.'
  );
});
