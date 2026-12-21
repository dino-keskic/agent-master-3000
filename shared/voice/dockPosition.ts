/**
 * Pure viewport-clamping, keyboard-nudge, and placement decisions for the
 * floating VoiceDock widget.
 *
 * Kept DOM-free so drag boundaries, resize re-clamping, preset docking, and
 * popover direction are unit-tested without a browser; pointer capture and
 * listeners live in `src/components/voice/useDockDrag.ts`.
 */

export interface DockPoint {
  x: number;
  y: number;
}

export interface DockSize {
  width: number;
  height: number;
}

export type DockPreset = 'top' | 'bottom';

export const DOCK_MARGIN = 10;
export const DOCK_DEFAULT_BOTTOM_OFFSET = 12;
export const DOCK_KEYBOARD_STEP = 20;
export const DOCK_DRAG_THRESHOLD_PX = 4;

/** Clamp a dock coordinate so the widget always stays reachable inside the viewport. */
export function clampDockPosition(
  point: DockPoint,
  viewport: DockSize,
  dock: DockSize,
  margin: number = DOCK_MARGIN
): DockPoint {
  const safeMarginX = dock.width + margin * 2 <= viewport.width ? margin : 0;
  const safeMarginY = dock.height + margin * 2 <= viewport.height ? margin : 0;
  const maxX = Math.max(safeMarginX, viewport.width - dock.width - safeMarginX);
  const maxY = Math.max(safeMarginY, viewport.height - dock.height - safeMarginY);

  return {
    x: Math.round(Math.max(safeMarginX, Math.min(point.x, maxX))),
    y: Math.round(Math.max(safeMarginY, Math.min(point.y, maxY)))
  };
}

/** Default bottom-center placement used before the widget has been moved. */
export function defaultDockPosition(viewport: DockSize, dock: DockSize): DockPoint {
  return clampDockPosition(
    {
      x: (viewport.width - dock.width) / 2,
      y: viewport.height - dock.height - DOCK_DEFAULT_BOTTOM_OFFSET
    },
    viewport,
    dock
  );
}

/** Single-click/tap preset placement so the widget can be moved without dragging. */
export function presetDockPosition(
  preset: DockPreset,
  viewport: DockSize,
  dock: DockSize
): DockPoint {
  if (preset === 'top') {
    return clampDockPosition(
      { x: (viewport.width - dock.width) / 2, y: DOCK_DEFAULT_BOTTOM_OFFSET },
      viewport,
      dock
    );
  }
  return defaultDockPosition(viewport, dock);
}

/** Arrow-key movement for the focused drag handle; returns null for non-arrow keys. */
export function nudgeDockPosition(
  current: DockPoint,
  key: string,
  step: number,
  viewport: DockSize,
  dock: DockSize
): { point: DockPoint; announcement: string } | null {
  let dx = 0;
  let dy = 0;
  let announcement = '';

  switch (key) {
    case 'ArrowLeft':
      dx = -step;
      announcement = 'moved left';
      break;
    case 'ArrowRight':
      dx = step;
      announcement = 'moved right';
      break;
    case 'ArrowUp':
      dy = -step;
      announcement = 'moved up';
      break;
    case 'ArrowDown':
      dy = step;
      announcement = 'moved down';
      break;
    default:
      return null;
  }

  return {
    point: clampDockPosition({ x: current.x + dx, y: current.y + dy }, viewport, dock),
    announcement
  };
}

/** Open the transcript/settings popover downward when the dock sits in the upper half. */
export function dockPopoverPlacement(
  point: DockPoint | null,
  viewport: DockSize,
  dock: DockSize
): 'top' | 'bottom' {
  if (!point) return 'top';
  return point.y + dock.height / 2 < viewport.height / 2 ? 'bottom' : 'top';
}

/** Validate a stored `{ x, y }` position read from localStorage. */
export function parseDockPosition(raw: unknown): DockPoint | null {
  if (!raw || typeof raw !== 'object') return null;
  const { x, y } = raw as { x?: unknown; y?: unknown };
  if (typeof x !== 'number' || !Number.isFinite(x)) return null;
  if (typeof y !== 'number' || !Number.isFinite(y)) return null;
  return { x, y };
}
