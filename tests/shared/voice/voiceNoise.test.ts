import test from 'node:test';
import assert from 'node:assert';
import { isNonCommandUtterance, stripNonSpeechAnnotations } from '../../../shared/voice/voiceNoise.js';

/** Unit tests for cough, filler, hallucination, and non-command voice filtering. */

test('stripNonSpeechAnnotations removes cough, sigh, noise, and asterisk markers cleanly', () => {
  assert.equal(stripNonSpeechAnnotations('[cough]'), '');
  assert.equal(stripNonSpeechAnnotations('(clearing throat)  *coughs* '), '');
  assert.equal(stripNonSpeechAnnotations('(sighs) Check the build status [noise]'), 'Check the build status');
});

test('isNonCommandUtterance ignores fillers, coughs, consonant grunts, and STT noise hallucinations', () => {
  const idleCtx = { awaitingDirectReply: false, isTargetRunning: false };

  for (const noise of [
    '',
    '...',
    '[cough]',
    '*coughs*',
    'uhh hmm',
    'ahem',
    'khh',
    's',
    'thank you for watching',
    'you',
    'okay',
    'sorry',
    'never mind',
    'And yeah.',
    'Yeah, okay.',
    'Oh, alright.',
    'Well, sure.',
    'Okay, thanks.',
    'Mm-hmm, yeah.'
  ]) {
    assert.equal(isNonCommandUtterance(noise, idleCtx), true, `expected "${noise}" to be ignored`);
  }

  // Real single-word commands and multi-word requests remain active:
  for (const valid of ['status', 'overview', 'help', 'retry', 'deploy', 'check the auth tests']) {
    assert.equal(isNonCommandUtterance(valid, idleCtx), false, `expected "${valid}" to pass`);
  }
});

test('isNonCommandUtterance preserves direct short replies when awaiting a permission or question', () => {
  const activeCtx = { awaitingDirectReply: true, isTargetRunning: false };
  for (const direct of ['yes', 'no', 'ok', 'staging', '1']) {
    assert.equal(isNonCommandUtterance(direct, activeCtx), false);
  }
  for (const stillNoise of ['[cough]', 'uhh', 'ahem']) {
    assert.equal(isNonCommandUtterance(stillNoise, activeCtx), true);
  }
});
