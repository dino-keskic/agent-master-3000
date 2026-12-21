/**
 * Adaptive Voice Activity Detection (VAD) and barge-in state machine for the
 * full-duplex conversational voice loop.
 *
 * Uses a leaky onset accumulator (so brief unvoiced consonants do not reset
 * speech detection), freezes ambient floor updates during speech or TTS echo
 * tails, trims trailing dead silence before STT, and exposes manual flush.
 */

import { mergeChunks } from '../composer/dictation.js';

export interface VadConfig {
  minSpeechRms: number;
  noiseMultiplier: number;
  bargeInMultiplier: number;
  minBargeInRms: number;
  startHoldMs: number;
  bargeInHoldMs: number;
  endSilenceMs: number;
  tailPadMs: number;
  minUtteranceMs: number;
  minVoicedMs: number;
  maxUtteranceMs: number;
  preRollMs: number;
  postTtsCooldownMs: number;
}

export const DEFAULT_VAD_CONFIG: VadConfig = {
  minSpeechRms: 0.0085,
  noiseMultiplier: 2.1,
  bargeInMultiplier: 4.5,
  minBargeInRms: 0.065,
  startHoldMs: 100,
  bargeInHoldMs: 300,
  endSilenceMs: 1000,
  tailPadMs: 120,
  minUtteranceMs: 200,
  minVoicedMs: 200,
  maxUtteranceMs: 30_000,
  preRollMs: 260,
  postTtsCooldownMs: 450
};

export interface VadState {
  speaking: boolean;
  noiseFloor: number;
  speechRunMs: number;
  silenceRunMs: number;
  utteranceMs: number;
  voicedMs: number;
  preRoll: Float32Array[];
  preRollSamples: number;
  chunks: Float32Array[];
  /** Number of chunks through the latest active-voice frame, used to trim dead tail silence. */
  voicedChunksCount: number;
  sampleRate: number;
  bargeInSent: boolean;
  wasTtsPlaying: boolean;
  ttsCooldownMs: number;
}

export type VadAction =
  | { type: 'none' }
  | { type: 'speech_start' }
  | { type: 'barge_in' }
  | { type: 'utterance'; samples: Float32Array }
  | { type: 'discard' };

/** Root-mean-square amplitude of one PCM frame (`0..1`). */
export function chunkRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]!;
    sum += s * s;
  }
  return Math.sqrt(sum / samples.length);
}

/** Creates an initial silent VAD state with a conservative ambient floor. */
export function createVadState(noiseFloor = 0.005): VadState {
  return {
    speaking: false,
    noiseFloor,
    speechRunMs: 0,
    silenceRunMs: 0,
    utteranceMs: 0,
    voicedMs: 0,
    preRoll: [],
    preRollSamples: 0,
    chunks: [],
    voicedChunksCount: 0,
    sampleRate: 16_000,
    bargeInSent: false,
    wasTtsPlaying: false,
    ttsCooldownMs: 0
  };
}

function appendPreRoll(
  preRoll: Float32Array[],
  preRollSamples: number,
  chunk: Float32Array,
  maxSamples: number
): { preRoll: Float32Array[]; preRollSamples: number } {
  const next = [...preRoll, chunk];
  let total = preRollSamples + chunk.length;
  while (next.length > 1 && total - next[0]!.length >= maxSamples) {
    total -= next[0]!.length;
    next.shift();
  }
  return { preRoll: next, preRollSamples: total };
}

function trimTrailingSilence(
  chunks: Float32Array[],
  voicedChunksCount: number,
  sampleRate: number,
  tailPadMs: number
): Float32Array[] {
  const startTail = Math.max(0, Math.min(voicedChunksCount, chunks.length));
  if (startTail === 0 || startTail >= chunks.length) return chunks;
  const maxTailSamples = Math.round((tailPadMs / 1000) * Math.max(1, sampleRate));
  let tailSamples = 0;
  let end = startTail;
  while (end < chunks.length && tailSamples < maxTailSamples) {
    tailSamples += chunks[end]!.length;
    end += 1;
  }
  return chunks.slice(0, end);
}

/**
 * Manually commits an in-progress spoken turn immediately without waiting for
 * `endSilenceMs` (used by the Voice Dock "Send" button).
 */
export function flushVadUtterance(
  state: VadState,
  tailPadMs = DEFAULT_VAD_CONFIG.tailPadMs
): { state: VadState; samples?: Float32Array } {
  if (!state.speaking || state.chunks.length === 0) {
    return { state };
  }
  const trimmed = trimTrailingSilence(state.chunks, state.voicedChunksCount, state.sampleRate, tailPadMs);
  return {
    state: createVadState(state.noiseFloor),
    samples: mergeChunks(trimmed)
  };
}

/**
 * Advances the VAD state machine by one audio chunk (`samples` at `sampleRate`),
 * emitting speech onset, barge-in interrupts, or trimmed utterance buffers.
 */
export function stepVad(
  state: VadState,
  samples: Float32Array,
  sampleRate: number,
  opts: { ttsPlaying: boolean; config?: Partial<VadConfig> }
): { state: VadState; actions: VadAction[]; rms: number } {
  const cfg: VadConfig = { ...DEFAULT_VAD_CONFIG, ...opts.config };
  const safeRate = Math.max(1, sampleRate);
  const chunkMs = (samples.length / safeRate) * 1000;
  const rms = chunkRms(samples);
  const actions: VadAction[] = [];

  if (samples.length === 0) {
    return { state, actions: [{ type: 'none' }], rms };
  }

  const activeCooldown = opts.ttsPlaying
    ? cfg.postTtsCooldownMs
    : state.wasTtsPlaying
      ? Math.max(0, cfg.postTtsCooldownMs - chunkMs)
      : Math.max(0, state.ttsCooldownMs - chunkMs);
  const inEchoGuard = opts.ttsPlaying || state.wasTtsPlaying || state.ttsCooldownMs > 0;

  // Adapt ambient noise floor only during genuine quiet room intervals so
  // soft speech onsets and speaker echo never skew the detection threshold.
  let noiseFloor = state.noiseFloor;
  if (!state.speaking && !inEchoGuard && state.speechRunMs === 0 && rms <= noiseFloor * 1.8) {
    const updated = noiseFloor * 0.96 + rms * 0.04;
    noiseFloor = Math.max(0.0015, Math.min(0.0085, updated));
  }

  if (!state.speaking) {
    const threshold = inEchoGuard
      ? Math.max(cfg.minBargeInRms, noiseFloor * cfg.bargeInMultiplier)
      : Math.max(cfg.minSpeechRms, noiseFloor * cfg.noiseMultiplier);
    const holdMs = inEchoGuard ? cfg.bargeInHoldMs : cfg.startHoldMs;
    const active = rms >= threshold;
    // Leaky accumulator keeps short unvoiced consonants from resetting onset progress.
    const speechRunMs = active
      ? state.speechRunMs + chunkMs
      : Math.max(0, state.speechRunMs - chunkMs * 0.65);

    const maxPreRollSamples = Math.round((cfg.preRollMs / 1000) * safeRate);
    const rolled = appendPreRoll(state.preRoll, state.preRollSamples, samples, maxPreRollSamples);

    if (speechRunMs >= holdMs) {
      if (opts.ttsPlaying) actions.push({ type: 'barge_in' });
      actions.push({ type: 'speech_start' });
      const utteranceMs = (rolled.preRollSamples / safeRate) * 1000;
      return {
        state: {
          speaking: true,
          noiseFloor,
          speechRunMs,
          silenceRunMs: 0,
          utteranceMs,
          voicedMs: speechRunMs,
          preRoll: [],
          preRollSamples: 0,
          chunks: rolled.preRoll,
          voicedChunksCount: rolled.preRoll.length,
          sampleRate: safeRate,
          bargeInSent: opts.ttsPlaying,
          wasTtsPlaying: opts.ttsPlaying,
          ttsCooldownMs: activeCooldown
        },
        actions,
        rms
      };
    }

    return {
      state: {
        ...state,
        noiseFloor,
        speechRunMs,
        preRoll: rolled.preRoll,
        preRollSamples: rolled.preRollSamples,
        sampleRate: safeRate,
        wasTtsPlaying: opts.ttsPlaying,
        ttsCooldownMs: activeCooldown
      },
      actions: actions.length > 0 ? actions : [{ type: 'none' }],
      rms
    };
  }

  // Inside an active user utterance.
  const chunks = [...state.chunks, samples];
  const utteranceMs = state.utteranceMs + chunkMs;
  const continueThreshold = Math.max(cfg.minSpeechRms * 0.85, noiseFloor * cfg.noiseMultiplier);
  const voicePresent = rms >= continueThreshold;
  const voicedChunksCount = voicePresent ? chunks.length : state.voicedChunksCount;
  const voicedMs = voicePresent ? state.voicedMs + chunkMs : state.voicedMs;
  const silenceRunMs = voicePresent ? 0 : state.silenceRunMs + chunkMs;

  if (silenceRunMs >= cfg.endSilenceMs || utteranceMs >= cfg.maxUtteranceMs) {
    if (utteranceMs >= cfg.minUtteranceMs && voicedMs >= cfg.minVoicedMs) {
      const trimmed = trimTrailingSilence(chunks, voicedChunksCount, safeRate, cfg.tailPadMs);
      actions.push({ type: 'utterance', samples: mergeChunks(trimmed) });
    } else {
      actions.push({ type: 'discard' });
    }
    return {
      state: {
        ...createVadState(noiseFloor),
        wasTtsPlaying: opts.ttsPlaying,
        ttsCooldownMs: activeCooldown
      },
      actions,
      rms
    };
  }

  return {
    state: {
      ...state,
      noiseFloor,
      silenceRunMs,
      utteranceMs,
      voicedMs,
      chunks,
      voicedChunksCount,
      sampleRate: safeRate,
      wasTtsPlaying: opts.ttsPlaying,
      ttsCooldownMs: activeCooldown
    },
    actions: [{ type: 'none' }],
    rms
  };
}
