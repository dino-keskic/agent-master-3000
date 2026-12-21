import path from 'path';
import { fileURLToPath } from 'url';
import { Menu, MenuItemConstructorOptions, nativeImage, Tray } from 'electron';
import {
  DesktopSettings,
  DesktopVoiceState,
  formatAcceleratorLabel,
  trayMenuLabels,
  trayTooltip
} from '../shared/desktop/background.js';

/**
 * System tray / menu bar controller for keeping Agent Master 3000 running in
 * the background and toggling Voice Mode with one click or shortcut.
 */

const DIST_DESKTOP_DIR = path.dirname(fileURLToPath(import.meta.url));

export interface TrayController {
  update: (state: TrayState) => void;
  destroy: () => void;
}

export interface TrayState {
  settings: DesktopSettings;
  voice: DesktopVoiceState;
  windowVisible: boolean;
  globalShortcutRegistered: boolean;
}

export interface TrayHandlers {
  onToggleWindow: () => void;
  onToggleVoice: () => void;
  onToggleRunInBackground: (next: boolean) => void;
  onToggleLaunchAtLogin: (next: boolean) => void;
  onToggleHideDockIcon: (next: boolean) => void;
  onOpenInBrowser: () => void;
  onCopyAddress: () => void;
  onCheckForUpdates: () => void;
  onQuit: () => void;
}

export function createBoardTray(handlers: TrayHandlers): TrayController {
  const iconPath = path.join(DIST_DESKTOP_DIR, 'trayTemplate.png');
  const icon = nativeImage.createFromPath(iconPath);
  if (process.platform === 'darwin') {
    icon.setTemplateImage(true);
  }

  const tray = new Tray(icon);
  tray.setToolTip('Agent Master 3000');
  tray.on('click', () => {
    if (process.platform !== 'darwin') {
      handlers.onToggleWindow();
    }
  });

  const update = (state: TrayState) => {
    const shortcutLabel = formatAcceleratorLabel(
      state.settings.globalVoiceShortcut,
      process.platform
    );
    const labels = trayMenuLabels({
      windowVisible: state.windowVisible,
      voice: state.voice,
      globalShortcutEnabled: state.settings.globalVoiceShortcutEnabled,
      globalShortcutRegistered: state.globalShortcutRegistered,
      shortcutLabel
    });

    tray.setToolTip(
      trayTooltip(
        state.voice,
        state.settings.globalVoiceShortcutEnabled && state.globalShortcutRegistered
          ? shortcutLabel
          : undefined
      )
    );

    const template: MenuItemConstructorOptions[] = [
      { label: labels.statusLabel, enabled: false },
      { type: 'separator' },
      { label: labels.toggleWindowLabel, click: handlers.onToggleWindow },
      { label: labels.toggleVoiceLabel, click: handlers.onToggleVoice },
      { type: 'separator' },
      {
        label: 'Run in Background',
        type: 'checkbox',
        checked: state.settings.runInBackground,
        click: (item) => handlers.onToggleRunInBackground(item.checked)
      },
      {
        label: 'Start at Login',
        type: 'checkbox',
        checked: state.settings.launchAtLogin,
        click: (item) => handlers.onToggleLaunchAtLogin(item.checked)
      },
      ...(process.platform === 'darwin'
        ? [
            {
              label: 'Hide Dock Icon When Closed',
              type: 'checkbox' as const,
              checked: state.settings.hideDockIcon,
              enabled: state.settings.runInBackground,
              click: (item: Electron.MenuItem) => handlers.onToggleHideDockIcon(item.checked)
            }
          ]
        : []),
      { type: 'separator' },
      { label: 'Open in Browser', click: handlers.onOpenInBrowser },
      { label: 'Copy Board Address', click: handlers.onCopyAddress },
      { label: 'Check for Updates…', click: handlers.onCheckForUpdates },
      { type: 'separator' },
      { label: 'Quit Agent Master 3000', click: handlers.onQuit }
    ];

    tray.setContextMenu(Menu.buildFromTemplate(template));
  };

  return {
    update,
    destroy: () => tray.destroy()
  };
}
