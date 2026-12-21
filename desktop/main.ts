import path from 'path';
import { fileURLToPath } from 'url';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  MenuItemConstructorOptions,
  session,
  shell
} from 'electron';
import {
  DesktopSettings,
  DesktopVoiceState,
  formatAcceleratorLabel,
  normalizeDesktopSettings,
  shouldHideDock,
  shouldHideOnClose
} from '../shared/desktop/background.js';
import type { DesktopStateSnapshot } from '../shared/desktop/bridge.js';
import { contextMenuItems } from '../shared/desktop/contextMenu.js';
import { boardEnv } from '../shared/desktop/shellEnv.js';
import { DESKTOP_PORT, boardOrigin, boardWindowUrl, linkTarget } from '../shared/desktop/window.js';
import { BoardProcess, answers, logTail, startBoard } from './boardProcess.js';
import { loadDesktopSettings, saveDesktopSettings } from './settings.js';
import { readShellEnv } from './shellEnv.js';
import { createBoardTray, TrayController } from './tray.js';
import { checkForUpdates } from './updater.js';

/**
 * The desktop app's main process: Agent Master 3000 as a Mac app.
 *
 * It starts the board server (`desktop/boardProcess.ts`) with the user's shell
 * environment, shows the board's own UI in a window, keeps it alive in the
 * menu bar / system tray when closed, and registers a system-wide shortcut to
 * toggle Voice Mode even while unfocused or hidden.
 *
 * Decisions (environment, links, background rules, shortcut labels) live in
 * `shared/desktop/`; this file only wires them to Electron.
 */

const DIST_DESKTOP_DIR = path.dirname(fileURLToPath(import.meta.url));
const PRELOAD_PATH = path.join(DIST_DESKTOP_DIR, 'preload.cjs');
const ORIGIN = boardOrigin(DESKTOP_PORT);
const LOG_FILE = path.join(app.getPath('logs'), 'board.log');
const SETTINGS_FILE = path.join(app.getPath('userData'), 'desktop-settings.json');
const INITIAL_UPDATE_CHECK_MS = 10_000;
const UPDATE_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

let board: BoardProcess | undefined;
let windowUrl = boardWindowUrl(ORIGIN, undefined);
let ready = false;
let quitting = false;
let mainWindow: BrowserWindow | null = null;
let tray: TrayController | null = null;
let desktopSettings: DesktopSettings = loadDesktopSettings(SETTINGS_FILE);
let globalShortcutRegistered = false;
let voiceState: DesktopVoiceState = { active: false, phase: 'off', muted: false };

function snapshot(): DesktopStateSnapshot {
  return {
    settings: desktopSettings,
    globalShortcutRegistered,
    platform: process.platform,
    packaged: app.isPackaged
  };
}

function isFromBoard(url: string): boolean {
  return linkTarget(url, ORIGIN) === 'board';
}

function hasVisibleWindow(): boolean {
  return BrowserWindow.getAllWindows().some((win) => !win.isDestroyed() && win.isVisible());
}

function syncDockVisibility(): void {
  if (process.platform !== 'darwin' || !app.dock) return;
  if (
    shouldHideDock({
      platform: process.platform,
      runInBackground: desktopSettings.runInBackground,
      hideDockIcon: desktopSettings.hideDockIcon,
      hasVisibleWindow: hasVisibleWindow()
    })
  ) {
    app.dock.hide();
  } else {
    void app.dock.show();
  }
}

function syncTray(): void {
  tray?.update({
    settings: desktopSettings,
    voice: voiceState,
    windowVisible: hasVisibleWindow(),
    globalShortcutRegistered
  });
}

function broadcastState(): void {
  const state = snapshot();
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && isFromBoard(win.webContents.getURL())) {
      win.webContents.send('desktop:state-changed', state);
    }
  }
  syncTray();
  buildMenu();
}

function registerVoiceShortcut(): void {
  globalShortcut.unregisterAll();
  globalShortcutRegistered = false;
  if (!desktopSettings.globalVoiceShortcutEnabled) return;
  try {
    globalShortcutRegistered = globalShortcut.register(
      desktopSettings.globalVoiceShortcut,
      () => {
        void triggerVoiceToggle();
      }
    );
  } catch {
    globalShortcutRegistered = false;
  }
}

function syncLoginItem(): void {
  if (!app.isPackaged) return;
  if (process.platform !== 'darwin' && process.platform !== 'win32') return;
  try {
    app.setLoginItemSettings({
      openAtLogin: desktopSettings.launchAtLogin,
      ...(process.platform === 'win32' && desktopSettings.runInBackground
        ? { args: ['--background'] }
        : {})
    });
  } catch {
    // Ignore login-item errors in restricted environments.
  }
}

function applySettingsPatch(patch: Partial<DesktopSettings>): DesktopStateSnapshot {
  const prevShortcut = desktopSettings.globalVoiceShortcut;
  const prevEnabled = desktopSettings.globalVoiceShortcutEnabled;
  const prevLogin = desktopSettings.launchAtLogin;
  const prevBg = desktopSettings.runInBackground;

  desktopSettings = saveDesktopSettings(
    SETTINGS_FILE,
    normalizeDesktopSettings({ ...desktopSettings, ...patch })
  );

  if (
    prevShortcut !== desktopSettings.globalVoiceShortcut ||
    prevEnabled !== desktopSettings.globalVoiceShortcutEnabled
  ) {
    registerVoiceShortcut();
  }
  if (prevLogin !== desktopSettings.launchAtLogin || prevBg !== desktopSettings.runInBackground) {
    syncLoginItem();
  }
  syncDockVisibility();
  broadcastState();
  return snapshot();
}

function wireWindowGuards(win: BrowserWindow): void {
  // A task opened "in a new window" is another board window; the web goes to the browser.
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    const where = linkTarget(target, ORIGIN);
    if (where === 'board') openBoardWindow(target);
    else if (where === 'browser') void shell.openExternal(target);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, target) => {
    if (linkTarget(target, ORIGIN) === 'board') return;
    event.preventDefault();
    if (linkTarget(target, ORIGIN) === 'browser') void shell.openExternal(target);
  });
  win.webContents.on('context-menu', (_event, params) => {
    const items = contextMenuItems(params);
    if (items.length === 0) return;
    const template: MenuItemConstructorOptions[] = items.map((item) => {
      if (item.kind === 'separator') return { type: 'separator' };
      if (item.kind === 'copyLink') {
        return { label: 'Copy Link', click: () => { void clipboard.writeText(item.url); } };
      }
      return { role: item.role, enabled: item.enabled };
    });
    Menu.buildFromTemplate(template).popup({ window: win });
  });
}

function openBoardWindow(url = windowUrl, opts: { show?: boolean; isMain?: boolean } = {}): BrowserWindow {
  const show = opts.show ?? true;
  const isMain = opts.isMain ?? mainWindow === null;
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 720,
    minHeight: 480,
    show,
    title: 'Agent Master 3000',
    backgroundColor: '#0b0f19',
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });

  if (isMain) {
    mainWindow = win;
  }

  wireWindowGuards(win);

  win.on('close', (event) => {
    if (
      shouldHideOnClose({
        runInBackground: desktopSettings.runInBackground,
        quitting,
        isMainWindow: win === mainWindow
      })
    ) {
      event.preventDefault();
      win.hide();
      syncDockVisibility();
      syncTray();
    }
  });
  win.on('closed', () => {
    if (win === mainWindow) mainWindow = null;
    syncDockVisibility();
    syncTray();
  });
  win.on('show', () => {
    syncDockVisibility();
    syncTray();
  });
  win.on('hide', () => {
    syncDockVisibility();
    syncTray();
  });

  void win.loadURL(url);
  return win;
}

function showOrOpenWindow(): void {
  if (!ready) return;
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : BrowserWindow.getAllWindows()[0];
  if (!win) {
    openBoardWindow(windowUrl, { show: true, isMain: true });
    syncDockVisibility();
    syncTray();
    return;
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  syncDockVisibility();
  syncTray();
}

function toggleWindowVisibility(): void {
  if (!ready) return;
  if (hasVisibleWindow()) {
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : BrowserWindow.getAllWindows()[0];
    win?.hide();
    syncDockVisibility();
    syncTray();
    return;
  }
  showOrOpenWindow();
}

async function triggerVoiceToggle(): Promise<void> {
  if (!ready) return;
  let win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : BrowserWindow.getAllWindows()[0];
  if (!win) {
    win = openBoardWindow(windowUrl, { show: false, isMain: true });
  }
  if (win.webContents.isLoading()) {
    await new Promise<void>((resolve) => {
      win.webContents.once('did-finish-load', () => resolve());
      setTimeout(resolve, 4_000);
    });
  }
  if (!win.isDestroyed()) {
    win.webContents.send('desktop:voice-toggle');
  }
}

/** Dictation needs the microphone, finished turns notify, and copy/paste uses the clipboard; nothing else is granted. */
function grantBoardPermissions(): void {
  const allowed = new Set(['media', 'notifications', 'clipboard-sanitized-write', 'clipboard-read', 'fullscreen']);
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => {
    callback(allowed.has(permission) && isFromBoard(contents.getURL()));
  });
  session.defaultSession.setPermissionCheckHandler(
    (_contents, permission, origin) => allowed.has(permission) && isFromBoard(origin)
  );
}

function registerIpc(): void {
  const validSender = (event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) =>
    isFromBoard(event.senderFrame?.url || event.sender.getURL());

  ipcMain.handle('desktop:get-state', (event) => {
    if (!validSender(event)) throw new Error('Unauthorized sender');
    return snapshot();
  });
  ipcMain.handle('desktop:update-settings', (event, patch: Partial<DesktopSettings> | undefined) => {
    if (!validSender(event)) throw new Error('Unauthorized sender');
    return applySettingsPatch(patch ?? {});
  });
  ipcMain.on('desktop:voice-state', (event, next: DesktopVoiceState | undefined) => {
    if (!validSender(event) || !next || typeof next !== 'object') return;
    voiceState = {
      active: Boolean(next.active),
      phase: typeof next.phase === 'string' ? next.phase : 'off',
      muted: Boolean(next.muted)
    };
    syncTray();
  });
}

function buildMenu(): void {
  const shortcutHint = formatAcceleratorLabel(
    desktopSettings.globalVoiceShortcut,
    process.platform
  );
  const appMenu: MenuItemConstructorOptions = {
    label: app.name,
    submenu: [
      { role: 'about' },
      { label: 'Check for Updates…', click: () => { void checkForUpdates(true); } },
      { type: 'separator' },
      { role: 'services' },
      { type: 'separator' },
      { role: 'hide' },
      { role: 'hideOthers' },
      { role: 'unhide' },
      { type: 'separator' },
      { role: 'quit' }
    ]
  };
  const boardMenu: MenuItemConstructorOptions = {
    label: 'Board',
    submenu: [
      { label: 'New Window', accelerator: 'CmdOrCtrl+N', click: () => { if (ready) openBoardWindow(windowUrl, { isMain: false }); } },
      {
        label: voiceState.active ? `Stop Voice Mode (${shortcutHint})` : `Start Voice Mode (${shortcutHint})`,
        click: () => { void triggerVoiceToggle(); }
      },
      {
        label: 'Run in Background',
        type: 'checkbox',
        checked: desktopSettings.runInBackground,
        click: (item) => { applySettingsPatch({ runInBackground: item.checked }); }
      },
      { label: 'Check for Updates…', click: () => { void checkForUpdates(true); } },
      { type: 'separator' },
      { label: 'Open in Browser', click: () => { void shell.openExternal(ORIGIN); } },
      { label: 'Copy Board Address', click: () => { void clipboard.writeText(ORIGIN); } },
      { type: 'separator' },
      { label: 'Show Server Log', click: () => { shell.showItemInFolder(LOG_FILE); } }
    ]
  };
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [appMenu] : []),
      { role: 'editMenu' },
      { role: 'viewMenu' },
      boardMenu,
      { role: 'windowMenu' }
    ])
  );
}

function scheduleUpdateChecks(): void {
  if (!app.isPackaged) return;
  const initial = setTimeout(() => { void checkForUpdates(false); }, INITIAL_UPDATE_CHECK_MS);
  initial.unref();
  const periodic = setInterval(() => { void checkForUpdates(false); }, UPDATE_CHECK_INTERVAL_MS);
  periodic.unref();
}

async function useExistingBoard(): Promise<boolean> {
  const { response } = await dialog.showMessageBox({
    type: 'question',
    message: `A board is already running at ${ORIGIN}`,
    detail:
      'Probably agent-master-3000 started in a terminal. Show that board here, or quit and stop it first ' +
      'so this app can run its own?',
    buttons: ['Show It', 'Quit'],
    defaultId: 0,
    cancelId: 1
  });
  return response === 0;
}

function shouldStartHidden(): boolean {
  if (process.argv.includes('--background')) return true;
  if (process.platform === 'darwin' && desktopSettings.runInBackground) {
    try {
      return app.getLoginItemSettings().wasOpenedAtLogin;
    } catch {
      return false;
    }
  }
  return false;
}

async function launch(): Promise<void> {
  desktopSettings = loadDesktopSettings(SETTINGS_FILE);
  buildMenu();
  grantBoardPermissions();
  registerIpc();

  const shellEnv = await readShellEnv();
  const env = boardEnv({ inherited: process.env, shell: shellEnv, port: DESKTOP_PORT });
  windowUrl = boardWindowUrl(ORIGIN, env.BOARD_TOKEN?.trim() || undefined);

  if (await answers(ORIGIN)) {
    if (!(await useExistingBoard())) {
      app.quit();
      return;
    }
  } else {
    board = startBoard(env, ORIGIN, LOG_FILE);
    try {
      await board.ready;
    } catch (e) {
      dialog.showErrorBox(
        'Agent Master 3000 could not start its board',
        `${e instanceof Error ? e.message : String(e)}\n\n${logTail(LOG_FILE)}\n\nThe full log is ${LOG_FILE}.`
      );
      await board.stop();
      app.exit(1);
      return;
    }
  }

  ready = true;
  tray = createBoardTray({
    onToggleWindow: toggleWindowVisibility,
    onToggleVoice: () => { void triggerVoiceToggle(); },
    onToggleRunInBackground: (next) => { applySettingsPatch({ runInBackground: next }); },
    onToggleLaunchAtLogin: (next) => { applySettingsPatch({ launchAtLogin: next }); },
    onToggleHideDockIcon: (next) => { applySettingsPatch({ hideDockIcon: next }); },
    onOpenInBrowser: () => { void shell.openExternal(ORIGIN); },
    onCopyAddress: () => { void clipboard.writeText(ORIGIN); },
    onCheckForUpdates: () => { void checkForUpdates(true); },
    onQuit: () => {
      quitting = true;
      app.quit();
    }
  });
  registerVoiceShortcut();
  syncLoginItem();
  openBoardWindow(windowUrl, { show: !shouldStartHidden(), isMain: true });
  syncDockVisibility();
  syncTray();
  scheduleUpdateChecks();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showOrOpenWindow);
  // Keep running in the tray when background mode is active.
  app.on('window-all-closed', () => {
    if (!desktopSettings.runInBackground && process.platform !== 'darwin') {
      app.quit();
    }
  });
  app.on('activate', showOrOpenWindow);
  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    tray?.destroy();
    tray = null;
  });

  app.on('before-quit', (event) => {
    quitting = true;
    if (!board) return;
    event.preventDefault();
    const activeBoard = board;
    board = undefined;
    void activeBoard.stop().then(() => app.quit());
  });

  void app.whenReady().then(launch);
}
