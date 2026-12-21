import test from 'node:test';
import assert from 'node:assert';
import { PendingQuestion } from '../../../shared/types.js';
import {
  formatQuestionPrompt,
  looksLikeDirectQuestionReply,
  resolveSpokenQuestionAnswer
} from '../../../shared/voice/voiceQuestion.js';

/** Unit tests for spoken question prompt reading and voice reply resolution. */

function deployQuestion(overrides: Partial<PendingQuestion> = {}): PendingQuestion {
  return {
    type: 'question',
    requestId: 'q-env',
    askedAt: 1000,
    message: 'Which environment should I deploy to?',
    mode: 'form',
    fields: [
      {
        name: 'environment',
        type: 'string',
        title: 'Environment',
        required: true,
        options: [
          { value: 'staging', label: 'Staging', description: 'Safe to break' },
          { value: 'production', label: 'Production' }
        ]
      },
      {
        name: 'confirm',
        type: 'boolean',
        title: 'Confirm deployment',
        required: true
      }
    ],
    ...overrides
  };
}

test('formatQuestionPrompt reads task name, question text, and choice options naturally without IDs', () => {
  const spoken = formatQuestionPrompt('PROJ-42: Deploy build (PR #9)', deployQuestion(), undefined, {
    includeTaskName: true
  });
  assert.equal(
    spoken,
    'Deploy build asks: Which environment should I deploy to? Options are Staging, or Production.'
  );

  const confirmOnly = formatQuestionPrompt('Auth task', {
    type: 'question',
    requestId: 'q-url',
    askedAt: 1000,
    message: 'Approve GitHub access',
    mode: 'url',
    url: 'https://github.com/login',
    fields: []
  });
  assert.equal(
    confirmOnly,
    'Auth task needs confirmation: Approve GitHub access. Open the link on screen, or say continue or decline.'
  );
});

test('resolveSpokenQuestionAnswer handles multi-field single-turn, step-by-step partial, ordinals, unclear, and decline', () => {
  const q = deployQuestion();

  // Single utterance fills choice + boolean simultaneously:
  const both = resolveSpokenQuestionAnswer('Use staging and yes proceed', q);
  assert.equal(both.kind, 'resolved');
  if (both.kind === 'resolved') {
    assert.deepEqual(both.answer, {
      kind: 'question',
      requestId: 'q-env',
      action: 'accept',
      content: { environment: 'staging', confirm: true }
    });
  }

  // Step-by-step: ordinal "the second one" fills field 1, prompts for field 2:
  const step1 = resolveSpokenQuestionAnswer('the second one please', q);
  assert.equal(step1.kind, 'partial');
  if (step1.kind === 'partial') {
    assert.match(step1.followUpPrompt, /^Got Production\. Confirm deployment\. Say yes or no\.$/);
    const step2 = resolveSpokenQuestionAnswer('Yes.', q, step1.draft);
    assert.equal(step2.kind, 'resolved');
    if (step2.kind === 'resolved') {
      assert.deepEqual(step2.answer, {
        kind: 'question',
        requestId: 'q-env',
        action: 'accept',
        content: { environment: 'production', confirm: true }
      });
    }
  }

  // Strict choice mismatch asks again cleanly:
  const bad = resolveSpokenQuestionAnswer('maybe tomorrow', q);
  assert.equal(bad.kind, 'unclear');

  // Decline rejects cleanly:
  const dec = resolveSpokenQuestionAnswer('Decline', q);
  assert.equal(dec.kind, 'decline');
  if (dec.kind === 'decline') {
    assert.deepEqual(dec.answer, { kind: 'question', requestId: 'q-env', action: 'decline' });
  }
});

test('resolveSpokenQuestionAnswer handles array multiselect, numbers, and freeform string questions', () => {
  const multiQ: PendingQuestion = {
    type: 'question',
    requestId: 'q-targets',
    askedAt: 1000,
    message: 'Pick platforms to test',
    mode: 'form',
    fields: [
      {
        name: 'targets',
        type: 'array',
        required: true,
        options: [
          { value: 'ios', label: 'iOS' },
          { value: 'android', label: 'Android' }
        ]
      }
    ]
  };
  const both = resolveSpokenQuestionAnswer('both iOS and Android', multiQ);
  assert.equal(both.kind, 'resolved');
  if (both.kind === 'resolved') {
    assert.deepEqual(both.answer, {
      kind: 'question',
      requestId: 'q-targets',
      action: 'accept',
      content: { targets: ['ios', 'android'] }
    });
  }

  const textQ: PendingQuestion = {
    type: 'question',
    requestId: 'q-branch',
    askedAt: 1000,
    message: 'What branch name should I use?',
    mode: 'form',
    fields: [{ name: 'branch', type: 'string', required: true }]
  };
  const open = resolveSpokenQuestionAnswer('feature voice optimization', textQ);
  assert.equal(open.kind, 'resolved');
  if (open.kind === 'resolved') {
    assert.deepEqual(open.answer, {
      kind: 'question',
      requestId: 'q-branch',
      action: 'accept',
      content: { branch: 'feature voice optimization' }
    });
  }
});

test('looksLikeDirectQuestionReply separates crisp direct answers from conversational Manager requests', () => {
  const q = deployQuestion();
  assert.equal(looksLikeDirectQuestionReply('Staging', q, { justAsked: true }), true);
  assert.equal(looksLikeDirectQuestionReply('decline', q, { justAsked: true }), true);
  assert.equal(
    looksLikeDirectQuestionReply('What did the deploy task say before asking that?', q, { justAsked: true }),
    false
  );
  assert.equal(looksLikeDirectQuestionReply('Check board status and let me know', q, { justAsked: true }), false);
});
