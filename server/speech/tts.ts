/**
 * Coordinates local Text-to-Speech synthesis between Apple Silicon neural
 * Kokoro-82M (`uv` + MLX) and immediate macOS `say` WAV fallback so voice
 * mode responds in milliseconds even during first-time model warm-up.
 */

import {
  chooseTtsEngine,
  clampSpeechSpeed,
  KOKORO_VOICES,
  MAX_TTS_CHARS,
  normalizeVoiceId,
  TtsEngineKind,
  TtsStatus
} from '../../shared/voice/tts.js';
import { KokoroTtsServer, TtsBackend } from './kokoro.js';
import { findExecutable } from './modelServer.js';
import { createSayEngine, SayEngine } from './say.js';

export interface TtsServiceOptions {
  engine?: TtsEngineKind;
  kokoro?: TtsBackend;
  say?: SayEngine;
}

export class TtsService {
  private readonly engine: TtsEngineKind;
  private readonly kokoro: TtsBackend;
  private readonly say: SayEngine;

  constructor(opts: TtsServiceOptions = {}) {
    this.say = opts.say ?? createSayEngine();
    this.kokoro = opts.kokoro ?? new KokoroTtsServer();
    this.engine =
      opts.engine ??
      chooseTtsEngine(process.env.TTS_ENGINE, {
        appleSilicon: process.platform === 'darwin' && process.arch === 'arm64',
        uv: Boolean(findExecutable('uv', process.env.UV_BIN)),
        say: this.say.available
      });
  }

  getStatus(): TtsStatus {
    if (this.engine === 'kokoro') {
      const k = this.kokoro.getStatus();
      return {
        engine: 'kokoro',
        state: k.state,
        model: k.model,
        detail: k.detail,
        progress: k.progress,
        fallbackAvailable: this.say.available,
        voices: KOKORO_VOICES
      };
    }

    if (this.engine === 'say' && this.say.available) {
      return {
        engine: 'say',
        state: 'ready',
        model: 'macOS say',
        fallbackAvailable: true,
        voices: KOKORO_VOICES
      };
    }

    return {
      engine: 'unavailable',
      state: 'unavailable',
      detail: 'No local TTS engine is available on this host',
      fallbackAvailable: false,
      voices: KOKORO_VOICES
    };
  }

  warm(): TtsStatus {
    if (this.engine === 'kokoro') {
      this.kokoro.warm();
    }
    return this.getStatus();
  }

  async synthesize(input: {
    text: string;
    voice?: string;
    speed?: number;
  }): Promise<{ wav: Buffer; engine: 'kokoro' | 'say' }> {
    const trimmed = input.text.trim();
    if (!trimmed) throw new Error('Text is required');
    const text = trimmed.length > MAX_TTS_CHARS ? trimmed.slice(0, MAX_TTS_CHARS) : trimmed;
    const voice = normalizeVoiceId(input.voice);
    const speed = clampSpeechSpeed(input.speed);

    if (this.engine === 'kokoro') {
      const current = this.kokoro.getStatus();
      if (current.state === 'ready') {
        try {
          return { wav: await this.kokoro.synthesize(text, { voice, speed }), engine: 'kokoro' };
        } catch (err) {
          console.warn(
            '[Speech] Kokoro synthesis failed, falling back to macOS say:',
            err instanceof Error ? err.message : String(err)
          );
          if (!this.say.available) throw err;
          return { wav: await this.say.synthesize(text, { voice, speed }), engine: 'say' };
        }
      }

      // Warm Kokoro in the background and answer immediately via macOS `say` so
      // conversational voice never stalls waiting for weights or Python JIT.
      this.kokoro.warm();
      if (this.say.available) {
        return { wav: await this.say.synthesize(text, { voice, speed }), engine: 'say' };
      }
      return { wav: await this.kokoro.synthesize(text, { voice, speed }), engine: 'kokoro' };
    }

    if (this.engine === 'say' && this.say.available) {
      return { wav: await this.say.synthesize(text, { voice, speed }), engine: 'say' };
    }

    throw new Error('No local TTS engine is available');
  }
}

export const tts = new TtsService();
