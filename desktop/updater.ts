import crypto from 'crypto';
import { execFile, spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { app, BrowserWindow, dialog, shell } from 'electron';
import {
  GitHubReleasePayload,
  LATEST_RELEASE_API_URL,
  MacReleaseUpdate,
  RELEASES_PAGE_URL,
  appBundlePathFromExe,
  buildInstallScript,
  parseSha256Sums,
  selectMacUpdate
} from '../shared/desktop/updater.js';

/**
 * Checks GitHub Releases for a newer Mac app, downloads and verifies its DMG,
 * and replaces the running `.app` bundle automatically on restart.
 *
 * All version, asset, checksum, and script decisions live in
 * `shared/desktop/updater.ts`; this module performs the network, hdiutil,
 * ditto, and Electron dialog I/O.
 */

const execFileAsync = promisify(execFile);
const CHECK_TIMEOUT_MS = 15_000;
const DOWNLOAD_TIMEOUT_MS = 5 * 60_000;
const USER_AGENT = `agent-master-3000/${app.getVersion()}`;

let busy = false;
let dismissedVersion: string | undefined;

function activeWindow(): BrowserWindow | undefined {
  return BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
}

function setProgress(ratio: number): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.setProgressBar(ratio);
  }
}

async function fetchLatestRelease(): Promise<GitHubReleasePayload> {
  const response = await fetch(LATEST_RELEASE_API_URL, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': USER_AGENT
    },
    signal: AbortSignal.timeout(CHECK_TIMEOUT_MS)
  });
  if (!response.ok) {
    throw new Error(`GitHub Releases returned HTTP ${response.status}`);
  }
  return (await response.json()) as GitHubReleasePayload;
}

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(CHECK_TIMEOUT_MS)
  });
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url} (HTTP ${response.status})`);
  }
  return await response.text();
}

/** Downloads `url` to `destPath`, returning its SHA-256 hex digest while updating the Dock progress bar. */
async function downloadAndHash(url: string, destPath: string, expectedSize: number): Promise<string> {
  const response = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)
  });
  if (!response.ok || !response.body) {
    throw new Error(`Download failed (HTTP ${response.status})`);
  }

  const total = Number(response.headers.get('content-length')) || expectedSize;
  const hash = crypto.createHash('sha256');
  const out = fs.createWriteStream(destPath);
  const reader = response.body.getReader();
  let received = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      hash.update(chunk);
      if (!out.write(chunk)) {
        await new Promise<void>((resolve) => out.once('drain', resolve));
      }
      received += chunk.length;
      if (total > 0) setProgress(Math.min(0.95, received / total));
    }
    await new Promise<void>((resolve, reject) => {
      out.end(() => resolve());
      out.on('error', reject);
    });
  } catch (err) {
    out.destroy();
    throw err;
  }

  return hash.digest('hex');
}

function summarizeNotes(notes: string): string {
  const cleaned = notes.replace(/\r\n/g, '\n').trim();
  if (!cleaned) return '';
  const max = 420;
  return cleaned.length > max ? `${cleaned.slice(0, max).trimEnd()}…` : cleaned;
}

async function installUpdate(update: MacReleaseUpdate): Promise<void> {
  if (process.platform !== 'darwin') {
    await shell.openExternal(update.releaseUrl);
    return;
  }

  const appBundlePath = appBundlePathFromExe(app.getPath('exe'));
  if (!appBundlePath) {
    const { response } = await dialog.showMessageBox({
      type: 'info',
      message: `Agent Master 3000 v${update.version} is ready on GitHub`,
      detail: 'Automatic installation only applies to an installed .app bundle. Open the release page to download it?',
      buttons: ['Open Release Page', 'Cancel'],
      defaultId: 0,
      cancelId: 1
    });
    if (response === 0) void shell.openExternal(update.releaseUrl);
    return;
  }

  try {
    fs.accessSync(path.dirname(appBundlePath), fs.constants.W_OK);
  } catch {
    const { response } = await dialog.showMessageBox({
      type: 'warning',
      message: 'Cannot replace the app in place',
      detail: `${path.dirname(appBundlePath)} is not writable by your user. Move Agent Master 3000.app to a writable folder or download the release manually.`,
      buttons: ['Open Release Page', 'Cancel'],
      defaultId: 0,
      cancelId: 1
    });
    if (response === 0) void shell.openExternal(update.releaseUrl);
    return;
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'am3000-update-'));
  const dmgPath = path.join(tempDir, update.dmgAsset.name);
  const mountDir = path.join(tempDir, 'mount');
  const stagedAppPath = path.join(tempDir, 'staged.app');
  let mounted = false;
  let handoffStarted = false;

  try {
    setProgress(0.05);
    const actualSha256 = await downloadAndHash(update.dmgAsset.url, dmgPath, update.dmgAsset.size);

    if (update.checksumsUrl) {
      const sums = await fetchText(update.checksumsUrl);
      const expectedSha256 = parseSha256Sums(sums, update.dmgAsset.name);
      if (expectedSha256 && actualSha256 !== expectedSha256) {
        throw new Error('Downloaded update failed SHA-256 checksum verification.');
      }
    }

    setProgress(0.97);
    fs.mkdirSync(mountDir, { recursive: true });
    await execFileAsync('/usr/bin/hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mountDir, dmgPath]);
    mounted = true;

    const appEntry = fs.readdirSync(mountDir).find((entry) => entry.endsWith('.app'));
    if (!appEntry) {
      throw new Error('The downloaded DMG did not contain a .app bundle.');
    }

    await execFileAsync('/usr/bin/ditto', [path.join(mountDir, appEntry), stagedAppPath]);
    await execFileAsync('/usr/bin/hdiutil', ['detach', mountDir, '-force']);
    mounted = false;

    const scriptPath = path.join(tempDir, 'install.sh');
    const script = buildInstallScript({
      pid: process.pid,
      appBundlePath,
      stagedAppPath,
      tempDir
    });
    fs.writeFileSync(scriptPath, script, { mode: 0o700 });

    const child = spawn('/bin/sh', [scriptPath], {
      detached: true,
      stdio: 'ignore'
    });
    child.unref();
    handoffStarted = true;

    setProgress(-1);
    app.quit();
  } finally {
    setProgress(-1);
    if (mounted) {
      await execFileAsync('/usr/bin/hdiutil', ['detach', mountDir, '-force']).catch(() => {});
    }
    if (!handoffStarted) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }
}

export async function checkForUpdates(interactive: boolean): Promise<void> {
  if (busy) {
    if (interactive) {
      await dialog.showMessageBox({
        type: 'info',
        message: 'Update check already in progress',
        detail: 'Agent Master 3000 is already checking for or downloading an update.'
      });
    }
    return;
  }

  busy = true;
  try {
    const currentVersion = app.getVersion();
    const release = await fetchLatestRelease();
    const update = selectMacUpdate(release, currentVersion, process.arch);

    if (!update) {
      if (interactive) {
        await dialog.showMessageBox({
          type: 'info',
          message: 'Agent Master 3000 is up to date',
          detail: `Version ${currentVersion} is the latest available release.`
        });
      }
      return;
    }

    if (!interactive && dismissedVersion === update.version) return;

    const summary = summarizeNotes(update.notes);
    const detail = [
      `You are currently on v${currentVersion}. Download and install v${update.version} now? The app will restart automatically.`,
      summary ? `\n${summary}` : ''
    ].join('\n');

    const parent = activeWindow();
    const options = {
      type: 'info' as const,
      message: `Agent Master 3000 v${update.version} is available`,
      detail,
      buttons: ['Install and Restart', 'Release Notes', 'Later'],
      defaultId: 0,
      cancelId: 2
    };
    const { response } = parent
      ? await dialog.showMessageBox(parent, options)
      : await dialog.showMessageBox(options);

    if (response === 0) {
      await installUpdate(update);
    } else if (response === 1) {
      void shell.openExternal(update.releaseUrl);
    } else {
      dismissedVersion = update.version;
    }
  } catch (err) {
    if (interactive) {
      const { response } = await dialog.showMessageBox({
        type: 'error',
        message: 'Could not update Agent Master 3000',
        detail: err instanceof Error ? err.message : String(err),
        buttons: ['Open Releases Page', 'OK'],
        defaultId: 1,
        cancelId: 1
      });
      if (response === 0) void shell.openExternal(RELEASES_PAGE_URL);
    }
  } finally {
    busy = false;
  }
}
