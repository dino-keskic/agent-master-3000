import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopSettings, DesktopVoiceState } from '../shared/desktop/background.js';
import type { DesktopBridge, DesktopStateSnapshot } from '../shared/desktop/bridge.js';

/**
 * Narrow, sandbox-safe IPC bridge between the Electron main process and the
 * board UI. Exposes only background-mode settings and voice-shortcut events.
 */

const bridge: DesktopBridge = {
  getState: () => ipcRenderer.invoke('desktop:get-state') as Promise<DesktopStateSnapshot>,
  updateSettings: (patch: Partial<DesktopSettings>) =>
    ipcRenderer.invoke('desktop:update-settings', patch) as Promise<DesktopStateSnapshot>,
  onStateChange: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, state: DesktopStateSnapshot) => cb(state);
    ipcRenderer.on('desktop:state-changed', listener);
    return () => {
      ipcRenderer.removeListener('desktop:state-changed', listener);
    };
  },
  onToggleVoice: (cb) => {
    const listener = () => cb();
    ipcRenderer.on('desktop:voice-toggle', listener);
    return () => {
      ipcRenderer.removeListener('desktop:voice-toggle', listener);
    };
  },
  reportVoiceState: (state: DesktopVoiceState) => {
    ipcRenderer.send('desktop:voice-state', state);
  }
};

contextBridge.exposeInMainWorld('agentMasterDesktop', bridge);
