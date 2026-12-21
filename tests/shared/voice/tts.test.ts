import test from 'node:test';
import assert from 'node:assert';
import {
  chooseTtsEngine,
  clampSpeechSpeed,
  DEFAULT_SPEECH_SPEED,
  DEFAULT_VOICE_ID,
  formatSpeechSpeed,
  KOKORO_VOICES,
  kokoroLangCode,
  migrateStoredSpeechSpeed,
  normalizeVoiceId,
  parseSayVoicesList,
  pickSayVoice,
  sayRateWpm,
  sayVoiceForPreset,
  SPEECH_SPEED_OPTIONS,
  VOICE_PREFS_VERSION,
  voicePreviewText
} from '../../../shared/voice/tts.js';

/** Unit tests for pure TTS preset normalization, speed clamping, voice mapping, and engine selection. */

test('chooseTtsEngine picks Kokoro on Apple Silicon with uv and falls back to macOS say', () => {
  assert.equal(chooseTtsEngine(undefined, { appleSilicon: true, uv: true, say: true }), 'kokoro');
  assert.equal(chooseTtsEngine(undefined, { appleSilicon: true, uv: false, say: true }), 'say');
  assert.equal(chooseTtsEngine(undefined, { appleSilicon: false, uv: true, say: false }), 'unavailable');
  assert.equal(chooseTtsEngine('say', { appleSilicon: true, uv: true, say: true }), 'say');
  assert.equal(chooseTtsEngine('kokoro', { appleSilicon: false, uv: false, say: true }), 'say');
});

test('voice preset and speed helpers default to 1x and clamp out-of-range inputs safely', () => {
  assert.equal(DEFAULT_SPEECH_SPEED, 1);
  assert.ok(SPEECH_SPEED_OPTIONS.includes(1));
  assert.equal(formatSpeechSpeed(1), '1x');
  assert.equal(formatSpeechSpeed(0.85), '0.85x');
  assert.equal(formatSpeechSpeed(1.3), '1.3x');

  assert.equal(migrateStoredSpeechSpeed(1.05, undefined), 1);
  assert.equal(migrateStoredSpeechSpeed(1.05, 1), 1);
  assert.equal(migrateStoredSpeechSpeed(1.05, VOICE_PREFS_VERSION), 1.05);
  assert.equal(migrateStoredSpeechSpeed(1.2, 1), 1.2);
  assert.equal(migrateStoredSpeechSpeed(undefined, 1), 1);

  assert.equal(normalizeVoiceId(undefined), DEFAULT_VOICE_ID);
  assert.equal(normalizeVoiceId('unknown_voice'), DEFAULT_VOICE_ID);
  assert.equal(normalizeVoiceId('am_michael'), 'am_michael');

  assert.equal(clampSpeechSpeed(undefined), DEFAULT_SPEECH_SPEED);
  assert.equal(clampSpeechSpeed(0.2), 0.75);
  assert.equal(clampSpeechSpeed(3.0), 1.5);
  assert.equal(clampSpeechSpeed(1.2), 1.2);

  assert.equal(kokoroLangCode('af_heart'), 'a');
  assert.equal(kokoroLangCode('am_fenrir'), 'a');
  assert.equal(kokoroLangCode('bf_emma'), 'b');
  assert.equal(kokoroLangCode('bm_george'), 'b');

  assert.match(voicePreviewText('bf_emma'), /Emma/);
  assert.equal(sayRateWpm(1.0), 185);
  assert.equal(sayRateWpm(2.0), 278);
});

test('parseSayVoicesList and pickSayVoice map all six presets to distinct installed macOS voices', () => {
  const sample = [
    'Daniel              en_GB    # Hello! My name is Daniel.',
    'Eddy (English (UK)) en_GB    # Hello! My name is Eddy.',
    'Eddy (English (US)) en_US    # Hello! My name is Eddy.',
    'Flo (English (US))  en_US    # Hello! My name is Flo.',
    'Fred                en_US    # Hello! My name is Fred.',
    'Reed (English (US)) en_US    # Hello! My name is Reed.',
    'Samantha (English (US)) en_US    # Hello! My name is Samantha.',
    'Shelley (English (UK)) en_GB    # Hello! My name is Shelley.',
    'Shelley (English (US)) en_US    # Hello! My name is Shelley.'
  ].join('\n');

  const installed = parseSayVoicesList(sample);
  assert.ok(installed.has('Samantha'));
  assert.ok(installed.has('Samantha (English (US))'));
  assert.ok(installed.has('Shelley (English (US))'));
  assert.ok(installed.has('Shelley (English (UK))'));
  assert.ok(installed.has('Reed (English (US))'));
  assert.ok(installed.has('Eddy (English (US))'));
  assert.ok(installed.has('Daniel'));

  const picked = KOKORO_VOICES.map((preset) => pickSayVoice(preset.id, installed));
  assert.equal(new Set(picked).size, KOKORO_VOICES.length);
  assert.equal(sayVoiceForPreset('bm_george'), 'Daniel');
  assert.equal(pickSayVoice('am_michael', new Set(['Alex'])), 'Alex');
  assert.equal(pickSayVoice('am_michael', undefined), 'Reed (English (US))');
});
