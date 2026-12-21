/**
 * Reading before and after image bytes for a task's diff.
 *
 * Pre-image bytes (and both sides of `branch` scope) come from git objects via
 * `git show`; post-image bytes in `uncommitted` scope come from the working tree.
 * Paths are strictly constrained inside the task's workspace/repo root and
 * never touch OpenCode's own config/state/cache directories.
 */

import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { diffImageMime } from '../../shared/git/imageDiff.js';
import { xdgDirs } from '../../shared/setup/locations.js';
import { opencodeGlobalConfigDirs } from '../setup/locations.js';
import { DiffScope, resolveBaseRef, runGit } from './diff.js';

const execFileAsync = promisify(execFile);

/** Guardrail matching large asset previews so one diff image cannot exhaust memory. */
export const MAX_DIFF_IMAGE_BYTES = 20 * 1024 * 1024;
const GIT_SHOW_TIMEOUT_MS = 15_000;

export class DiffImageError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'DiffImageError';
  }
}

export interface DiffImageResult {
  bytes: Buffer;
  mimeType: string;
}

function isWithinDir(target: string, dir: string): boolean {
  const resolved = path.resolve(target);
  const base = path.resolve(dir);
  return resolved === base || resolved.startsWith(`${base}${path.sep}`);
}

function isForbiddenOpencodePath(target: string): boolean {
  const home = os.homedir();
  const xdg = xdgDirs(process.env, home);
  const forbidden = [
    path.join(home, '.local', 'share', 'opencode'),
    path.join(home, '.config', 'opencode'),
    path.join(home, '.cache', 'opencode'),
    path.join(xdg.data, 'opencode'),
    path.join(xdg.config, 'opencode'),
    path.join(xdg.cache, 'opencode'),
    ...opencodeGlobalConfigDirs()
  ];
  return forbidden.some((dir) => isWithinDir(target, dir));
}

function normalizeGitImagePath(rawPath: string): { gitPath: string; mimeType: string } {
  if (!rawPath || rawPath.includes('\0')) {
    throw new DiffImageError(400, 'Image path is invalid');
  }
  if (path.isAbsolute(rawPath) || rawPath.startsWith('/') || rawPath.startsWith('\\')) {
    throw new DiffImageError(400, 'Image path must be relative to the repository');
  }
  const normalized = rawPath.replace(/\\/g, '/').replace(/^\.\//, '');
  const segments = normalized.split('/');
  if (segments.length === 0 || segments.some((seg) => !seg || seg === '.' || seg === '..')) {
    throw new DiffImageError(400, 'Image path contains invalid segments');
  }
  const gitPath = segments.join('/');
  const mimeType = diffImageMime(gitPath);
  if (!mimeType) {
    throw new DiffImageError(400, 'Path does not point to a supported image file');
  }
  return { gitPath, mimeType };
}

async function readWorkingTreeImage(
  cwd: string,
  toplevel: string,
  gitPath: string,
  mimeType: string
): Promise<DiffImageResult | null> {
  const realCwd = await fs.promises.realpath(cwd).catch(() => path.resolve(cwd));
  const realTop = await fs.promises.realpath(toplevel).catch(() => path.resolve(toplevel));
  const roots = [realCwd];
  if (realTop !== realCwd && isWithinDir(realCwd, realTop)) {
    roots.push(realTop);
  }

  for (const root of roots) {
    const candidate = path.resolve(root, gitPath);
    if (!isWithinDir(candidate, root)) continue;
    if (!fs.existsSync(candidate)) continue;

    let realFile: string;
    try {
      realFile = await fs.promises.realpath(candidate);
    } catch {
      continue;
    }

    if (!isWithinDir(realFile, root) || isForbiddenOpencodePath(realFile)) {
      throw new DiffImageError(403, 'Access denied');
    }

    let stat: fs.Stats;
    try {
      stat = await fs.promises.stat(realFile);
    } catch {
      continue;
    }
    if (!stat.isFile()) return null;
    if (stat.size > MAX_DIFF_IMAGE_BYTES) {
      throw new DiffImageError(413, 'Image is too large to preview');
    }
    return { bytes: await fs.promises.readFile(realFile), mimeType };
  }

  return null;
}

async function readGitObjectImage(
  cwd: string,
  scope: DiffScope,
  side: 'before' | 'after',
  gitPath: string,
  mimeType: string
): Promise<DiffImageResult | null> {
  let rev: string;
  if (scope === 'uncommitted') {
    rev = 'HEAD';
  } else if (side === 'after') {
    rev = 'HEAD';
  } else {
    const branch = (await runGit(cwd, ['branch', '--show-current'])).trim() || undefined;
    const baseRef = await resolveBaseRef(cwd, branch);
    if (!baseRef) return null;
    const mergeBase = (await runGit(cwd, ['merge-base', baseRef, 'HEAD']).catch(() => baseRef)).trim();
    rev = mergeBase || baseRef;
  }

  try {
    const { stdout } = await execFileAsync('git', ['show', `${rev}:${gitPath}`], {
      cwd,
      timeout: GIT_SHOW_TIMEOUT_MS,
      encoding: 'buffer',
      maxBuffer: MAX_DIFF_IMAGE_BYTES + 1
    });
    if (stdout.length > MAX_DIFF_IMAGE_BYTES) {
      throw new DiffImageError(413, 'Image is too large to preview');
    }
    return { bytes: stdout, mimeType };
  } catch (e: unknown) {
    if (e instanceof DiffImageError) throw e;
    const err = e as { code?: string; message?: string };
    if (err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' || /maxBuffer/i.test(err.message || '')) {
      throw new DiffImageError(413, 'Image is too large to preview');
    }
    return null;
  }
}

export async function readDiffImage(params: {
  cwd: string;
  scope: DiffScope;
  side: 'before' | 'after';
  relativePath: string;
}): Promise<DiffImageResult | null> {
  const { gitPath, mimeType } = normalizeGitImagePath(params.relativePath);
  if (!params.cwd || !fs.existsSync(params.cwd)) return null;

  let toplevel: string;
  try {
    await runGit(params.cwd, ['rev-parse', '--is-inside-work-tree']);
    toplevel = (await runGit(params.cwd, ['rev-parse', '--show-toplevel'])).trim() || params.cwd;
  } catch {
    return null;
  }

  if (params.scope === 'uncommitted' && params.side === 'after') {
    return readWorkingTreeImage(params.cwd, toplevel, gitPath, mimeType);
  }
  return readGitObjectImage(params.cwd, params.scope, params.side, gitPath, mimeType);
}
