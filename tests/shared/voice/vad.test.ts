import test from 'node:test';
import assert from 'node:assert';
import { chunkRms, createVadState, flushVadUtterance, stepVad } from '../../../shared/voice/vad.js';

/** Unit tests for adaptive VAD onset/end detection, pre-roll retention, and barge-in. */

function frame(ms: number, amplitude: number, sampleRate = 16_000): Float32Array {
  const length = Math.round((ms / 1000) * sampleRate);
  const out = new Float32Array(length);
  out.fill(amplitude);
  return out;
}

test('chunkRms measures signal amplitude', () => {
  assert.equal(chunkRms(new Float32Array(0)), 0);
  assert.ok(Math.abs(chunkRms(frame(20, 0.1)) - 0.1) < 1e-6);
});

test('stepVad preserves pre-roll, captures a full utterance, and emits on trailing silence', () => {
  let state = createVadState();
  const events: string[] = [];
  let emittedSamples: Float32Array | undefined;

  // 100 ms ambient noise (buffered in pre-roll)
  for (let i = 0; i < 5; i++) {
    const res = stepVad(state, frame(20, 0.004), 16_000, { ttsPlaying: false });
    state = res.state;
  }

  // 400 ms speech -> speech_start after ~100ms hold
  for (let i = 0; i < 20; i++) {
    const res = stepVad(state, frame(20, 0.08), 16_000, { ttsPlaying: false });
    state = res.state;
    for (const action of res.actions) {
      if (action.type !== 'none') events.push(action.type);
    }
  }
  assert.equal(state.speaking, true);
  assert.deepEqual(events, ['speech_start']);

  // 700 ms mid-sentence thinking pause must not cut off prematurely
  for (let i = 0; i < 35; i++) {
    const res = stepVad(state, frame(20, 0.002), 16_000, { ttsPlaying: false });
    state = res.state;
    for (const action of res.actions) {
      if (action.type === 'utterance') {
        emittedSamples = action.samples;
      }
    }
  }
  assert.equal(state.speaking, true);
  assert.equal(emittedSamples, undefined);

  // Remaining silence to cross 1000 ms endSilenceMs -> utterance emitted
  for (let i = 0; i < 20; i++) {
    const res = stepVad(state, frame(20, 0.002), 16_000, { ttsPlaying: false });
    state = res.state;
    for (const action of res.actions) {
      if (action.type === 'utterance') {
        emittedSamples = action.samples;
      }
    }
  }

  assert.equal(state.speaking, false);
  assert.ok(
    emittedSamples && emittedSamples.length >= 16_000 * 0.56 && emittedSamples.length <= 16_000 * 0.72,
    `expected pre-roll + 400ms speech + ~120ms trimmed tail, got ${emittedSamples?.length ?? 0} samples`
  );
});

test('stepVad fires barge_in for strong voice over TTS playback while ignoring quiet bleed', () => {
  let state = createVadState();

  // Moderate speaker bleed below minBargeInRms (0.065) during TTS playback must NOT trigger barge_in.
  for (let i = 0; i < 20; i++) {
    const res = stepVad(state, frame(20, 0.05), 16_000, { ttsPlaying: true });
    state = res.state;
    assert.ok(!res.actions.some((a) => a.type === 'barge_in'));
  }

  // Sustained loud speech (~300 ms >= 300 ms bargeInHoldMs) triggers barge_in once and starts capturing.
  const triggered: string[] = [];
  for (let i = 0; i < 15; i++) {
    const res = stepVad(state, frame(20, 0.12), 16_000, { ttsPlaying: true });
    state = res.state;
    for (const a of res.actions) {
      if (a.type !== 'none') triggered.push(a.type);
    }
  }

  assert.deepEqual(triggered, ['barge_in', 'speech_start']);
  assert.equal(state.speaking, true);
});

test('stepVad handles soft speech across brief unvoiced consonant dips and trims dead trailing silence', () => {
  let state = createVadState();
  let started = false;

  // 80ms soft speech + 20ms unvoiced consonant dip + 40ms soft speech (RMS 0.012)
  const softFrames = [0.012, 0.012, 0.012, 0.012, 0.003, 0.012, 0.012];
  for (const amp of softFrames) {
    const res = stepVad(state, frame(20, amp), 16_000, { ttsPlaying: false });
    state = res.state;
    if (res.actions.some((a) => a.type === 'speech_start')) started = true;
  }
  assert.equal(started, true, 'soft conversational speech should start across brief consonant dips');

  // 200ms more speech + 1100ms trailing silence -> should trim excess silence down to ~120ms tail pad
  for (let i = 0; i < 10; i++) {
    state = stepVad(state, frame(20, 0.02), 16_000, { ttsPlaying: false }).state;
  }
  let emitted: Float32Array | undefined;
  for (let i = 0; i < 55; i++) {
    const res = stepVad(state, frame(20, 0.001), 16_000, { ttsPlaying: false });
    state = res.state;
    const hit = res.actions.find((a) => a.type === 'utterance');
    if (hit && hit.type === 'utterance') {
      emitted = hit.samples;
      break;
    }
  }
  assert.ok(emitted);
  // Active speech (~340ms) + 120ms tail pad should stay well below the un-trimmed buffer.
  assert.ok(emitted.length < 16_000 * 0.65, `expected trimmed buffer, got ${emitted.length} samples`);
});

test('stepVad post-TTS cooldown suppresses immediate echo triggers and flushVadUtterance commits early', () => {
  let state = createVadState();
  // Active TTS ends, leaving 450ms cooldown window
  state = stepVad(state, frame(20, 0.002), 16_000, { ttsPlaying: true }).state;
  for (let i = 0; i < 10; i++) {
    const res = stepVad(state, frame(20, 0.04), 16_000, { ttsPlaying: false });
    state = res.state;
    assert.equal(state.speaking, false, 'post-TTS reverb should stay below elevated cooldown threshold');
  }
  for (let i = 0; i < 15; i++) {
    state = stepVad(state, frame(20, 0.002), 16_000, { ttsPlaying: false }).state;
  }

  // Real user speech after cooldown starts normally and can be manually flushed
  for (let i = 0; i < 10; i++) {
    state = stepVad(state, frame(20, 0.05), 16_000, { ttsPlaying: false }).state;
  }
  assert.equal(state.speaking, true);
  const manual = flushVadUtterance(state);
  assert.ok(manual.samples && manual.samples.length > 0);
  assert.equal(manual.state.speaking, false);
});

test('stepVad discards brief loud percussive cough bursts below minVoicedMs', () => {
  let state = createVadState(0.004);
  // 160ms loud burst (crosses startHoldMs = 100ms -> speech_start, below 200ms minVoicedMs)
  // followed by 1100ms silence.
  const actions: string[] = [];
  for (let i = 0; i < 8; i++) {
    const res = stepVad(state, frame(20, 0.08), 16_000, { ttsPlaying: false });
    state = res.state;
    actions.push(...res.actions.map((a) => a.type));
  }
  assert.ok(actions.includes('speech_start'));

  for (let i = 0; i < 55; i++) {
    const res = stepVad(state, frame(20, 0.002), 16_000, { ttsPlaying: false });
    state = res.state;
    actions.push(...res.actions.map((a) => a.type));
  }
  assert.ok(actions.includes('discard'), 'brief percussive noise should be discarded');
  assert.ok(!actions.includes('utterance'), 'brief percussive noise must not emit an utterance');
});
