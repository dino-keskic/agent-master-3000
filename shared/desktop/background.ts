/**
 * Pure decisions for desktop background mode, menu bar tray state, Dock
 * visibility, and OS-wide global voice shortcut registration.
 *
 * Kept free of Electron and Node APIs so unit tests cover every rule directly.
 */

export interface DesktopSettings {
  runInBackground: boolean;
  launchAtLogin: boolean;
  /** macOS only: hide the Dock icon while the main window is hidden. */
  hideDockIcon: boolean;
  globalVoiceShortcutEnabled: boolean;
  /** Electron accelerator string (e.g. `Alt+Shift+V`). */
  globalVoiceShortcut: string;
}

export interface DesktopVoiceState {
  active: boolean;
  phase: string;
  muted: boolean;
}

export const DEFAULT_GLOBAL_VOICE_SHORTCUT = 'Alt+Shift+V';

export const GLOBAL_VOICE_SHORTCUT_PRESETS = [
  'Alt+Shift+V',
  'CommandOrControl+Shift+V',
  'CommandOrControl+Shift+Space',
  'Alt+Space'
] as const;

export const DEFAULT_DESKTOP_SETTINGS: DesktopSettings = {
  runInBackground: true,
  launchAtLogin: false,
  hideDockIcon: false,
  globalVoiceShortcutEnabled: true,
  globalVoiceShortcut: DEFAULT_GLOBAL_VOICE_SHORTCUT
};

const MODIFIER_TOKENS = new Set([
  'CommandOrControl',
  'CmdOrCtrl',
  'Command',
  'Cmd',
  'Control',
  'Ctrl',
  'Alt',
  'Option',
  'AltGr',
  'Shift',
  'Super',
  'Meta'
]);

const VALID_KEY_RE = /^(?:[A-Z0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Space|Tab|Enter|Return|Escape|Backspace|Delete|Up|Down|Left|Right|Home|End|PageUp|PageDown|Plus|Minus|Equal|Comma|Period|Slash|Backslash|BracketLeft|BracketRight|Semicolon|Quote|Backquote)$/;

/** Validates an Electron accelerator requiring at least one modifier and one supported key. */
export function normalizeGlobalShortcut(raw: string | undefined): string {
  const trimmed = raw?.trim();
  if (!trimmed) return DEFAULT_GLOBAL_VOICE_SHORTCUT;
  const parts = trimmed.split('+').map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return DEFAULT_GLOBAL_VOICE_SHORTCUT;
  const key = parts[parts.length - 1]!;
  const modifiers = parts.slice(0, -1);
  if (!VALID_KEY_RE.test(key)) return DEFAULT_GLOBAL_VOICE_SHORTCUT;
  if (!modifiers.every((mod) => MODIFIER_TOKENS.has(mod))) return DEFAULT_GLOBAL_VOICE_SHORTCUT;
  return [...modifiers, key].join('+');
}

/** Merges persisted or partial desktop settings with safe defaults. */
export function normalizeDesktopSettings(raw: unknown): DesktopSettings {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    runInBackground:
      typeof obj.runInBackground === 'boolean'
        ? obj.runInBackground
        : DEFAULT_DESKTOP_SETTINGS.runInBackground,
    launchAtLogin:
      typeof obj.launchAtLogin === 'boolean'
        ? obj.launchAtLogin
        : DEFAULT_DESKTOP_SETTINGS.launchAtLogin,
    hideDockIcon:
      typeof obj.hideDockIcon === 'boolean'
        ? obj.hideDockIcon
        : DEFAULT_DESKTOP_SETTINGS.hideDockIcon,
    globalVoiceShortcutEnabled:
      typeof obj.globalVoiceShortcutEnabled === 'boolean'
        ? obj.globalVoiceShortcutEnabled
        : DEFAULT_DESKTOP_SETTINGS.globalVoiceShortcutEnabled,
    globalVoiceShortcut:
      typeof obj.globalVoiceShortcut === 'string'
        ? normalizeGlobalShortcut(obj.globalVoiceShortcut)
        : DEFAULT_DESKTOP_SETTINGS.globalVoiceShortcut
  };
}

/** Formats an Electron accelerator for tooltips, menus, and settings badges. */
export function formatAcceleratorLabel(accelerator: string, platform?: string): string {
  const isMac = !platform || /mac|darwin|iphone|ipad|ipod/i.test(platform);
  const normalized = normalizeGlobalShortcut(accelerator);
  const parts = normalized.split('+');
  if (isMac) {
    return parts
      .map((part) => {
        switch (part) {
          case 'CommandOrControl':
          case 'CmdOrCtrl':
          case 'Command':
          case 'Cmd':
            return '⌘';
          case 'Control':
          case 'Ctrl':
            return '⌃';
          case 'Alt':
          case 'Option':
            return '⌥';
          case 'Shift':
            return '⇧';
          case 'Space':
            return 'Space';
          default:
            return part;
        }
      })
      .join('');
  }
  return parts
    .map((part) =>
      part === 'CommandOrControl' || part === 'CmdOrCtrl' ? 'Ctrl' : part
    )
    .join('+');
}

/** Closing the main window hides it instead of terminating when background mode is on. */
export function shouldHideOnClose(input: {
  runInBackground: boolean;
  quitting: boolean;
  isMainWindow: boolean;
}): boolean {
  return input.isMainWindow && input.runInBackground && !input.quitting;
}

/** On macOS, hides the Dock icon only when background mode and hideDockIcon are enabled and no window is visible. */
export function shouldHideDock(input: {
  platform: string;
  runInBackground: boolean;
  hideDockIcon: boolean;
  hasVisibleWindow: boolean;
}): boolean {
  return (
    input.platform === 'darwin' &&
    input.runInBackground &&
    input.hideDockIcon &&
    !input.hasVisibleWindow
  );
}

/** Builds a concise tray tooltip reflecting voice mode status and shortcut. */
export function trayTooltip(voice: DesktopVoiceState, shortcutLabel?: string): string {
  const base = 'Agent Master 3000';
  const status = !voice.active
    ? 'Running in background'
    : voice.muted
      ? 'Voice muted'
      : voice.phase === 'speaking'
        ? 'Voice speaking'
        : voice.phase === 'thinking'
          ? 'Agent working'
          : 'Voice listening';
  return shortcutLabel ? `${base} — ${status} (${shortcutLabel})` : `${base} — ${status}`;
}

export interface TrayMenuLabels {
  statusLabel: string;
  toggleWindowLabel: string;
  toggleVoiceLabel: string;
}

/** Pure labels for the system tray menu rows. */
export function trayMenuLabels(input: {
  windowVisible: boolean;
  voice: DesktopVoiceState;
  globalShortcutEnabled: boolean;
  globalShortcutRegistered: boolean;
  shortcutLabel: string;
}): TrayMenuLabels {
  const statusLabel = !input.voice.active
    ? 'Status: Running in background'
    : input.voice.muted
      ? 'Status: Voice muted'
      : `Status: Voice ${input.voice.phase || 'active'}`;

  const toggleWindowLabel = input.windowVisible ? 'Hide Board' : 'Open Board';
  const suffix =
    input.globalShortcutEnabled && input.globalShortcutRegistered
      ? ` (${input.shortcutLabel})`
      : '';
  const toggleVoiceLabel = input.voice.active
    ? `Stop Voice Mode${suffix}`
    : `Start Voice Mode${suffix}`;

  return { statusLabel, toggleWindowLabel, toggleVoiceLabel };
}
