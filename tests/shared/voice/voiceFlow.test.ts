import test from 'node:test';
import assert from 'node:assert';
import { DEFAULT_VAD_CONFIG, createVadState, stepVad } from '../../../shared/voice/vad.js';
import {
  SPOKEN_TRUNCATION_NOTE,
  createVoiceStreamState,
  processVoiceSocketMessage
} from '../../../shared/voice/voiceStream.js';
import { planVoiceTurn } from '../../../shared/voice/voiceTurnPlan.js';
import { QuestionDraft } from '../../../shared/voice/voiceQuestion.js';
import { BoardTask, PendingQuestion } from '../../../shared/types.js';

/** End-to-end pure flow tests across VAD sensitivity, barge-in, Manager Q&A, and blocked question prompts. */

function makeToneFrame(rms: number, sampleRate = 16_000, durationMs = 20): Float32Array {
  const count = Math.round((sampleRate * durationMs) / 1000);
  const frame = new Float32Array(count);
  frame.fill(rms);
  return frame;
}

function makeTask(id: string, overrides: Partial<BoardTask> = {}): BoardTask {
  return {
    id,
    title: overrides.title || id,
    description: '',
    prompt: 'work',
    columnId: 'execute',
    runState: 'idle',
    logs: [],
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  } as BoardTask;
}

test('Scenario 1: soft speech reliably triggers VAD and short noise bursts do not dispatch prompts', () => {
  let state = createVadState(0.004);
  const actions: string[] = [];

  // Feed 300ms of soft speech (`rms = 0.011`) followed by a 700ms thinking pause and final silence:
  for (let i = 0; i < 15; i++) {
    const step = stepVad(state, makeToneFrame(0.011), 16_000, { ttsPlaying: false });
    state = step.state;
    actions.push(...step.actions.map((a) => a.type));
  }
  assert.ok(actions.includes('speech_start'), 'soft conversational speech must start VAD');

  let emittedSamples: Float32Array | undefined;
  for (let i = 0; i < 35; i++) {
    const step = stepVad(state, makeToneFrame(0.003), 16_000, { ttsPlaying: false });
    state = step.state;
    const utt = step.actions.find((a) => a.type === 'utterance');
    if (utt?.type === 'utterance') emittedSamples = utt.samples;
  }
  assert.equal(state.speaking, true, 'a 700ms thinking pause should not prematurely cut off speech');
  assert.equal(emittedSamples, undefined);

  for (let i = 0; i < 20; i++) {
    const step = stepVad(state, makeToneFrame(0.003), 16_000, { ttsPlaying: false });
    state = step.state;
    const utt = step.actions.find((a) => a.type === 'utterance');
    if (utt?.type === 'utterance') emittedSamples = utt.samples;
  }
  assert.ok(emittedSamples && emittedSamples.length > 0, 'soft speech must emit a complete utterance');

  // Punctuation-only, cough annotations, fillers, and casual idle noise/backchannels are all ignored:
  for (const nonsense of [
    '...',
    '[cough]',
    'uhh hmm',
    'ahem',
    'khh',
    'you',
    'sorry',
    'thank you for watching',
    'And yeah.',
    'Yeah, okay.',
    'Oh, alright.'
  ]) {
    const ignored = planVoiceTurn({
      transcript: nonsense,
      scope: 'manager',
      tasks: [],
      questionDrafts: new Map(),
      bargedIn: false,
      now: 10_000
    });
    assert.equal(ignored.kind, 'ignore', `expected "${nonsense}" to be ignored`);
  }

  // Real spoken commands still trigger prompts cleanly:
  const valid = planVoiceTurn({
    transcript: 'Check what failed on the build',
    scope: 'manager',
    tasks: [],
    questionDrafts: new Map(),
    bargedIn: false,
    now: 10_000
  });
  assert.equal(valid.kind, 'send_prompt');
});

test('Scenario 2: Manager speech strips PR numbers, links, and --- footers while capping long monologues', () => {
  const manager = makeTask('MANAGER', { title: 'Manager', runState: 'running' });
  const stream = createVoiceStreamState([manager]);

  const rawMarkdown = [
    'Two pull requests are ready: [PR #9605](https://github.com/org/repo/pull/9605) fixed auth in `shared/voice/voicePrompt.ts#L10`, and `TASK-42` updated the build in commit `a1b02ea` (+88/-12).',
    'Everything passed tests cleanly.',
    '',
    '---',
    '- PR #9605: https://github.com/org/repo/pull/9605',
    '- Task TASK-42: https://linear.app/team/TASK-42'
  ].join('\n');

  const logEff = processVoiceSocketMessage(
    stream,
    {
      type: 'TASK_LOG',
      taskId: 'MANAGER',
      task: manager,
      log: { id: 'm1', timestamp: 1, type: 'agent_say', text: rawMarkdown }
    },
    { targetTaskId: 'MANAGER', autoAnnounce: true }
  );
  const idleEff = processVoiceSocketMessage(
    stream,
    { type: 'TASK_STATUS_CHANGED', taskId: 'MANAGER', task: { ...manager, runState: 'idle' }, status: 'idle' },
    { targetTaskId: 'MANAGER', autoAnnounce: true }
  );

  const spoken = [...logEff.speak, ...idleEff.speak].join(' ');
  assert.ok(!spoken.includes('9605'));
  assert.ok(!spoken.includes('TASK-42'));
  assert.ok(!spoken.includes('https://'));
  assert.ok(!spoken.includes('a1b02ea'));
  assert.ok(spoken.includes('Two pull requests are ready'));
  assert.ok(spoken.includes('voicePrompt.ts'));

  // Multi-sentence monologue stops cleanly with SPOKEN_TRUNCATION_NOTE:
  const stream2 = createVoiceStreamState([manager]);
  const longText = Array.from({ length: 10 }, (_, idx) => `Point number ${idx + 1} completed successfully.`).join(' ');
  const eff2 = processVoiceSocketMessage(
    stream2,
    {
      type: 'TASK_LOG',
      taskId: 'MANAGER',
      task: manager,
      log: { id: 'm2', timestamp: 2, type: 'agent_say', text: longText }
    },
    { targetTaskId: 'MANAGER', autoAnnounce: true }
  );
  assert.equal(eff2.speak[eff2.speak.length - 1], SPOKEN_TRUNCATION_NOTE);
});

test('Scenario 3: Task blocked on question tool reads options aloud and resolves user spoken reply step by step', () => {
  const question: PendingQuestion = {
    type: 'question',
    requestId: 'q-deploy',
    askedAt: 1000,
    message: 'Deployment confirmation needed',
    mode: 'form',
    fields: [
      {
        name: 'target',
        type: 'string',
        title: 'Which environment?',
        required: true,
        options: [
          { value: 'staging', label: 'Staging' },
          { value: 'prod', label: 'Production' }
        ]
      },
      { name: 'dryRun', type: 'boolean', title: 'Dry run first?', required: true }
    ]
  };
  const deployTask = makeTask('TASK-5', {
    title: 'TASK-5: Deploy API (PR #41)',
    runState: 'awaiting_input',
    pendingRequest: question
  });

  const stream = createVoiceStreamState([deployTask]);
  const promptEff = processVoiceSocketMessage(
    stream,
    { type: 'TASK_AWAITING_INPUT', taskId: 'TASK-5', task: deployTask, request: question },
    { targetTaskId: 'TASK-5', autoAnnounce: false }
  );
  assert.equal(promptEff.askedQuestionTaskId, 'TASK-5');
  assert.equal(
    promptEff.speak[0],
    'Deploy API asks: Deployment confirmation needed. Which environment? Options are Staging, or Production.'
  );

  // User speaks unclear choice -> asks clarifying question without queuing promptTask:
  const drafts = new Map<string, QuestionDraft>();
  const badPlan = planVoiceTurn({
    transcript: 'not sure yet',
    scope: 'task',
    targetTask: deployTask,
    tasks: [deployTask],
    lastQuestionTaskId: 'TASK-5',
    lastQuestionAt: 2000,
    questionDrafts: drafts,
    bargedIn: false,
    now: 2500
  });
  assert.equal(badPlan.kind, 'answer_question');
  if (badPlan.kind === 'answer_question') assert.equal(badPlan.outcome.kind, 'unclear');

  // Step 1: User says "Staging" -> partial draft saved, prompts for field 2:
  const step1 = planVoiceTurn({
    transcript: 'Staging',
    scope: 'task',
    targetTask: deployTask,
    tasks: [deployTask],
    lastQuestionTaskId: 'TASK-5',
    lastQuestionAt: 2000,
    questionDrafts: drafts,
    bargedIn: false,
    now: 3000
  });
  assert.equal(step1.kind, 'answer_question');
  if (step1.kind === 'answer_question') {
    assert.equal(step1.outcome.kind, 'partial');
    if (step1.outcome.kind === 'partial') {
      drafts.set(step1.requestId, step1.outcome.draft);
      assert.equal(step1.outcome.followUpPrompt, 'Got Staging. Dry run first? Say yes or no.');
    }
  }

  // Step 2: User says "No" -> full answer payload ready for `/api/tasks/:id/respond`:
  const step2 = planVoiceTurn({
    transcript: 'No',
    scope: 'task',
    targetTask: deployTask,
    tasks: [deployTask],
    lastQuestionTaskId: 'TASK-5',
    lastQuestionAt: 2000,
    questionDrafts: drafts,
    bargedIn: false,
    now: 4000
  });
  assert.equal(step2.kind, 'answer_question');
  if (step2.kind === 'answer_question') {
    assert.equal(step2.outcome.kind, 'resolved');
    if (step2.outcome.kind === 'resolved') {
      assert.deepEqual(step2.outcome.answer, {
        kind: 'question',
        requestId: 'q-deploy',
        action: 'accept',
        content: { target: 'staging', dryRun: false }
      });
    }
  }
});

test('Scenario 4: Manager scope supports both fast-path question replies and conversational Manager routing + barge-in', () => {
  const manager = makeTask('MANAGER', { title: 'Manager', runState: 'running' });
  const workerQ: PendingQuestion = {
    type: 'question',
    requestId: 'q-1',
    askedAt: 1000,
    message: 'Pick release channel',
    mode: 'form',
    fields: [
      {
        name: 'channel',
        type: 'string',
        required: true,
        options: [
          { value: 'beta', label: 'Beta' },
          { value: 'stable', label: 'Stable' }
        ]
      }
    ]
  };
  const worker = makeTask('TASK-9', {
    title: 'Release app',
    runState: 'awaiting_input',
    pendingRequest: workerQ
  });

  // Short direct option answer immediately after announcement fast-paths straight to respond:
  const direct = planVoiceTurn({
    transcript: 'Beta',
    scope: 'manager',
    targetTask: manager,
    tasks: [manager, worker],
    lastQuestionTaskId: 'TASK-9',
    lastQuestionAt: 1000,
    questionDrafts: new Map(),
    bargedIn: false,
    now: 4000
  });
  assert.equal(direct.kind, 'answer_question');
  assert.equal(direct.kind === 'answer_question' ? direct.taskId : '', 'TASK-9');

  // Conversational instruction routes to Manager (and interrupts if user barged in mid-monologue):
  const toManager = planVoiceTurn({
    transcript: 'Check what tests failed before answering and tell me why',
    scope: 'manager',
    targetTask: manager,
    tasks: [manager, worker],
    lastQuestionTaskId: 'TASK-9',
    lastQuestionAt: 1000,
    questionDrafts: new Map(),
    bargedIn: true,
    now: 5000
  });
  assert.deepEqual(toManager, {
    kind: 'send_prompt',
    taskId: 'MANAGER',
    prompt: 'Check what tests failed before answering and tell me why',
    interruptFirst: true,
    createManager: false
  });

  // Verify barge-in fires from VAD when user speaks loudly over active TTS:
  let vad = createVadState(0.004);
  const loudChunks = Math.ceil(DEFAULT_VAD_CONFIG.bargeInHoldMs / 20) + 1;
  let sawBargeIn = false;
  for (let i = 0; i < loudChunks; i++) {
    const res = stepVad(vad, makeToneFrame(DEFAULT_VAD_CONFIG.minBargeInRms + 0.02), 16_000, {
      ttsPlaying: true
    });
    vad = res.state;
    if (res.actions.some((a) => a.type === 'barge_in')) sawBargeIn = true;
  }
  assert.equal(sawBargeIn, true);
});

test('Scenario 5: Manager scope prioritizes the open focused worker task for direct replies', () => {
  const manager = makeTask('MANAGER', { title: 'Manager', runState: 'idle' });
  const backgroundWorker = makeTask('TASK-3', {
    title: 'Background task',
    runState: 'awaiting_input',
    pendingRequest: {
      type: 'question',
      requestId: 'q-bg',
      askedAt: 1000,
      message: 'Pick target',
      mode: 'form',
      fields: [{ name: 'target', type: 'string', required: true, options: [{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }] }]
    }
  });
  const openWorker = makeTask('TASK-7', {
    title: 'Focused task',
    runState: 'awaiting_input',
    pendingRequest: {
      type: 'question',
      requestId: 'q-open',
      askedAt: 2000,
      message: 'Pick strategy',
      mode: 'form',
      fields: [{ name: 'target', type: 'string', required: true, options: [{ value: 'fast', label: 'Alpha' }, { value: 'safe', label: 'Gamma' }] }]
    }
  });

  const plan = planVoiceTurn({
    transcript: 'Alpha',
    scope: 'manager',
    targetTask: manager,
    focusedTask: openWorker,
    tasks: [manager, backgroundWorker, openWorker],
    questionDrafts: new Map(),
    bargedIn: false,
    now: 5000
  });
  assert.equal(plan.kind, 'answer_question');
  if (plan.kind === 'answer_question') {
    assert.equal(plan.taskId, 'TASK-7');
    assert.equal(plan.requestId, 'q-open');
  }
});

test('Scenario 6: Speaker echo captured during or right after TTS is ignored while real user barge-in runs', () => {
  const manager = makeTask('MANAGER', { title: 'Manager', runState: 'running' });
  const recentSpoken = [
    { text: 'The build failed in the auth module because a token helper was missing.', at: 9_000 }
  ];

  // Self-echo heard during barge-in or right after TTS finishes must be ignored without interrupting.
  const echoBarged = planVoiceTurn({
    transcript: 'failed in the auth module',
    scope: 'manager',
    targetTask: manager,
    tasks: [manager],
    questionDrafts: new Map(),
    recentSpoken,
    nearTts: true,
    bargedIn: true,
    now: 10_000
  });
  assert.deepEqual(echoBarged, { kind: 'ignore' });

  const echoNear = planVoiceTurn({
    transcript: 'because a token helper',
    scope: 'manager',
    targetTask: manager,
    tasks: [manager],
    questionDrafts: new Map(),
    recentSpoken,
    nearTts: true,
    bargedIn: false,
    now: 11_000
  });
  assert.deepEqual(echoNear, { kind: 'ignore' });

  // Explicit stop command and genuine user barge-in must still run normally.
  const stopPlan = planVoiceTurn({
    transcript: 'Stop',
    scope: 'manager',
    targetTask: manager,
    tasks: [manager],
    questionDrafts: new Map(),
    recentSpoken,
    nearTts: true,
    bargedIn: true,
    now: 11_200
  });
  assert.equal(stopPlan.kind, 'stop_task');

  const realUser = planVoiceTurn({
    transcript: 'Fix the missing import in the auth module',
    scope: 'manager',
    targetTask: manager,
    tasks: [manager],
    questionDrafts: new Map(),
    recentSpoken,
    nearTts: true,
    bargedIn: true,
    now: 11_500
  });
  assert.deepEqual(realUser, {
    kind: 'send_prompt',
    taskId: 'MANAGER',
    prompt: 'Fix the missing import in the auth module',
    interruptFirst: true,
    createManager: false
  });
});
