/**
 * Pure update-check and install-script logic for the desktop Mac app.
 *
 * The Mac app is ad-hoc signed (`identity: "-"`), so Squirrel.Mac /
 * `electron-updater` cannot verify its code signature. Instead, the app checks
 * GitHub Releases directly, verifies the downloaded DMG against the release's
 * `SHA256SUMS.txt`, extracts the `.app` bundle, and hands off replacement and
 * relaunch to a detached shell script once the current process exits.
 *
 * All decisions live here so they are testable without network or Electron;
 * `desktop/updater.ts` does the actual HTTP, hdiutil, and dialog I/O.
 */

export const GITHUB_REPO = 'dino-keskic/agent-master-3000';
export const LATEST_RELEASE_API_URL = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
export const RELEASES_PAGE_URL = `https://github.com/${GITHUB_REPO}/releases`;

export interface GitHubReleaseAsset {
  name: string;
  browser_download_url: string;
  size?: number;
}

export interface GitHubReleasePayload {
  tag_name?: string;
  html_url?: string;
  body?: string | null;
  draft?: boolean;
  prerelease?: boolean;
  assets?: GitHubReleaseAsset[];
}

export interface MacReleaseUpdate {
  version: string;
  tag: string;
  releaseUrl: string;
  notes: string;
  dmgAsset: {
    name: string;
    url: string;
    size: number;
  };
  checksumsUrl?: string;
}

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com'
]);

/** Parses `v1.2.3` or `1.2.3-rc.1` into numeric parts, or `undefined` if invalid. */
export function parseSemver(raw: string): ParsedSemver | undefined {
  const cleaned = raw.trim().replace(/^v/i, '');
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(cleaned);
  if (!match) return undefined;
  const [, major, minor, patch, pre] = match;
  return {
    major: Number(major),
    minor: Number(minor),
    patch: Number(patch),
    prerelease: pre ? pre.split('.') : []
  };
}

/** Returns `-1`, `0`, or `1` comparing two semver strings, or `undefined` if either is unparseable. */
export function compareSemver(a: string, b: string): -1 | 0 | 1 | undefined {
  const left = parseSemver(a);
  const right = parseSemver(b);
  if (!left || !right) return undefined;

  for (const key of ['major', 'minor', 'patch'] as const) {
    if (left[key] !== right[key]) return left[key] > right[key] ? 1 : -1;
  }

  // A release without prerelease tags is newer than one with prerelease tags.
  if (left.prerelease.length === 0 && right.prerelease.length === 0) return 0;
  if (left.prerelease.length === 0) return 1;
  if (right.prerelease.length === 0) return -1;

  const len = Math.max(left.prerelease.length, right.prerelease.length);
  for (let i = 0; i < len; i += 1) {
    const l = left.prerelease[i];
    const r = right.prerelease[i];
    if (l === undefined) return -1;
    if (r === undefined) return 1;
    if (l === r) continue;
    const lNum = /^\d+$/.test(l);
    const rNum = /^\d+$/.test(r);
    if (lNum && rNum) return Number(l) > Number(r) ? 1 : -1;
    if (lNum !== rNum) return lNum ? -1 : 1;
    return l > r ? 1 : -1;
  }
  return 0;
}

export function isNewerVersion(candidate: string, current: string): boolean {
  return compareSemver(candidate, current) === 1;
}

/** True only for HTTPS URLs served from GitHub's release domains. */
export function isTrustedReleaseUrl(rawUrl: string): boolean {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  return url.protocol === 'https:' && ALLOWED_DOWNLOAD_HOSTS.has(url.hostname.toLowerCase());
}

/**
 * Picks a newer Mac DMG update from a GitHub Releases payload, or `null` when
 * the current version is already up to date or no matching asset exists.
 */
export function selectMacUpdate(
  release: GitHubReleasePayload,
  currentVersion: string,
  arch: string
): MacReleaseUpdate | null {
  if (release.draft || release.prerelease) return null;
  const tag = release.tag_name?.trim();
  if (!tag) return null;
  const parsed = parseSemver(tag);
  if (!parsed || !isNewerVersion(tag, currentVersion)) return null;

  const assets = release.assets ?? [];
  const lowerArch = arch.toLowerCase();
  const dmgAssets = assets.filter(
    (asset) => asset.name.toLowerCase().endsWith('.dmg') && isTrustedReleaseUrl(asset.browser_download_url)
  );
  const dmg =
    dmgAssets.find((asset) => asset.name.toLowerCase().includes(`-${lowerArch}.dmg`)) ??
    dmgAssets.find((asset) => asset.name.toLowerCase().includes(lowerArch)) ??
    (dmgAssets.length === 1 ? dmgAssets[0] : undefined);
  if (!dmg) return null;

  const checksums = assets.find(
    (asset) => asset.name === 'SHA256SUMS.txt' && isTrustedReleaseUrl(asset.browser_download_url)
  );

  const releaseUrl =
    release.html_url && isTrustedReleaseUrl(release.html_url) ? release.html_url : RELEASES_PAGE_URL;

  return {
    version: `${parsed.major}.${parsed.minor}.${parsed.patch}`,
    tag,
    releaseUrl,
    notes: (release.body ?? '').trim(),
    dmgAsset: {
      name: dmg.name,
      url: dmg.browser_download_url,
      size: dmg.size ?? 0
    },
    checksumsUrl: checksums?.browser_download_url
  };
}

/** Extracts the lowercase SHA-256 hex digest for `filename` from `SHA256SUMS.txt`. */
export function parseSha256Sums(content: string, filename: string): string | undefined {
  const target = filename.trim();
  if (!target) return undefined;
  for (const line of content.split(/\r?\n/)) {
    const match = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(line.trim());
    if (!match) continue;
    const [, hash, name] = match;
    if (hash && name && name.trim() === target) return hash.toLowerCase();
  }
  return undefined;
}

/**
 * Resolves the enclosing `.app` bundle path from `app.getPath('exe')` on macOS.
 * Returns `undefined` when running from Electron's dev binary or outside a `.app`.
 */
export function appBundlePathFromExe(exePath: string): string | undefined {
  const normalized = exePath.replace(/\\/g, '/');
  const marker = '/Contents/MacOS/';
  const index = normalized.indexOf(marker);
  if (index <= 0) return undefined;
  const bundle = normalized.slice(0, index);
  if (!bundle.endsWith('.app')) return undefined;
  if (bundle.endsWith('/Electron.app')) return undefined;
  return bundle;
}

/** POSIX single-quote escaping safe for arbitrary file paths. */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export interface InstallScriptOptions {
  pid: number;
  appBundlePath: string;
  stagedAppPath: string;
  tempDir: string;
}

/**
 * Generates the detached POSIX shell script that waits for the running app to
 * exit, swaps in the staged `.app` bundle (with backup/rollback), clears the
 * quarantine attribute, cleans up temp files, and relaunches the app.
 */
export function buildInstallScript(options: InstallScriptOptions): string {
  const pid = Math.floor(options.pid);
  const appPath = shellQuote(options.appBundlePath);
  const backupPath = shellQuote(`${options.appBundlePath}.backup`);
  const stagedPath = shellQuote(options.stagedAppPath);
  const tempDir = shellQuote(options.tempDir);

  return [
    '#!/bin/sh',
    'set -eu',
    `PID=${pid}`,
    `APP_PATH=${appPath}`,
    `BACKUP_PATH=${backupPath}`,
    `STAGED_PATH=${stagedPath}`,
    `TEMP_DIR=${tempDir}`,
    '',
    'i=0',
    'while kill -0 "$PID" 2>/dev/null; do',
    '  i=$((i + 1))',
    '  if [ "$i" -ge 150 ]; then break; fi',
    '  sleep 0.2',
    'done',
    '',
    'rm -rf "$BACKUP_PATH"',
    'if [ -d "$APP_PATH" ]; then',
    '  mv "$APP_PATH" "$BACKUP_PATH"',
    'fi',
    '',
    'if ditto "$STAGED_PATH" "$APP_PATH"; then',
    '  xattr -dr com.apple.quarantine "$APP_PATH" 2>/dev/null || true',
    '  rm -rf "$BACKUP_PATH" "$TEMP_DIR"',
    '  open -n "$APP_PATH"',
    'else',
    '  rm -rf "$APP_PATH"',
    '  if [ -d "$BACKUP_PATH" ]; then mv "$BACKUP_PATH" "$APP_PATH"; fi',
    '  rm -rf "$TEMP_DIR"',
    '  exit 1',
    'fi',
    ''
  ].join('\n');
}
