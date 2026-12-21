import { chooseSpeechEngine } from '../../shared/composer/dictation.js';
import { FallbackSpeechServer, SpeechBackend } from './fallback.js';
import { findExecutable } from './modelServer.js';
import { ParakeetServer } from './parakeet.js';
import { WhisperServer } from './whisper.js';

/**
 * The one speech engine this board runs, picked at startup: `SPEECH_ENGINE`
 * when set, otherwise Parakeet (with automatic failover to whisper.cpp if
 * installed) where Parakeet can run and whisper.cpp where not.
 */

const hasWhisper = Boolean(findExecutable('whisper-server', process.env.WHISPER_SERVER_BIN));
const engine = chooseSpeechEngine(process.env.SPEECH_ENGINE, {
  appleSilicon: process.platform === 'darwin' && process.arch === 'arm64',
  uv: Boolean(findExecutable('uv', process.env.UV_BIN)),
  whisper: hasWhisper
});

function createSpeechBackend(): SpeechBackend {
  if (engine === 'parakeet') {
    const primary = new ParakeetServer();
    if (!process.env.SPEECH_ENGINE && hasWhisper) {
      return new FallbackSpeechServer(primary, new WhisperServer());
    }
    return primary;
  }
  return new WhisperServer();
}

export const speech: SpeechBackend = createSpeechBackend();
