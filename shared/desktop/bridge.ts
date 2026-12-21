/**
 * Shared IPC bridge contract exposed on `window.agentMasterDesktop` by
 * `desktop/preload.ts` when the board runs inside the Electron desktop app.
 */

import { DesktopSettings, DesktopVoiceState } from './background.js';

export interface DesktopStateSnapshot {
  settings: DesktopSettings;
  globalShortcutRegistered: boolean;
  platform: string;
  packaged: boolean;
}

export interface DesktopBridge {
  getState: () => Promise<DesktopStateSnapshot>;
  updateSettings: (patch: Partial<DesktopSettings>) => Promise<DesktopStateSnapshot>;
  onStateChange: (cb: (state: DesktopStateSnapshot) => void) => () => void;
  onToggleVoice: (cb: () => void) => () => void;
  reportVoiceState: (state: DesktopVoiceState) => void;
}
