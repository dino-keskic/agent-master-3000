import fs from 'fs';
import path from 'path';
import {
  DEFAULT_DESKTOP_SETTINGS,
  DesktopSettings,
  normalizeDesktopSettings
} from '../shared/desktop/background.js';

/**
 * Persists desktop app background-mode and global shortcut preferences under
 * Electron's `userData` directory.
 */

export function loadDesktopSettings(settingsFile: string): DesktopSettings {
  try {
    const raw = fs.readFileSync(settingsFile, 'utf-8');
    return normalizeDesktopSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_DESKTOP_SETTINGS };
  }
}

export function saveDesktopSettings(
  settingsFile: string,
  settings: DesktopSettings
): DesktopSettings {
  const clean = normalizeDesktopSettings(settings);
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  const tmp = `${settingsFile}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(clean, null, 2)}\n`, 'utf-8');
  fs.renameSync(tmp, settingsFile);
  return clean;
}
