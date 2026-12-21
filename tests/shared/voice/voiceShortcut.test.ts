import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VOICE_SHORTCUT_LABEL,
  isVoiceShortcut,
  voiceShortcutLabel
} from '../../../shared/voice/voiceShortcut.js';

test('matches Option+Shift+V / Alt+Shift+V via event.code even when macOS produces a symbol key', () => {
  assert.equal(
    isVoiceShortcut({ key: '◊', code: 'KeyV', altKey: true, shiftKey: true }),
    true
  );
  assert.equal(
    isVoiceShortcut({ key: 'V', code: 'KeyV', altKey: true, shiftKey: true }),
    true
  );
  assert.equal(
    isVoiceShortcut({ key: 'v', altKey: true, shiftKey: true }),
    true
  );
});

test('rejects repeats, composition, wrong keys, missing modifiers, and extra modifiers', () => {
  assert.equal(
    isVoiceShortcut({ key: '◊', code: 'KeyV', altKey: true, shiftKey: true, repeat: true }),
    false
  );
  assert.equal(
    isVoiceShortcut({ key: '◊', code: 'KeyV', altKey: true, shiftKey: true, isComposing: true }),
    false
  );
  assert.equal(
    isVoiceShortcut({ key: 'C', code: 'KeyC', altKey: true, shiftKey: true }),
    false
  );
  assert.equal(
    isVoiceShortcut({ key: 'v', code: 'KeyV', altKey: true, shiftKey: false }),
    false
  );
  assert.equal(
    isVoiceShortcut({ key: 'V', code: 'KeyV', altKey: false, shiftKey: true }),
    false
  );
  assert.equal(
    isVoiceShortcut({ key: 'v', code: 'KeyV' }),
    false
  );
  assert.equal(
    isVoiceShortcut({ key: 'v', code: 'KeyV', altKey: true, shiftKey: true, metaKey: true }),
    false
  );
  assert.equal(
    isVoiceShortcut({ key: 'v', code: 'KeyV', altKey: true, shiftKey: true, ctrlKey: true }),
    false
  );
});

test('formats platform-appropriate shortcut labels', () => {
  assert.equal(voiceShortcutLabel(), VOICE_SHORTCUT_LABEL);
  assert.equal(voiceShortcutLabel('MacIntel'), '⌥⇧V');
  assert.equal(voiceShortcutLabel('Win32'), 'Alt+Shift+V');
  assert.equal(voiceShortcutLabel('Linux x86_64'), 'Alt+Shift+V');
});
