import test from 'node:test';
import assert from 'node:assert';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import { SpeechStatus } from '../../../shared/composer/dictation.js';
import { registerSpeechRoutes } from '../../../server/routes/speech.js';
import { TtsBackend } from '../../../server/speech/kokoro.js';
import { SayEngine } from '../../../server/speech/say.js';
import { TtsService } from '../../../server/speech/tts.js';

/** Unit & HTTP route tests for local Kokoro/say TTS coordination using injected fakes. */

function fakeSpeechStt() {
  return {
    getStatus: () => ({ state: 'idle' as const }),
    warm: () => ({ state: 'idle' as const }),
    transcribe: () => Promise.resolve('hello')
  } as unknown as import('../../../server/speech/modelServer.js').LocalModelServer;
}

test('TtsService falls back to macOS say immediately while Kokoro is warming, then switches to Kokoro when ready', async () => {
  let state: SpeechStatus = { state: 'idle', model: 'Kokoro-82M-bf16' };
  let warmCalls = 0;

  const fakeKokoro: TtsBackend = {
    getStatus: () => state,
    warm: () => {
      warmCalls += 1;
      state = { state: 'downloading', model: 'Kokoro-82M-bf16', progress: 0.4 };
      return state;
    },
    synthesize: () => Promise.resolve(Buffer.from('RIFF_KOKORO')),
    stop: () => {}
  };

  const fakeSay: SayEngine = {
    available: true,
    synthesize: () => Promise.resolve(Buffer.from('RIFF_SAY'))
  };

  const service = new TtsService({ engine: 'kokoro', kokoro: fakeKokoro, say: fakeSay });

  // Kokoro is cold -> warms Kokoro in background and returns instant macOS say WAV.
  const first = await service.synthesize({ text: 'Hello world', voice: 'af_heart', speed: 1.0 });
  assert.equal(warmCalls, 1);
  assert.equal(first.engine, 'say');
  assert.equal(first.wav.toString(), 'RIFF_SAY');

  // Once Kokoro finishes loading, requests route directly to Kokoro.
  state = { state: 'ready', model: 'Kokoro-82M-bf16' };
  const second = await service.synthesize({ text: 'Now neural', voice: 'bf_emma', speed: 1.1 });
  assert.equal(second.engine, 'kokoro');
  assert.equal(second.wav.toString(), 'RIFF_KOKORO');
});

test('POST /api/speech/speak validates input, returns audio/wav with X-TTS-Engine header, and surfaces errors', async (t) => {
  let shouldFail = false;
  const fakeSay: SayEngine = {
    available: true,
    synthesize: (text) =>
      shouldFail
        ? Promise.reject(new Error('synth crashed'))
        : Promise.resolve(Buffer.from(`RIFF:${text}`))
  };
  const fakeKokoro: TtsBackend = {
    getStatus: () => ({ state: 'unavailable' }),
    warm: () => ({ state: 'unavailable' }),
    synthesize: () => Promise.reject(new Error('unavailable')),
    stop: () => {}
  };

  const service = new TtsService({ engine: 'say', kokoro: fakeKokoro, say: fakeSay });
  const app = express();
  app.use(express.json());
  registerSpeechRoutes(app, { speech: fakeSpeechStt(), tts: service });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  t.after(() => server.close());

  const statusRes = await fetch(`http://127.0.0.1:${port}/api/speech/tts`);
  assert.equal(statusRes.status, 200);
  const statusBody = (await statusRes.json()) as { engine: string; state: string };
  assert.equal(statusBody.engine, 'say');
  assert.equal(statusBody.state, 'ready');

  const emptyRes = await fetch(`http://127.0.0.1:${port}/api/speech/speak`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: '   ' })
  });
  assert.equal(emptyRes.status, 400);

  const okRes = await fetch(`http://127.0.0.1:${port}/api/speech/speak`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'Tests passed.', voice: 'am_michael', speed: 1.1 })
  });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.headers.get('content-type')?.split(';')[0], 'audio/wav');
  assert.equal(okRes.headers.get('x-tts-engine'), 'say');
  assert.equal(Buffer.from(await okRes.arrayBuffer()).toString(), 'RIFF:Tests passed.');

  shouldFail = true;
  const errRes = await fetch(`http://127.0.0.1:${port}/api/speech/speak`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'Fail check' })
  });
  assert.equal(errRes.status, 503);
});
