import React, { useEffect, useRef, useState } from 'react';
import { reportError } from '../../app/notify';
import { VrCallOptions, useVrCall } from './useVrCall';
import { XrSupport, requestVrSession, useXrSupport } from './useXrSession';
import { VrScene } from './scene/VrScene';
import { SceneAction } from './scene/panel';
import { Daylight } from './scene/theme';

/**
 * The call, in VR: the scene full-window, and a bar to step into the headset
 * from. Without a headset the same scene works with the mouse.
 *
 * Loaded on demand (see App), because three.js weighs more than the board.
 */
interface VrViewProps extends VrCallOptions {
  onClose: () => void;
}

const SUPPORT_NOTE: Record<XrSupport, string> = {
  checking: 'Looking for a headset…',
  ready: 'Drag to look around, or step in with your headset.',
  insecure: 'A headset needs the board over HTTPS. Here you can use the mouse.',
  none: 'No headset in this browser. Open the board in your headset’s browser, or use the mouse here.'
};

export const VrView: React.FC<VrViewProps> = ({ onClose, ...options }) => {
  const { voice } = options;
  const { sheets, caption, mood, act } = useVrCall(options);
  const support = useXrSupport();
  const canvas = useRef<HTMLCanvasElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<VrScene>();
  const [failed, setFailed] = useState<string>();
  const [inHeadset, setInHeadset] = useState(false);
  const [daylight, setDaylight] = useState<Daylight>('night');

  const toggleMute = () => (voice.active ? voice.toggleMute() : voice.toggle());
  const onAction = (action: Exclude<SceneAction, { type: 'scroll' | 'recenter' }>) => {
    if (action.type === 'mute') toggleMute();
    else if (action.type === 'daylight') setDaylight((prev) => (prev === 'day' ? 'night' : 'day'));
    else if (action.type === 'end-call') onClose();
    else act(action);
  };
  // The scene lives outside React and calls whatever the last render meant.
  const latest = useRef({ onAction, onClose });
  useEffect(() => {
    latest.current = { onAction, onClose };
  });

  useEffect(() => {
    let made: VrScene | undefined;
    try {
      made = new VrScene(
        canvas.current!,
        { onAction: (action) => latest.current.onAction(action), onSessionEnd: () => setInHeadset(false) },
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      );
      setScene(made);
    } catch (e) {
      setFailed(e instanceof Error ? e.message : String(e));
    }
    root.current?.focus();
    return () => made?.dispose();
  }, []);

  useEffect(() => scene?.setDaylight(daylight), [scene, daylight]);
  useEffect(() => scene?.setSheets(sheets), [scene, sheets]);
  const { status, text, fromUser, bad } = caption;
  useEffect(
    () => scene?.setCall({ status, text, fromUser, bad }, mood, { voiceOn: voice.active, muted: voice.muted }),
    [scene, status, text, fromUser, bad, mood, voice.active, voice.muted]
  );
  const { subscribeLevel } = voice;
  useEffect(() => (scene ? subscribeLevel((level) => scene.setLevel(level)) : undefined), [scene, subscribeLevel]);

  const enter = async () => {
    if (!scene) return;
    try {
      await scene.enter(await requestVrSession());
      setInHeadset(true);
    } catch (e) {
      reportError('Could not start VR', e);
    }
  };

  return (
    <div
      ref={root}
      className="vr-view"
      role="dialog"
      aria-modal="true"
      aria-label="VR call"
      tabIndex={-1}
      onKeyDown={(event) => {
        // The board underneath has shortcuts of its own.
        event.stopPropagation();
        if (event.key === 'Escape') onClose();
      }}
    >
      <canvas ref={canvas} aria-hidden="true" />
      {failed && (
        <p className="vr-failed" role="alert">
          This browser could not draw the scene: {failed}
        </p>
      )}
      <p className="sr-only" aria-live="polite">
        {caption.status}. {caption.text}
      </p>
      <div className="vr-bar">
        <span className="vr-note">{inHeadset ? 'You are in the headset.' : SUPPORT_NOTE[support]}</span>
        {support === 'ready' && !inHeadset && (
          <button type="button" className="vr-enter" onClick={() => void enter()}>
            Enter VR
          </button>
        )}
        <button type="button" onClick={toggleMute}>
          {!voice.active ? 'Start voice' : voice.muted ? 'Unmute' : 'Mute'}
        </button>
        <button type="button" onClick={onClose}>
          End call
        </button>
      </div>
    </div>
  );
};

export default VrView;
