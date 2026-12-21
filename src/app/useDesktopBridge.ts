import { useCallback, useEffect, useState } from 'react';
import type { DesktopSettings, DesktopVoiceState } from '../../shared/desktop/background';
import type { DesktopBridge, DesktopStateSnapshot } from '../../shared/desktop/bridge';

/**
 * Connects the React UI to `window.agentMasterDesktop` when running inside the
 * Electron Mac app; returns `null` in a regular browser.
 */

declare global {
  interface Window {
    agentMasterDesktop?: DesktopBridge;
  }
}

export interface DesktopBridgeController {
  state: DesktopStateSnapshot;
  updateSettings: (patch: Partial<DesktopSettings>) => Promise<void>;
  reportVoiceState: (voice: DesktopVoiceState) => void;
  onToggleVoice: (cb: () => void) => () => void;
}

export function useDesktopBridge(): DesktopBridgeController | null {
  const bridge = typeof window !== 'undefined' ? window.agentMasterDesktop : undefined;
  const [state, setState] = useState<DesktopStateSnapshot | null>(null);

  useEffect(() => {
    if (!bridge) return;
    let cancelled = false;
    void bridge
      .getState()
      .then((initial) => {
        if (!cancelled) setState(initial);
      })
      .catch(() => undefined);
    const unsub = bridge.onStateChange((next) => {
      if (!cancelled) setState(next);
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [bridge]);

  const updateSettings = useCallback(
    async (patch: Partial<DesktopSettings>) => {
      if (!bridge) return;
      const next = await bridge.updateSettings(patch);
      setState(next);
    },
    [bridge]
  );

  const reportVoiceState = useCallback(
    (voice: DesktopVoiceState) => {
      bridge?.reportVoiceState(voice);
    },
    [bridge]
  );

  const onToggleVoice = useCallback(
    (cb: () => void) => (bridge ? bridge.onToggleVoice(cb) : () => undefined),
    [bridge]
  );

  if (!bridge || !state) return null;
  return { state, updateSettings, reportVoiceState, onToggleVoice };
}
