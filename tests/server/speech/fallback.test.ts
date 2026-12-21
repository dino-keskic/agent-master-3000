import test from 'node:test';
import assert from 'node:assert';
import { SpeechStatus } from '../../../shared/composer/dictation.js';
import { FallbackSpeechServer, SpeechBackend } from '../../../server/speech/fallback.js';

/** Unit tests for transparent primary -> fallback speech-to-text failover. */

function stubBackend(opts: {
  initial: SpeechStatus;
  transcribe: (wav: Buffer) => Promise<string>;
  onStop?: () => void;
  onWarm?: () => void;
}): SpeechBackend & { status: SpeechStatus } {
  const backend = {
    status: opts.initial,
    getStatus: () => backend.status,
    warm: () => {
      opts.onWarm?.();
      return backend.status;
    },
    transcribe: opts.transcribe,
    stop: () => {
      opts.onStop?.();
    }
  };
  return backend;
}

test('FallbackSpeechServer uses primary when healthy and fails over to secondary on error', async () => {
  let primaryStopped = 0;
  let fallbackCalls = 0;
  let failPrimary = false;

  const primary = stubBackend({
    initial: { state: 'idle', model: 'parakeet' },
    transcribe: () => {
      if (failPrimary) {
        primary.status = { state: 'error', detail: 'Metal failed', model: 'parakeet' };
        return Promise.reject(new Error('Metal failed'));
      }
      return Promise.resolve('from parakeet');
    },
    onStop: () => {
      primaryStopped += 1;
    }
  });

  const fallback = stubBackend({
    initial: { state: 'idle', model: 'whisper' },
    transcribe: () => {
      fallbackCalls += 1;
      fallback.status = { state: 'ready', model: 'whisper' };
      return Promise.resolve('from whisper');
    }
  });

  const server = new FallbackSpeechServer(primary, fallback);

  assert.equal(await server.transcribe(Buffer.from('wav1')), 'from parakeet');
  assert.equal(fallbackCalls, 0);

  failPrimary = true;
  assert.equal(await server.transcribe(Buffer.from('wav2')), 'from whisper');
  assert.equal(primaryStopped, 1);
  assert.equal(fallbackCalls, 1);
  assert.equal(server.getStatus().model, 'whisper');

  // Subsequent clips stay on fallback without retrying the broken primary.
  assert.equal(await server.transcribe(Buffer.from('wav3')), 'from whisper');
  assert.equal(fallbackCalls, 2);
});

test('FallbackSpeechServer switches during getStatus/warm when primary already errored', () => {
  let primaryWarmed = 0;
  let fallbackWarmed = 0;

  const primary = stubBackend({
    initial: { state: 'error', detail: 'Metal event failed', model: 'parakeet' },
    transcribe: () => Promise.reject(new Error('nope')),
    onWarm: () => {
      primaryWarmed += 1;
    }
  });
  const fallback = stubBackend({
    initial: { state: 'idle', model: 'whisper' },
    transcribe: () => Promise.resolve('ok'),
    onWarm: () => {
      fallbackWarmed += 1;
    }
  });

  const server = new FallbackSpeechServer(primary, fallback);
  assert.equal(server.warm().model, 'whisper');
  assert.equal(primaryWarmed, 0);
  assert.equal(fallbackWarmed, 1);
});

test('FallbackSpeechServer rethrows primary error when secondary is unavailable, and stop() stops both', async () => {
  let stops = 0;
  const primary = stubBackend({
    initial: { state: 'idle', model: 'parakeet' },
    transcribe: () => Promise.reject(new Error('boom')),
    onStop: () => {
      stops += 1;
    }
  });
  const fallback = stubBackend({
    initial: { state: 'unavailable', detail: 'missing whisper-server' },
    transcribe: () => Promise.resolve('unused'),
    onStop: () => {
      stops += 1;
    }
  });

  const server = new FallbackSpeechServer(primary, fallback);
  await assert.rejects(() => server.transcribe(Buffer.from('wav')), /boom/);
  server.stop();
  assert.equal(stops, 2);
});
