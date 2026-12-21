import { useEffect, useRef } from 'react';
import { isVoiceShortcut } from '../../shared/voice/voiceShortcut';

/**
 * Global listener for toggling Voice Mode.
 *
 * Inside the Electron desktop app, subscribes to OS-wide `globalShortcut` IPC
 * events so the shortcut works even when the window is hidden or unfocused, and
 * skips the local `keydown` matcher when the OS shortcut is registered to avoid
 * double-toggling. In browsers (or when global shortcut is off/unregistered),
 * intercepts `⌥⇧V` / `Alt+Shift+V` in the window capture phase before macOS
 * inserts `'◊'` into focused inputs.
 */

export interface DesktopVoiceShortcutOptions {
  globalShortcutRegistered: boolean;
  onToggleVoice: (cb: () => void) => () => void;
}

export function useVoiceShortcut(
  enabled: boolean,
  onToggle: () => void,
  desktop?: DesktopVoiceShortcutOptions | null
): void {
  const latest = useRef({
    enabled,
    onToggle,
    skipLocalKeydown: Boolean(desktop?.globalShortcutRegistered)
  });
  useEffect(() => {
    latest.current = {
      enabled,
      onToggle,
      skipLocalKeydown: Boolean(desktop?.globalShortcutRegistered)
    };
  });

  useEffect(() => {
    if (!desktop) return;
    return desktop.onToggleVoice(() => {
      if (!latest.current.enabled) return;
      latest.current.onToggle();
    });
  }, [desktop]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!latest.current.enabled || latest.current.skipLocalKeydown) return;
      if (!isVoiceShortcut(event)) return;
      event.preventDefault();
      event.stopPropagation();
      latest.current.onToggle();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);
}
