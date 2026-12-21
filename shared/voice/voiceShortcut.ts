/**
 * Global keyboard shortcut matcher and display labels for toggling Voice Mode.
 *
 * Uses `Option+Shift+V` / `Alt+Shift+V` (`code === 'KeyV'`) so it avoids
 * browser, OS, and Electron shortcuts (`⌘V`, `⌘⇧V`, `⌘K`, `⌘P`, `⌘N`) and
 * matches reliably on macOS where Option+Shift+V emits `'◊'` as `event.key`.
 */

export const VOICE_SHORTCUT_LABEL = '⌥⇧V';

export interface VoiceShortcutEvent {
  key: string;
  code?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  repeat?: boolean;
  isComposing?: boolean;
}

/** Platform-appropriate label for tooltips and the command palette hint. */
export function voiceShortcutLabel(platform?: string): string {
  if (!platform || /mac|iphone|ipad|ipod/i.test(platform)) return VOICE_SHORTCUT_LABEL;
  return 'Alt+Shift+V';
}

/** True when the keydown event matches the global Voice Mode toggle chord. */
export function isVoiceShortcut(event: VoiceShortcutEvent): boolean {
  if (event.repeat || event.isComposing) return false;
  if (!event.altKey || !event.shiftKey || event.metaKey || event.ctrlKey) return false;
  if (event.code) return event.code === 'KeyV';
  return event.key.toLowerCase() === 'v';
}
