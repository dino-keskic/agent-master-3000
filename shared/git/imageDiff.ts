/**
 * Pure decisions for image files inside a git diff: which changed paths are
 * previewable images, which sides (before/after) have a version to show, how
 * image diff URLs are built, and how click-to-pin comment coordinates are
 * normalized and formatted.
 */

import { ImageCommentPin } from '../types.js';
import { DiffFile } from './diff.js';

export const DIFF_IMAGE_EXTENSIONS: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml'
};

const PIN_PRECISION = 10_000;

function roundPinCoord(value: number): number {
  return Math.round(value * PIN_PRECISION) / PIN_PRECISION;
}

function clampUnit(value: number): number {
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

/** Image MIME type for a changed file path, or null if not a supported image extension. */
export function diffImageMime(filePath: string): string | null {
  const base = filePath.split(/[\\/]/).pop() || '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return null;
  const ext = base.slice(dot).toLowerCase();
  return DIFF_IMAGE_EXTENSIONS[ext] ?? null;
}

export function isSvgImage(filePath: string): boolean {
  return diffImageMime(filePath) === 'image/svg+xml';
}

export function isRasterDiffImage(filePath: string): boolean {
  const mime = diffImageMime(filePath);
  return mime !== null && mime !== 'image/svg+xml';
}

export function isDiffImageFile(file: Pick<DiffFile, 'path' | 'oldPath'>): boolean {
  if (diffImageMime(file.path) !== null) return true;
  return !!file.oldPath && diffImageMime(file.oldPath) !== null;
}

/** Paths to fetch for the before and after panes of an image diff entry. */
export function diffImageSides(
  file: Pick<DiffFile, 'path' | 'oldPath' | 'status'>
): { beforePath?: string; afterPath?: string } {
  if (file.status === 'added') {
    return { afterPath: diffImageMime(file.path) ? file.path : undefined };
  }
  if (file.status === 'deleted') {
    const deletedPath = file.oldPath ?? file.path;
    return { beforePath: diffImageMime(deletedPath) ? deletedPath : undefined };
  }
  if (file.status === 'renamed') {
    const oldPath = file.oldPath ?? file.path;
    return {
      beforePath: diffImageMime(oldPath) ? oldPath : undefined,
      afterPath: diffImageMime(file.path) ? file.path : undefined
    };
  }
  const hasImage = diffImageMime(file.path) !== null;
  return {
    beforePath: hasImage ? file.path : undefined,
    afterPath: hasImage ? file.path : undefined
  };
}

export function diffImageUrl(params: {
  taskId: string;
  cwd: string;
  scope: 'uncommitted' | 'branch';
  side: 'before' | 'after';
  path: string;
  revision?: number;
}): string {
  const query = new URLSearchParams({
    cwd: params.cwd,
    scope: params.scope,
    side: params.side,
    path: params.path
  });
  if (params.revision !== undefined) {
    query.set('v', String(params.revision));
  }
  return `/api/tasks/${encodeURIComponent(params.taskId)}/diff/image?${query.toString()}`;
}

/** Validate and normalize a pin payload from client input or persisted state. */
export function normalizeImagePin(raw: unknown): ImageCommentPin | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const candidate = raw as { x?: unknown; y?: unknown; version?: unknown };
  if (candidate.version !== 'before' && candidate.version !== 'after') return undefined;
  if (typeof candidate.x !== 'number' || typeof candidate.y !== 'number') return undefined;
  if (!Number.isFinite(candidate.x) || !Number.isFinite(candidate.y)) return undefined;
  if (candidate.x < 0 || candidate.x > 1 || candidate.y < 0 || candidate.y > 1) return undefined;
  return {
    x: roundPinCoord(candidate.x),
    y: roundPinCoord(candidate.y),
    version: candidate.version
  };
}

/** Convert a pointer click on a rendered image rect into normalized [0, 1] coordinates. */
export function clickToImagePin(
  rect: { left: number; top: number; width: number; height: number },
  clientX: number,
  clientY: number,
  version: 'before' | 'after'
): ImageCommentPin | null {
  if (!Number.isFinite(rect.width) || !Number.isFinite(rect.height) || rect.width <= 0 || rect.height <= 0) {
    return null;
  }
  if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
  return {
    x: roundPinCoord(clampUnit((clientX - rect.left) / rect.width)),
    y: roundPinCoord(clampUnit((clientY - rect.top) / rect.height)),
    version
  };
}

export function formatImagePin(pin: ImageCommentPin): string {
  return `${pin.version}, ${Math.round(pin.x * 100)}%, ${Math.round(pin.y * 100)}%`;
}
