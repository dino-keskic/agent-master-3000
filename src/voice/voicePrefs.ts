import { VoiceScope } from '../../shared/voice/voiceIntents';
import { DockPoint, parseDockPosition } from '../../shared/voice/dockPosition';
import {
  DEFAULT_SPEECH_SPEED,
  DEFAULT_VOICE_ID,
  VOICE_PREFS_VERSION,
  migrateStoredSpeechSpeed,
  normalizeVoiceId
} from '../../shared/voice/tts';

/** Local browser preferences and error copy for hands-free Voice Mode. */

const PREFS_KEY = 'am3000.voice.prefs';
const DOCK_POS_KEY = 'am3000.voice.dockPos';

export interface StoredVoicePrefs {
  version?: number;
  voiceId: string;
  speed: number;
  autoAnnounce: boolean;
  scope: VoiceScope;
}

export function loadVoicePrefs(): StoredVoicePrefs {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) throw new Error('empty');
    const parsed = JSON.parse(raw) as Partial<StoredVoicePrefs>;
    return {
      version: VOICE_PREFS_VERSION,
      voiceId: normalizeVoiceId(parsed.voiceId),
      speed: migrateStoredSpeechSpeed(parsed.speed, parsed.version),
      autoAnnounce: parsed.autoAnnounce !== false,
      scope: parsed.scope === 'manager' ? 'manager' : 'task'
    };
  } catch {
    return {
      version: VOICE_PREFS_VERSION,
      voiceId: DEFAULT_VOICE_ID,
      speed: DEFAULT_SPEECH_SPEED,
      autoAnnounce: true,
      scope: 'task'
    };
  }
}

export function saveVoicePrefs(prefs: StoredVoicePrefs): void {
  try {
    window.localStorage.setItem(
      PREFS_KEY,
      JSON.stringify({ ...prefs, version: VOICE_PREFS_VERSION })
    );
  } catch {
    // Ignore private mode / quota failures.
  }
}

export function loadDockPosition(): DockPoint | null {
  try {
    const raw = window.localStorage.getItem(DOCK_POS_KEY);
    if (!raw) return null;
    return parseDockPosition(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveDockPosition(pos: DockPoint | null): void {
  try {
    if (pos === null) {
      window.localStorage.removeItem(DOCK_POS_KEY);
    } else {
      window.localStorage.setItem(DOCK_POS_KEY, JSON.stringify(pos));
    }
  } catch {
    // Ignore private mode / quota failures.
  }
}

export function micFailureMessage(err: unknown): string {
  const name = err instanceof DOMException ? err.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Microphone blocked. Allow mic access in browser settings (HTTPS / localhost required).';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No microphone found.';
  if (name === 'NotReadableError') return 'Microphone is in use by another app.';
  return err instanceof Error ? err.message : 'Could not open microphone.';
}
