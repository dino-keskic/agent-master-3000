import { useCallback, useEffect, useRef, useState } from 'react';
import { voicePreviewText } from '../../shared/voice/tts';
import { api } from '../api';

/**
 * Auditions a voice preset with a short sample before the user selects it.
 *
 * Uses an unlocked `HTMLAudioElement` with an `AudioContext` fallback, cancels
 * any in-flight preview when switching voices or stopping, and leaves the
 * selected `voiceId` untouched so users can listen freely first.
 */

export interface UseVoicePreviewOptions {
  onPlayingChange?: (playing: boolean) => void;
  onPreviewText?: (text: string) => void;
  onEngine?: (engine: string) => void;
}

export interface VoicePreviewState {
  previewingVoiceId: string | null;
  loadingVoiceId: string | null;
  previewError: string | null;
  previewVoice: (voiceId: string, speed: number) => void;
  stopPreview: () => void;
}

export function useVoicePreview(opts: UseVoicePreviewOptions = {}): VoicePreviewState {
  const [previewingVoiceId, setPreviewingVoiceId] = useState<string | null>(null);
  const [loadingVoiceId, setLoadingVoiceId] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const callbacksRef = useRef(opts);
  useEffect(() => {
    callbacksRef.current = opts;
  });

  const generationRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<AudioBufferSourceNode | null>(null);
  const activeVoiceRef = useRef<string | null>(null);

  const revokeUrl = useCallback(() => {
    const url = objectUrlRef.current;
    objectUrlRef.current = null;
    if (url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(url);
    }
  }, []);

  const stopPlaybackNodes = useCallback(() => {
    const el = audioElRef.current;
    if (el) {
      el.onended = null;
      el.onerror = null;
      try {
        el.pause();
      } catch {
        // Ignore pause errors.
      }
      el.removeAttribute('src');
    }
    revokeUrl();

    const source = sourceRef.current;
    sourceRef.current = null;
    if (source) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // Ignore already-stopped nodes.
      }
      try {
        source.disconnect();
      } catch {
        // Ignore disconnect failures.
      }
    }
  }, [revokeUrl]);

  const stopPreview = useCallback(() => {
    generationRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    stopPlaybackNodes();
    const wasActive = activeVoiceRef.current !== null;
    activeVoiceRef.current = null;
    setLoadingVoiceId(null);
    setPreviewingVoiceId(null);
    setPreviewError(null);
    if (wasActive) {
      callbacksRef.current.onPlayingChange?.(false);
    }
  }, [stopPlaybackNodes]);

  useEffect(() => {
    return () => {
      generationRef.current += 1;
      abortRef.current?.abort();
      stopPlaybackNodes();
      const ctx = ctxRef.current;
      ctxRef.current = null;
      if (ctx && ctx.state !== 'closed') {
        void ctx.close().catch(() => undefined);
      }
    };
  }, [stopPlaybackNodes]);

  const previewVoice = useCallback(
    (voiceId: string, speed: number) => {
      // Clicking preview on the voice already playing or loading toggles it off.
      if (activeVoiceRef.current === voiceId) {
        stopPreview();
        return;
      }

      stopPreview();
      const generation = generationRef.current;
      const controller = new AbortController();
      abortRef.current = controller;
      activeVoiceRef.current = voiceId;
      setLoadingVoiceId(voiceId);
      setPreviewError(null);

      const text = voicePreviewText(voiceId);
      callbacksRef.current.onPreviewText?.(text);

      void (async () => {
        try {
          const res = await api.speak({ text, voice: voiceId, speed }, controller.signal);
          if (generation !== generationRef.current) return;

          callbacksRef.current.onEngine?.(res.engine);
          callbacksRef.current.onPreviewText?.(text);
          setLoadingVoiceId(null);
          setPreviewingVoiceId(voiceId);
          callbacksRef.current.onPlayingChange?.(true);

          const finish = () => {
            if (generation !== generationRef.current) return;
            stopPlaybackNodes();
            activeVoiceRef.current = null;
            setPreviewingVoiceId(null);
            callbacksRef.current.onPlayingChange?.(false);
          };

          const playedViaElement = await new Promise<boolean>((resolve) => {
            if (
              typeof Audio === 'undefined' ||
              typeof URL === 'undefined' ||
              typeof URL.createObjectURL !== 'function'
            ) {
              resolve(false);
              return;
            }
            const el = audioElRef.current ?? new Audio();
            el.preload = 'auto';
            (el as HTMLAudioElement & { playsInline?: boolean }).playsInline = true;
            audioElRef.current = el;

            const url = URL.createObjectURL(new Blob([res.audio], { type: 'audio/wav' }));
            revokeUrl();
            objectUrlRef.current = url;

            let settled = false;
            const settle = (ok: boolean) => {
              if (settled) return;
              settled = true;
              el.onended = null;
              el.onerror = null;
              if (ok) finish();
              resolve(ok);
            };
            el.onended = () => settle(true);
            el.onerror = () => settle(false);
            el.src = url;
            void el.play().catch(() => settle(generation !== generationRef.current));
          });

          if (generation !== generationRef.current || playedViaElement) return;

          const ctx =
            ctxRef.current && ctxRef.current.state !== 'closed'
              ? ctxRef.current
              : (ctxRef.current = new AudioContext());
          if (ctx.state === 'suspended') {
            await ctx.resume().catch(() => undefined);
          }
          const decoded = await ctx.decodeAudioData(res.audio.slice(0));
          if (generation !== generationRef.current) return;

          const source = ctx.createBufferSource();
          source.buffer = decoded;
          source.connect(ctx.destination);
          sourceRef.current = source;
          source.onended = finish;
          source.start(0);
        } catch (err) {
          if (controller.signal.aborted || generation !== generationRef.current) return;
          const wasPlaying = activeVoiceRef.current !== null;
          activeVoiceRef.current = null;
          setLoadingVoiceId(null);
          setPreviewingVoiceId(null);
          setPreviewError(err instanceof Error ? err.message : 'Voice preview failed');
          if (wasPlaying) {
            callbacksRef.current.onPlayingChange?.(false);
          }
        }
      })();
    },
    [revokeUrl, stopPlaybackNodes, stopPreview]
  );

  return {
    previewingVoiceId,
    loadingVoiceId,
    previewError,
    previewVoice,
    stopPreview
  };
}
