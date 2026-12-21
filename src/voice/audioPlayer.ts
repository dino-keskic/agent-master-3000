import { api } from '../api';

/**
 * Prefetched WAV playback queue with sub-10 ms barge-in interruption.
 *
 * Sentences are synthesized in parallel as they arrive from the agent stream
 * and played strictly in order via an unlocked `HTMLAudioElement` (so browser /
 * Electron WebRTC echo cancellation sees TTS output as reference audio) with
 * `AudioContext` fallback, both unlocked on the user's Voice Mode tap.
 */

const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

interface QueuedSpeech {
  text: string;
  generation: number;
  abort: AbortController;
  promise: Promise<{ audio: ArrayBuffer; engine: string }>;
}

interface SpeechPlayerCallbacks {
  onPlayingChange: (playing: boolean) => void;
  onSpeakStart?: (text: string) => void;
  onEngine: (engine: string) => void;
  onError: (message: string) => void;
}

export class StreamingSpeechPlayer {
  private context: AudioContext | null = null;
  private audioEl: HTMLAudioElement | null = null;
  private audioUnlocked = false;
  private activeObjectUrl: string | null = null;
  private generation = 0;
  private queue: QueuedSpeech[] = [];
  private pumping = false;
  private playing = false;
  private activeSource: AudioBufferSourceNode | null = null;
  private activeDone: (() => void) | null = null;

  constructor(private readonly callbacks: SpeechPlayerCallbacks) {}

  private ensureContext(): AudioContext {
    if (!this.context || this.context.state === 'closed') {
      const ctx = new AudioContext();
      this.context = ctx;
      return ctx;
    }
    return this.context;
  }

  private ensureAudioElement(): HTMLAudioElement | null {
    if (typeof Audio === 'undefined') return null;
    if (!this.audioEl) {
      const el = new Audio();
      el.preload = 'auto';
      (el as HTMLAudioElement & { playsInline?: boolean }).playsInline = true;
      this.audioEl = el;
    }
    return this.audioEl;
  }

  /** Call synchronously inside a click handler so iOS Safari unlocks playback. */
  unlock(): void {
    try {
      const ctx = this.ensureContext();
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => undefined);
      }
    } catch {
      // Ignore if AudioContext cannot open yet.
    }

    if (!this.audioUnlocked && !this.playing) {
      try {
        const el = this.ensureAudioElement();
        if (el) {
          el.src = SILENT_WAV_DATA_URI;
          void el
            .play()
            .then(() => {
              this.audioUnlocked = true;
              if (el.src === SILENT_WAV_DATA_URI) {
                el.pause();
                el.currentTime = 0;
              }
            })
            .catch(() => undefined);
        }
      } catch {
        // Ignore if HTMLAudioElement cannot unlock yet.
      }
    }
  }

  private setPlaying(next: boolean): void {
    if (this.playing === next) return;
    this.playing = next;
    this.callbacks.onPlayingChange(next);
  }

  enqueue(text: string, opts: { voice: string; speed: number }): void {
    const cleaned = text.trim();
    if (!cleaned) return;
    const abort = new AbortController();
    const generation = this.generation;
    const promise = api.speak({ text: cleaned, voice: opts.voice, speed: opts.speed }, abort.signal);
    this.queue.push({ text: cleaned, generation, abort, promise });
    if (!this.pumping) {
      void this.pump();
    }
  }

  private async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.queue.length > 0) {
        const item = this.queue.shift()!;
        if (item.generation !== this.generation) continue;

        let res: { audio: ArrayBuffer; engine: string };
        try {
          res = await item.promise;
        } catch (err) {
          if (!item.abort.signal.aborted && item.generation === this.generation) {
            this.callbacks.onError(err instanceof Error ? err.message : 'Speech synthesis failed');
          }
          continue;
        }

        if (item.generation !== this.generation) continue;
        this.callbacks.onEngine(res.engine);

        try {
          this.setPlaying(true);
          this.callbacks.onSpeakStart?.(item.text);

          const playedViaElement = await this.playHtmlAudio(res.audio, item.generation);
          if (item.generation !== this.generation) continue;

          if (!playedViaElement) {
            const ctx = this.ensureContext();
            if (ctx.state === 'suspended') {
              await ctx.resume().catch(() => undefined);
            }
            const decoded = await ctx.decodeAudioData(res.audio.slice(0));
            if (item.generation !== this.generation) continue;
            this.setPlaying(true);
            await this.playBuffer(ctx, decoded, item.generation);
          }
        } catch (err) {
          if (item.generation === this.generation) {
            this.callbacks.onError(err instanceof Error ? err.message : 'Audio playback error');
          }
        }
      }
    } finally {
      this.pumping = false;
      if (this.queue.length > 0) {
        void this.pump();
      } else {
        this.setPlaying(false);
      }
    }
  }

  private revokeObjectUrl(url?: string): void {
    const target = url ?? this.activeObjectUrl;
    if (!target) return;
    if (this.activeObjectUrl === target) this.activeObjectUrl = null;
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(target);
    }
  }

  private playHtmlAudio(wav: ArrayBuffer, generation: number): Promise<boolean> {
    if (generation !== this.generation) return Promise.resolve(true);
    const el = this.ensureAudioElement();
    if (!el || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return Promise.resolve(false);
    }

    const url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
    this.revokeObjectUrl();
    this.activeObjectUrl = url;

    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        if (this.activeDone === onInterrupt) this.activeDone = null;
        el.onended = null;
        el.onerror = null;
        this.revokeObjectUrl(url);
        resolve(ok);
      };
      const onInterrupt = () => finish(true);

      this.activeDone = onInterrupt;
      el.onended = () => finish(true);
      el.onerror = () => finish(false);
      el.src = url;

      void el.play().then(
        () => {
          this.audioUnlocked = true;
        },
        () => {
          finish(generation !== this.generation);
        }
      );
    });
  }

  private playBuffer(ctx: AudioContext, buffer: AudioBuffer, generation: number): Promise<void> {
    if (generation !== this.generation) return Promise.resolve();
    return new Promise((resolve) => {
      const finish = () => {
        if (this.activeDone === finish) this.activeDone = null;
        if (this.activeSource === source) this.activeSource = null;
        source.onended = null;
        resolve();
      };

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      this.activeSource = source;
      this.activeDone = finish;
      source.onended = finish;

      try {
        source.start(0);
      } catch {
        finish();
      }
    });
  }

  /** Immediately stop current audio and abort all queued sentences (barge-in). */
  interrupt(): void {
    this.generation += 1;
    for (const item of this.queue) {
      item.abort.abort();
    }
    this.queue = [];

    const el = this.audioEl;
    if (el) {
      el.onended = null;
      el.onerror = null;
      try {
        el.pause();
      } catch {
        // Ignore pause errors.
      }
      el.removeAttribute('src');
      try {
        el.load();
      } catch {
        // Ignore load reset errors.
      }
    }
    this.revokeObjectUrl();

    const source = this.activeSource;
    const done = this.activeDone;
    this.activeSource = null;
    this.activeDone = null;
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
    done?.();
    this.setPlaying(false);
  }

  dispose(): void {
    this.interrupt();
    this.audioEl = null;
    const ctx = this.context;
    this.context = null;
    if (ctx && ctx.state !== 'closed') {
      void ctx.close().catch(() => undefined);
    }
  }
}
