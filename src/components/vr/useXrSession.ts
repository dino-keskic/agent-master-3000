/// <reference types="vite/client" />
/** Whether this browser can put the scene in a headset, and starting that. */
import { useEffect, useState } from 'react';

export type XrSupport = 'checking' | 'ready' | 'insecure' | 'none';

/** `?emulate-xr` on the dev server stands a Quest 3 in for the real one. Never in a build. */
async function emulateHeadset(): Promise<void> {
  if (!import.meta.env.DEV || !new URLSearchParams(window.location.search).has('emulate-xr')) return;
  const { XRDevice, metaQuest3 } = await import('iwer');
  const host = window as unknown as { xrDevice?: InstanceType<typeof XRDevice> };
  if (host.xrDevice) return;
  host.xrDevice = new XRDevice(metaQuest3);
  host.xrDevice.installRuntime({ forceInstall: true });
}

export function useXrSupport(): XrSupport {
  const [support, setSupport] = useState<XrSupport>('checking');
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let next: XrSupport = window.isSecureContext ? 'none' : 'insecure';
      try {
        await emulateHeadset();
        if (await navigator.xr?.isSessionSupported('immersive-vr')) next = 'ready';
      } catch {
        // Blocked or broken is the same to the user as absent.
      }
      if (!cancelled) setSupport(next);
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  return support;
}

export function requestVrSession(): Promise<XRSession> {
  return navigator.xr!.requestSession('immersive-vr', {
    requiredFeatures: ['local-floor'],
    optionalFeatures: ['hand-tracking']
  });
}
