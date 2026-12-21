import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  DOCK_DRAG_THRESHOLD_PX,
  DOCK_KEYBOARD_STEP,
  DockPoint,
  DockPreset,
  DockSize,
  clampDockPosition,
  defaultDockPosition,
  dockPopoverPlacement,
  nudgeDockPosition,
  presetDockPosition
} from '../../../shared/voice/dockPosition';
import { loadDockPosition, saveDockPosition } from '../../voice/voicePrefs';

/**
 * Pointer-capture dragging, keyboard arrow movement, viewport re-clamping, and
 * position persistence for the floating VoiceDock widget.
 *
 * Pure boundary math lives in `shared/voice/dockPosition.ts`; this hook owns
 * DOM measurements, pointer capture, resize listeners, and live-region copy.
 */

interface DragSession {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  offsetX: number;
  offsetY: number;
  moved: boolean;
  latest: DockPoint;
}

function viewportSize(): DockSize {
  return { width: window.innerWidth, height: window.innerHeight };
}

function measureDock(el: HTMLElement | null): DockSize {
  if (!el) return { width: 320, height: 48 };
  const rect = el.getBoundingClientRect();
  return {
    width: rect.width || el.offsetWidth || 320,
    height: rect.height || el.offsetHeight || 48
  };
}

export function useDockDrag(
  dockRef: React.RefObject<HTMLDivElement | null>,
  handleRef: React.RefObject<HTMLButtonElement | null>
) {
  const dragRef = useRef<DragSession | null>(null);
  const announceTimerRef = useRef<number | null>(null);

  const [position, setPosition] = useState<DockPoint | null>(() => loadDockPosition());
  const [dragging, setDragging] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [popoverPosition, setPopoverPosition] = useState<'top' | 'bottom'>('top');

  const announce = useCallback((message: string) => {
    setAnnouncement(message);
    if (announceTimerRef.current !== null) window.clearTimeout(announceTimerRef.current);
    announceTimerRef.current = window.setTimeout(() => {
      setAnnouncement('');
      announceTimerRef.current = null;
    }, 1000);
  }, []);

  useEffect(() => {
    return () => {
      if (announceTimerRef.current !== null) window.clearTimeout(announceTimerRef.current);
    };
  }, []);

  // Re-clamp stored position whenever the viewport or dock dimensions change
  // so the widget stays reachable across resizes and status-text width changes.
  useEffect(() => {
    const sync = () => {
      const vp = viewportSize();
      const size = measureDock(dockRef.current);
      setPosition((prev) => {
        if (!prev) {
          setPopoverPosition('top');
          return prev;
        }
        const clamped = clampDockPosition(prev, vp, size);
        setPopoverPosition(dockPopoverPlacement(clamped, vp, size));
        return clamped.x === prev.x && clamped.y === prev.y ? prev : clamped;
      });
    };

    window.addEventListener('resize', sync);
    const el = dockRef.current;
    const observer = typeof ResizeObserver !== 'undefined' && el ? new ResizeObserver(sync) : null;
    if (observer && el) observer.observe(el);

    return () => {
      window.removeEventListener('resize', sync);
      observer?.disconnect();
    };
  }, [dockRef]);

  const commitPosition = useCallback((next: DockPoint) => {
    const vp = viewportSize();
    const size = measureDock(dockRef.current);
    const clamped = clampDockPosition(next, vp, size);
    setPosition(clamped);
    setPopoverPosition(dockPopoverPlacement(clamped, vp, size));
    saveDockPosition(clamped);
  }, [dockRef]);

  const onPointerDown = useCallback((event: React.PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    const control = target?.closest('button, input, select, textarea, a');
    if (control && control !== handleRef.current) return;

    const el = dockRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    dragRef.current = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
      moved: false,
      latest: { x: rect.left, y: rect.top }
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }, [dockRef, handleRef]);

  const onPointerMove = useCallback((event: React.PointerEvent<HTMLElement>) => {
    const session = dragRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;

    if (!session.moved) {
      const dist = Math.hypot(
        event.clientX - session.startClientX,
        event.clientY - session.startClientY
      );
      if (dist < DOCK_DRAG_THRESHOLD_PX) return;
      session.moved = true;
      setDragging(true);
    }

    const vp = viewportSize();
    const size = measureDock(dockRef.current);
    const clamped = clampDockPosition(
      { x: event.clientX - session.offsetX, y: event.clientY - session.offsetY },
      vp,
      size
    );
    session.latest = clamped;
    setPosition(clamped);
    setPopoverPosition(dockPopoverPlacement(clamped, vp, size));
  }, [dockRef]);

  const finishDrag = useCallback(() => {
    const session = dragRef.current;
    dragRef.current = null;
    setDragging(false);
    if (session?.moved) {
      saveDockPosition(session.latest);
    }
  }, []);

  const onHandleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>) => {
      if (event.key === 'Home') {
        event.preventDefault();
        setPosition(null);
        setPopoverPosition('top');
        saveDockPosition(null);
        announce('Voice dock reset to bottom center');
        return;
      }

      const vp = viewportSize();
      const size = measureDock(dockRef.current);
      const current = position ?? defaultDockPosition(vp, size);
      const step = event.shiftKey ? DOCK_KEYBOARD_STEP * 3 : DOCK_KEYBOARD_STEP;
      const result = nudgeDockPosition(current, event.key, step, vp, size);
      if (!result) return;

      event.preventDefault();
      commitPosition(result.point);
      announce(`Voice dock ${result.announcement}`);
    },
    [announce, commitPosition, dockRef, position]
  );

  const dockTo = useCallback(
    (preset: DockPreset) => {
      const vp = viewportSize();
      const size = measureDock(dockRef.current);
      commitPosition(presetDockPosition(preset, vp, size));
      announce(`Voice dock docked to ${preset}`);
    },
    [announce, commitPosition, dockRef]
  );

  const resetPosition = useCallback(() => {
    setPosition(null);
    setPopoverPosition('top');
    saveDockPosition(null);
    announce('Voice dock reset to bottom center');
  }, [announce]);

  return {
    position,
    dragging,
    announcement,
    popoverPosition,
    onPointerDown,
    onPointerMove,
    onLostPointerCapture: finishDrag,
    onHandleKeyDown,
    dockTo,
    resetPosition
  };
}
