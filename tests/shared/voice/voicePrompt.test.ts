import test from 'node:test';
import assert from 'node:assert';
import {
  VOICE_IGNORE_SENTINEL,
  VOICE_PROMPT_CLOSE,
  VOICE_PROMPT_OPEN,
  VOICE_STYLE_INSTRUCTIONS,
  buildVoiceScreenContext,
  isVoiceIgnorePrefix,
  isVoiceIgnoreReply,
  resolveOpenWorkerTaskIds,
  stripVoicePrompt,
  wrapVoicePrompt
} from '../../../shared/voice/voicePrompt.js';
import { BoardColumn, BoardTask } from '../../../shared/types.js';

/** Unit tests for voice-mode prompt wrapping, screen context, and clean history stripping. */

test('wrapVoicePrompt appends voice instructions and round-trips through stripVoicePrompt', () => {
  const wrapped = wrapVoicePrompt('What PRs are ready for review?');
  assert.ok(wrapped.startsWith('What PRs are ready for review?'));
  assert.ok(wrapped.includes(VOICE_PROMPT_OPEN));
  assert.ok(wrapped.includes(VOICE_PROMPT_CLOSE));
  assert.ok(wrapped.includes(VOICE_STYLE_INSTRUCTIONS));
  assert.equal(stripVoicePrompt(wrapped), 'What PRs are ready for review?');

  const withContext = wrapVoicePrompt('Any blockers right now?', 'Board Manager briefing.');
  assert.ok(withContext.includes('Board Manager briefing.'));
  assert.ok(withContext.includes(VOICE_STYLE_INSTRUCTIONS));
  assert.equal(stripVoicePrompt(withContext), 'Any blockers right now?');
});

test('wrapVoicePrompt is idempotent across repeated wrapping', () => {
  const once = wrapVoicePrompt('Summarize open tasks.', 'Briefing text');
  const twice = wrapVoicePrompt(once, 'Briefing text');
  assert.equal(twice, once);
  assert.equal(stripVoicePrompt(twice), 'Summarize open tasks.');
});

test('stripVoicePrompt handles normal prompts, empty strings, and truncated sentinel tails', () => {
  assert.equal(stripVoicePrompt('Fix the header spacing'), 'Fix the header spacing');
  assert.equal(stripVoicePrompt('  '), '');
  assert.equal(stripVoicePrompt(wrapVoicePrompt('')), '');

  const truncated = `Check the build status\n\n${VOICE_PROMPT_OPEN}\n[Voice conversation mode]\ntruncated without closing`;
  assert.equal(stripVoicePrompt(truncated), 'Check the build status');
});

test('isVoiceIgnoreReply and isVoiceIgnorePrefix detect semantic no-reply sentinel cleanly', () => {
  assert.ok(VOICE_STYLE_INSTRUCTIONS.includes(VOICE_IGNORE_SENTINEL));
  assert.equal(isVoiceIgnoreReply(VOICE_IGNORE_SENTINEL), true);
  assert.equal(isVoiceIgnoreReply('`[[AM3000_NO_REPLY]]`.'), true);
  assert.equal(
    isVoiceIgnoreReply(
      '[[AM3000_NO_REPLY]]\n\n<dcp-system-reminder> Evaluate the conversation.\n</dcp-system-reminder>\n\n@113@'
    ),
    true
  );
  assert.equal(
    isVoiceIgnoreReply('[[AM3000_NO_REPLY]]\n\n<dcp-system-reminder> streaming unclosed'),
    true
  );
  assert.equal(isVoiceIgnoreReply('All tests pass.'), false);

  assert.equal(isVoiceIgnorePrefix('['), true);
  assert.equal(isVoiceIgnorePrefix('[[AM3000_NO'), true);
  assert.equal(isVoiceIgnorePrefix('[App.tsx](file:///a)'), false);
  assert.equal(isVoiceIgnorePrefix('Done.'), false);
});

test('wrapVoicePrompt directs manager sessions to agent-master-3000-manager', () => {
  const managerWrapped = wrapVoicePrompt('Send this to the release task', undefined, { manager: true });
  assert.ok(managerWrapped.includes('agent-master-3000-manager'));
  assert.equal(stripVoicePrompt(managerWrapped), 'Send this to the release task');

  const taskWrapped = wrapVoicePrompt('Run tests', undefined, { manager: false });
  assert.ok(!taskWrapped.includes('agent-master-3000-manager'));
  assert.equal(stripVoicePrompt(taskWrapped), 'Run tests');
});

test('resolveOpenWorkerTaskIds and buildVoiceScreenContext capture open tasks and routing rules', () => {
  assert.deepEqual(resolveOpenWorkerTaskIds(['MANAGER', 'TASK-7', 'TASK-8'], 'MANAGER'), {
    focusedId: 'TASK-7',
    otherIds: ['TASK-8']
  });
  assert.deepEqual(resolveOpenWorkerTaskIds(['TASK-7', 'TASK-8'], 'TASK-8'), {
    focusedId: 'TASK-8',
    otherIds: ['TASK-7']
  });

  const columns: BoardColumn[] = [
    { id: 'execute', title: 'Execute', prompt: '', autoRun: false }
  ];
  const tasks = [
    {
      id: 'MANAGER',
      title: 'Manager',
      columnId: 'execute',
      runState: 'idle',
      prompt: '',
      logs: [],
      createdAt: 1,
      updatedAt: 1
    },
    {
      id: 'TASK-7',
      title: 'Refactor auth middleware',
      columnId: 'execute',
      projectName: 'api-core',
      runState: 'idle',
      turnLastMessage: 'Added JWT leeway handling and verified all 18 tests pass.',
      prompt: 'Fix JWT',
      logs: [],
      createdAt: 1,
      updatedAt: 2
    },
    {
      id: 'TASK-8',
      title: 'Update docs',
      columnId: 'execute',
      runState: 'running',
      prompt: 'Docs',
      logs: [],
      createdAt: 1,
      updatedAt: 3
    }
  ] as unknown as BoardTask[];

  const ctx = buildVoiceScreenContext(tasks, columns, 'MANAGER', ['MANAGER', 'TASK-7', 'TASK-8']);
  assert.ok(ctx.includes('TASK-7 ("Refactor auth middleware")'));
  assert.ok(ctx.includes('api-core'));
  assert.ok(ctx.includes('Added JWT leeway handling and verified all 18 tests pass.'));
  assert.ok(ctx.includes('TASK-8 ("Update docs", running)'));
  assert.ok(ctx.includes('prompt_task'));
  assert.ok(ctx.includes('task_detail'));

  const overviewCtx = buildVoiceScreenContext(tasks, columns, undefined, []);
  assert.ok(overviewCtx.includes('board overview'));
});
