import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_DESKTOP_SETTINGS,
  DEFAULT_GLOBAL_VOICE_SHORTCUT,
  formatAcceleratorLabel,
  normalizeDesktopSettings,
  normalizeGlobalShortcut,
  shouldHideDock,
  shouldHideOnClose,
  trayMenuLabels,
  trayTooltip
} from '../../../shared/desktop/background.js';

/** Unit tests for desktop background mode, Dock rules, tray copy, and global shortcut normalization. */

test('normalizeDesktopSettings falls back safely and validates shortcuts', () => {
  assert.deepEqual(normalizeDesktopSettings(null), DEFAULT_DESKTOP_SETTINGS);
  assert.equal(normalizeGlobalShortcut('CommandOrControl+Shift+Space'), 'CommandOrControl+Shift+Space');
  assert.equal(normalizeGlobalShortcut('V'), DEFAULT_GLOBAL_VOICE_SHORTCUT);
  assert.equal(normalizeGlobalShortcut('BogusMod+V'), DEFAULT_GLOBAL_VOICE_SHORTCUT);
  assert.deepEqual(
    normalizeDesktopSettings({
      runInBackground: false,
      launchAtLogin: true,
      hideDockIcon: true,
      globalVoiceShortcutEnabled: true,
      globalVoiceShortcut: 'CommandOrControl+Shift+V'
    }),
    {
      runInBackground: false,
      launchAtLogin: true,
      hideDockIcon: true,
      globalVoiceShortcutEnabled: true,
      globalVoiceShortcut: 'CommandOrControl+Shift+V'
    }
  );
});

test('formatAcceleratorLabel formats macOS symbols and non-macOS text labels', () => {
  assert.equal(formatAcceleratorLabel('Alt+Shift+V', 'darwin'), '⌥⇧V');
  assert.equal(formatAcceleratorLabel('CommandOrControl+Shift+Space', 'darwin'), '⌘⇧Space');
  assert.equal(formatAcceleratorLabel('CommandOrControl+Shift+Space', 'win32'), 'Ctrl+Shift+Space');
  assert.equal(formatAcceleratorLabel('Alt+Shift+V', 'linux'), 'Alt+Shift+V');
});

test('shouldHideOnClose and shouldHideDock enforce background mode rules', () => {
  assert.equal(shouldHideOnClose({ runInBackground: true, quitting: false, isMainWindow: true }), true);
  assert.equal(shouldHideOnClose({ runInBackground: true, quitting: true, isMainWindow: true }), false);
  assert.equal(shouldHideOnClose({ runInBackground: false, quitting: false, isMainWindow: true }), false);
  assert.equal(shouldHideOnClose({ runInBackground: true, quitting: false, isMainWindow: false }), false);

  assert.equal(
    shouldHideDock({ platform: 'darwin', runInBackground: true, hideDockIcon: true, hasVisibleWindow: false }),
    true
  );
  assert.equal(
    shouldHideDock({ platform: 'darwin', runInBackground: true, hideDockIcon: true, hasVisibleWindow: true }),
    false
  );
  assert.equal(
    shouldHideDock({ platform: 'linux', runInBackground: true, hideDockIcon: true, hasVisibleWindow: false }),
    false
  );
});

test('trayTooltip and trayMenuLabels reflect voice and window state', () => {
  assert.equal(
    trayTooltip({ active: false, phase: 'off', muted: false }, '⌥⇧V'),
    'Agent Master 3000 — Running in background (⌥⇧V)'
  );
  assert.equal(
    trayTooltip({ active: true, phase: 'listening', muted: false }),
    'Agent Master 3000 — Voice listening'
  );
  const labels = trayMenuLabels({
    windowVisible: false,
    voice: { active: true, phase: 'speaking', muted: false },
    globalShortcutEnabled: true,
    globalShortcutRegistered: true,
    shortcutLabel: '⌥⇧V'
  });
  assert.equal(labels.toggleWindowLabel, 'Open Board');
  assert.equal(labels.toggleVoiceLabel, 'Stop Voice Mode (⌥⇧V)');
  assert.equal(labels.statusLabel, 'Status: Voice speaking');
});
