import express, { Express, Request, Response } from 'express';
import { MAX_DICTATION_SECONDS, SPEECH_SAMPLE_RATE } from '../../shared/composer/dictation.js';
import { route } from '../http/app.js';
import { speech as defaultSpeech } from '../speech/index.js';
import { tts as defaultTts, TtsService } from '../speech/tts.js';

/**
 * Local speech endpoints: STT dictation (`/api/speech*`) and streaming neural
 * or macOS TTS synthesis (`/api/speech/tts*`, `/api/speech/speak`).
 */

/** 16-bit mono at 16 kHz, plus some slack for the header and a long pause. */
const MAX_BYTES = Math.ceil(MAX_DICTATION_SECONDS * SPEECH_SAMPLE_RATE * 2 * 1.1);

export interface SpeechRouteDeps {
  speech?: typeof defaultSpeech;
  tts?: TtsService;
}

export function registerSpeechRoutes(app: Express, deps: SpeechRouteDeps = {}): void {
  const speechEngine = deps.speech ?? defaultSpeech;
  const ttsEngine = deps.tts ?? defaultTts;

  app.get('/api/speech', (_req: Request, res: Response) => {
    res.json(speechEngine.getStatus());
  });

  app.post('/api/speech/warm', (_req: Request, res: Response) => {
    res.status(202).json(speechEngine.warm());
  });

  app.post(
    '/api/speech/transcribe',
    express.raw({ type: ['audio/wav', 'audio/x-wav'], limit: MAX_BYTES }),
    route(async (req: Request, res: Response) => {
      if (!Buffer.isBuffer(req.body) || req.body.length <= 44) {
        return res.status(400).json({ error: 'No audio received' });
      }
      try {
        res.json({ text: await speechEngine.transcribe(req.body) });
      } catch (e) {
        res.status(503).json({ error: e instanceof Error ? e.message : 'Speech model unavailable' });
      }
    })
  );

  app.get('/api/speech/tts', (_req: Request, res: Response) => {
    res.json(ttsEngine.getStatus());
  });

  app.post('/api/speech/tts/warm', (_req: Request, res: Response) => {
    res.status(202).json(ttsEngine.warm());
  });

  app.post(
    '/api/speech/speak',
    route(async (req: Request, res: Response) => {
      const body = req.body as { text?: unknown; voice?: unknown; speed?: unknown } | undefined;
      const text = typeof body?.text === 'string' ? body.text.trim() : '';
      if (!text) {
        return res.status(400).json({ error: 'Non-empty text is required' });
      }

      const voice = typeof body?.voice === 'string' ? body.voice : undefined;
      const speed = typeof body?.speed === 'number' ? body.speed : undefined;

      try {
        const result = await ttsEngine.synthesize({ text, voice, speed });
        res.setHeader('Content-Type', 'audio/wav');
        res.setHeader('X-TTS-Engine', result.engine);
        res.setHeader('Cache-Control', 'no-store');
        res.send(result.wav);
      } catch (e) {
        res.status(503).json({ error: e instanceof Error ? e.message : 'TTS engine unavailable' });
      }
    })
  );
}
