import { SpeechStatus, resolveSpeechStatus, shouldFallbackSpeech } from '../../shared/composer/dictation.js';

/**
 * Speech-to-text backend wrapper that starts with the preferred engine
 * (e.g. Parakeet MLX) and permanently fails over to a secondary engine
 * (e.g. whisper.cpp) if the primary crashes or becomes unavailable.
 */

export interface SpeechBackend {
  getStatus(): SpeechStatus;
  warm(): SpeechStatus;
  transcribe(wav: Buffer): Promise<string>;
  stop(): void;
}

export class FallbackSpeechServer implements SpeechBackend {
  private usingFallback = false;

  constructor(
    private readonly primary: SpeechBackend,
    private readonly fallback: SpeechBackend
  ) {}

  getStatus(): SpeechStatus {
    if (this.usingFallback) return this.fallback.getStatus();
    const primaryStatus = this.primary.getStatus();
    const fallbackStatus = this.fallback.getStatus();
    if (shouldFallbackSpeech(primaryStatus, fallbackStatus)) {
      this.usingFallback = true;
      this.primary.stop();
    }
    return resolveSpeechStatus(primaryStatus, fallbackStatus, this.usingFallback);
  }

  warm(): SpeechStatus {
    if (this.usingFallback) return this.fallback.warm();
    const primaryStatus = this.primary.getStatus();
    const fallbackStatus = this.fallback.getStatus();
    if (shouldFallbackSpeech(primaryStatus, fallbackStatus)) {
      this.usingFallback = true;
      this.primary.stop();
      return this.fallback.warm();
    }
    return this.primary.warm();
  }

  async transcribe(wav: Buffer): Promise<string> {
    if (this.usingFallback) return this.fallback.transcribe(wav);
    try {
      return await this.primary.transcribe(wav);
    } catch (err) {
      const fallbackStatus = this.fallback.getStatus();
      if (fallbackStatus.state === 'unavailable' || fallbackStatus.state === 'error') {
        throw err;
      }
      console.warn(
        '[Speech] Primary STT failed, switching to fallback engine:',
        err instanceof Error ? err.message : err
      );
      this.usingFallback = true;
      this.primary.stop();
      return await this.fallback.transcribe(wav);
    }
  }

  stop(): void {
    this.primary.stop();
    this.fallback.stop();
  }
}
