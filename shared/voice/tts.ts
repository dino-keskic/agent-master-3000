/**
 * Pure Text-to-Speech (TTS) engine selection, voice presets, and parameter
 * normalization shared between the server TTS coordinator and the Voice Dock.
 */

export type TtsEngineKind = 'kokoro' | 'say' | 'unavailable';

export type TtsState = 'unavailable' | 'idle' | 'downloading' | 'starting' | 'ready' | 'error';

export interface VoicePreset {
  id: string;
  label: string;
  accent: string;
  /** Primary macOS `say` voice used as fallback while Kokoro downloads or on non-MLX hosts. */
  sayVoice: string;
  /** Ordered candidate macOS `say` voices so every preset maps to a distinct installed voice. */
  sayVoices: readonly string[];
}

export const KOKORO_VOICES: readonly VoicePreset[] = [
  {
    id: 'af_heart',
    label: 'Heart',
    accent: 'US',
    sayVoice: 'Samantha',
    sayVoices: ['Samantha (English (US))', 'Samantha', 'Sandy (English (US))']
  },
  {
    id: 'af_bella',
    label: 'Bella',
    accent: 'US',
    sayVoice: 'Shelley (English (US))',
    sayVoices: ['Shelley (English (US))', 'Flo (English (US))', 'Kathy', 'Samantha']
  },
  {
    id: 'am_michael',
    label: 'Michael',
    accent: 'US',
    sayVoice: 'Reed (English (US))',
    sayVoices: ['Reed (English (US))', 'Alex', 'Eddy (English (US))', 'Fred']
  },
  {
    id: 'am_fenrir',
    label: 'Fenrir',
    accent: 'US',
    sayVoice: 'Eddy (English (US))',
    sayVoices: ['Eddy (English (US))', 'Ralph', 'Albert', 'Fred']
  },
  {
    id: 'bf_emma',
    label: 'Emma',
    accent: 'UK',
    sayVoice: 'Shelley (English (UK))',
    sayVoices: ['Shelley (English (UK))', 'Flo (English (UK))', 'Moira', 'Daniel']
  },
  {
    id: 'bm_george',
    label: 'George',
    accent: 'UK',
    sayVoice: 'Daniel',
    sayVoices: ['Daniel', 'Reed (English (UK))', 'Eddy (English (UK))']
  }
] as const;

export const DEFAULT_VOICE_ID = 'af_heart';

export const DEFAULT_SPEECH_SPEED = 1;

export const SPEECH_SPEED_OPTIONS = [0.85, 1, 1.15, 1.3] as const;

export const VOICE_PREFS_VERSION = 2;

export const MAX_TTS_CHARS = 2000;

export interface TtsStatus {
  engine: TtsEngineKind;
  state: TtsState;
  model?: string;
  detail?: string;
  /** 0..1 while downloading weights. */
  progress?: number;
  fallbackAvailable: boolean;
  voices: readonly VoicePreset[];
}

/** Validates a preset id or returns `DEFAULT_VOICE_ID`. */
export function normalizeVoiceId(raw: string | undefined): string {
  const trimmed = raw?.trim();
  if (!trimmed) return DEFAULT_VOICE_ID;
  return KOKORO_VOICES.some((voice) => voice.id === trimmed) ? trimmed : DEFAULT_VOICE_ID;
}

/** Clamps playback speed into the safe natural multiplier range `[0.75, 1.5]`. */
export function clampSpeechSpeed(raw: number | undefined): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_SPEECH_SPEED;
  return Math.max(0.75, Math.min(1.5, Math.round(raw * 100) / 100));
}

/** Formats a speech speed multiplier compactly (e.g. `1` -> `'1x'`, `1.15` -> `'1.15x'`). */
export function formatSpeechSpeed(speed: number): string {
  const clean = clampSpeechSpeed(speed).toFixed(2).replace(/\.?0+$/, '');
  return `${clean}x`;
}

/**
 * Migrates older persisted voice prefs where `1.05` was the implicit default
 * so existing browsers reset cleanly back to `1x`.
 */
export function migrateStoredSpeechSpeed(raw: number | undefined, version?: number): number {
  if ((version ?? 1) < VOICE_PREFS_VERSION && raw !== undefined && Math.abs(raw - 1.05) < 0.001) {
    return DEFAULT_SPEECH_SPEED;
  }
  return clampSpeechSpeed(raw);
}

/** Maps a Kokoro preset id to its G2P language code (`'a'` = US English, `'b'` = UK English). */
export function kokoroLangCode(voiceId: string): 'a' | 'b' {
  return normalizeVoiceId(voiceId).startsWith('b') ? 'b' : 'a';
}

/** Short spoken sample played when previewing a voice before selecting it. */
export function voicePreviewText(voiceId: string): string {
  const normalized = normalizeVoiceId(voiceId);
  const preset = KOKORO_VOICES.find((voice) => voice.id === normalized) ?? KOKORO_VOICES[0]!;
  return `Hi, I'm ${preset.label}. Here is how I sound on your board.`;
}

/**
 * Parses `/usr/bin/say -v '?'` output into a set of installed voice names.
 * Records both full locale-qualified labels (e.g. `Samantha (English (US))`)
 * and the base name before the locale suffix (`Samantha`).
 */
export function parseSayVoicesList(stdout: string): Set<string> {
  const names = new Set<string>();
  for (const line of stdout.split(/\r?\n/)) {
    const match = line.match(/^(.*?)\s+[a-z]{2,3}_[A-Z]{2}\s+#/);
    const name = match?.[1]?.trim();
    if (!name) continue;
    names.add(name);
    const base = name.replace(/\s+\([^)]+\s*\([^)]+\)\)$/, '').trim();
    if (base) names.add(base);
  }
  return names;
}

/** Picks the first installed macOS `say` candidate for a preset, or its primary fallback. */
export function pickSayVoice(voiceId: string, installed?: ReadonlySet<string>): string {
  const preset = KOKORO_VOICES.find((voice) => voice.id === normalizeVoiceId(voiceId));
  if (!preset) return 'Samantha';
  if (installed && installed.size > 0) {
    for (const candidate of preset.sayVoices) {
      if (installed.has(candidate)) return candidate;
    }
  }
  return preset.sayVoice;
}

/** Maps a Kokoro preset id to an appropriate local macOS `say` fallback voice. */
export function sayVoiceForPreset(voiceId: string): string {
  return pickSayVoice(voiceId);
}

/** Converts a speed multiplier into a macOS `say -r <wpm>` rate within `130..290`. */
export function sayRateWpm(speed: number): number {
  const wpm = Math.round(185 * clampSpeechSpeed(speed));
  return Math.max(130, Math.min(290, wpm));
}

/**
 * Picks the local TTS backend from `TTS_ENGINE` (or hardware capabilities).
 * Defaults to Kokoro on Apple Silicon when `uv` is installed, else macOS `say`.
 */
export function chooseTtsEngine(
  envOverride: string | undefined,
  caps: { appleSilicon: boolean; uv: boolean; say: boolean }
): TtsEngineKind {
  const forced = envOverride?.trim().toLowerCase();
  if (forced === 'kokoro') return caps.appleSilicon && caps.uv ? 'kokoro' : caps.say ? 'say' : 'unavailable';
  if (forced === 'say') return caps.say ? 'say' : 'unavailable';
  if (caps.appleSilicon && caps.uv) return 'kokoro';
  if (caps.say) return 'say';
  return 'unavailable';
}
