import test from 'node:test';
import assert from 'node:assert';
import { ECHO_WINDOW_MS, isLikelyTtsEcho, recordSpokenText } from '../../../shared/voice/voiceEcho.js';

/** Unit tests for TTS self-echo filtering and spoken history pruning. */

test('recordSpokenText prunes expired items, skips blanks, and caps to maxItems', () => {
  const baseNow = 100_000;
  let history = recordSpokenText([], 'First sentence.', baseNow - ECHO_WINDOW_MS - 10);
  assert.equal(history.length, 1);

  history = recordSpokenText(history, '   ', baseNow);
  assert.equal(history.length, 0);

  for (let i = 1; i <= 15; i++) {
    history = recordSpokenText(history, `Sentence ${i}.`, baseNow + i * 100, 12);
  }
  assert.equal(history.length, 12);
  assert.equal(history[0]?.text, 'Sentence 4.');
  assert.equal(history[11]?.text, 'Sentence 15.');
});

test('isLikelyTtsEcho detects contiguous, cross-sentence, and minor-inflection echo snippets', () => {
  const now = 50_000;
  const recent = [
    { text: 'The build failed in the auth module.', at: now - 3_000 },
    { text: 'Two tests need updating before release.', at: now - 1_200 }
  ];

  // Contiguous 2, 3, 4, and 5+ word snippets
  assert.equal(isLikelyTtsEcho('build failed', recent, now, { bargedIn: true }), true);
  assert.equal(isLikelyTtsEcho('in the auth', recent, now, { nearTts: true }), true);
  assert.equal(isLikelyTtsEcho('The build failed in', recent, now, { bargedIn: true }), true);
  assert.equal(isLikelyTtsEcho('failed in the auth module Two tests', recent, now, { nearTts: true }), true);

  // Minor STT inflection / single mishear inside longer echo
  assert.equal(isLikelyTtsEcho('The build fails in the auth', recent, now, { bargedIn: true }), true);
  assert.equal(isLikelyTtsEcho('The build failed at the auth module', recent, now, { nearTts: true }), true);
});

test('isLikelyTtsEcho preserves genuine user utterances, single words, and expired/non-TTS turns', () => {
  const now = 50_000;
  const recent = [{ text: 'The build failed in the auth module.', at: now - 2_000 }];

  // Real user replies reusing some TTS words must NOT be treated as echo
  assert.equal(
    isLikelyTtsEcho('Fix the missing import in the auth module', recent, now, { bargedIn: true }),
    false
  );
  assert.equal(isLikelyTtsEcho('Why did the build fail?', recent, now, { nearTts: true }), false);
  assert.equal(isLikelyTtsEcho('Check the auth module', recent, now, { bargedIn: true }), false);
  assert.equal(isLikelyTtsEcho('Repeat that please', recent, now, { nearTts: true }), false);

  // Single-word commands/answers are never flagged
  assert.equal(isLikelyTtsEcho('Stop', recent, now, { bargedIn: true }), false);
  assert.equal(isLikelyTtsEcho('Status', recent, now, { nearTts: true }), false);
  assert.equal(isLikelyTtsEcho('Beta', recent, now, { bargedIn: true }), false);

  // Not flagged when neither bargedIn nor nearTts is set
  assert.equal(isLikelyTtsEcho('The build failed in the auth module', recent, now), false);

  // Not flagged once spoken utterance has aged past ECHO_WINDOW_MS
  assert.equal(
    isLikelyTtsEcho('The build failed in the auth module', recent, now + ECHO_WINDOW_MS, { nearTts: true }),
    false
  );
});
