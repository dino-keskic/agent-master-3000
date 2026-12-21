/** Text-to-speech synthesis and status endpoints for local Voice Mode. */

import { TtsStatus } from '../../shared/voice/tts';
import { ApiError, post, request } from './http';

export const voiceApi = {
  /** Whether Kokoro MLX or macOS `say` is ready, and available voice presets. */
  ttsStatus: () => request<TtsStatus>('/api/speech/tts'),

  /** Start loading/downloading Kokoro MLX weights in the background. */
  warmTts: () => post<TtsStatus>('/api/speech/tts/warm'),

  /** Synthesize a clean sentence to WAV bytes (`X-TTS-Engine` names which backend answered). */
  speak: async (
    input: { text: string; voice?: string; speed?: number },
    signal?: AbortSignal
  ): Promise<{ audio: ArrayBuffer; engine: string }> => {
    const res = await fetch('/api/speech/speak', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
      signal
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new ApiError(body.error || `Speech synthesis failed (${res.status})`, res.status);
    }
    return {
      audio: await res.arrayBuffer(),
      engine: res.headers.get('X-TTS-Engine') || 'say'
    };
  }
};
