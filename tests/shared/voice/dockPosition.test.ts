import test from 'node:test';
import assert from 'node:assert';
import {
  DOCK_MARGIN,
  clampDockPosition,
  defaultDockPosition,
  dockPopoverPlacement,
  nudgeDockPosition,
  parseDockPosition,
  presetDockPosition
} from '../../../shared/voice/dockPosition.js';

const VIEWPORT = { width: 1200, height: 800 };
const DOCK = { width: 400, height: 48 };

test('clamps dock coordinates inside the viewport with margin', () => {
  assert.deepStrictEqual(clampDockPosition({ x: -100, y: -50 }, VIEWPORT, DOCK), {
    x: DOCK_MARGIN,
    y: DOCK_MARGIN
  });
  assert.deepStrictEqual(clampDockPosition({ x: 5000, y: 5000 }, VIEWPORT, DOCK), {
    x: VIEWPORT.width - DOCK.width - DOCK_MARGIN,
    y: VIEWPORT.height - DOCK.height - DOCK_MARGIN
  });
  assert.deepStrictEqual(clampDockPosition({ x: 320.4, y: 120.6 }, VIEWPORT, DOCK), {
    x: 320,
    y: 121
  });
  // Falls back to 0 margin when the viewport is narrower than the dock + margins.
  assert.deepStrictEqual(clampDockPosition({ x: 20, y: 20 }, { width: 390, height: 60 }, DOCK), {
    x: 0,
    y: 12
  });
});

test('computes bottom-center default and top/bottom presets', () => {
  assert.deepStrictEqual(defaultDockPosition(VIEWPORT, DOCK), { x: 400, y: 740 });
  assert.deepStrictEqual(presetDockPosition('top', VIEWPORT, DOCK), { x: 400, y: 12 });
  assert.deepStrictEqual(presetDockPosition('bottom', VIEWPORT, DOCK), { x: 400, y: 740 });
});

test('nudges dock position with arrow keys and clamps at edges', () => {
  assert.deepStrictEqual(nudgeDockPosition({ x: 200, y: 200 }, 'ArrowLeft', 20, VIEWPORT, DOCK), {
    point: { x: 180, y: 200 },
    announcement: 'moved left'
  });
  assert.deepStrictEqual(nudgeDockPosition({ x: 200, y: 200 }, 'ArrowRight', 20, VIEWPORT, DOCK), {
    point: { x: 220, y: 200 },
    announcement: 'moved right'
  });
  assert.deepStrictEqual(nudgeDockPosition({ x: 200, y: 15 }, 'ArrowUp', 20, VIEWPORT, DOCK), {
    point: { x: 200, y: DOCK_MARGIN },
    announcement: 'moved up'
  });
  assert.deepStrictEqual(nudgeDockPosition({ x: 200, y: 740 }, 'ArrowDown', 20, VIEWPORT, DOCK), {
    point: { x: 200, y: VIEWPORT.height - DOCK.height - DOCK_MARGIN },
    announcement: 'moved down'
  });
  assert.strictEqual(nudgeDockPosition({ x: 200, y: 200 }, 'Enter', 20, VIEWPORT, DOCK), null);
});

test('flips popover placement downward when dock is in the upper half', () => {
  assert.strictEqual(dockPopoverPlacement(null, VIEWPORT, DOCK), 'top');
  assert.strictEqual(dockPopoverPlacement({ x: 400, y: 20 }, VIEWPORT, DOCK), 'bottom');
  assert.strictEqual(dockPopoverPlacement({ x: 400, y: 700 }, VIEWPORT, DOCK), 'top');
});

test('validates stored dock positions and rejects malformed values', () => {
  assert.deepStrictEqual(parseDockPosition({ x: 120, y: 40 }), { x: 120, y: 40 });
  assert.strictEqual(parseDockPosition(null), null);
  assert.strictEqual(parseDockPosition({ x: '120', y: 40 }), null);
  assert.strictEqual(parseDockPosition({ x: Number.NaN, y: 40 }), null);
  assert.strictEqual(parseDockPosition({ x: 120, y: Number.POSITIVE_INFINITY }), null);
});
