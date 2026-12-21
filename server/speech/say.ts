/**
 * macOS native `/usr/bin/say` WAV synthesis backend used as an immediate,
 * zero-download local TTS engine while Kokoro warms up or on non-MLX Macs.
 */

import { execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { parseSayVoicesList, pickSayVoice, sayRateWpm } from '../../shared/voice/tts.js';

export interface SayEngine {
  readonly available: boolean;
  synthesize(text: string, opts: { voice: string; speed: number }): Promise<Buffer>;
}

const SAY_BIN = '/usr/bin/say';

function isSayAvailable(): boolean {
  if (process.platform !== 'darwin') return false;
  try {
    fs.accessSync(SAY_BIN, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function runSay(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(SAY_BIN, args, { timeout: 20_000, windowsHide: true }, (err) => {
      if (err) reject(new Error(err.message));
      else resolve();
    });
  });
}

function listInstalledVoices(): Promise<ReadonlySet<string> | undefined> {
  return new Promise((resolve) => {
    execFile(SAY_BIN, ['-v', '?'], { timeout: 5_000, maxBuffer: 1024 * 1024, windowsHide: true }, (err, stdout) => {
      if (err || !stdout) {
        resolve(undefined);
        return;
      }
      const parsed = parseSayVoicesList(stdout);
      resolve(parsed.size > 0 ? parsed : undefined);
    });
  });
}

/** Creates the macOS `say` WAV synthesizer (or unavailable no-op on other platforms). */
export function createSayEngine(): SayEngine {
  const available = isSayAvailable();
  if (!available) {
    return {
      available: false,
      synthesize: () => Promise.reject(new Error('macOS `say` is unavailable on this platform'))
    };
  }

  let installedVoicesPromise: Promise<ReadonlySet<string> | undefined> | undefined;
  const getInstalledVoices = () => {
    if (!installedVoicesPromise) {
      installedVoicesPromise = listInstalledVoices();
    }
    return installedVoicesPromise;
  };

  return {
    available: true,
    async synthesize(text: string, opts: { voice: string; speed: number }): Promise<Buffer> {
      const installed = await getInstalledVoices();
      const voiceName = pickSayVoice(opts.voice, installed);
      const wpm = String(sayRateWpm(opts.speed));
      const tmpFile = path.join(os.tmpdir(), `am3000-say-${crypto.randomUUID()}.wav`);
      const baseArgs = [
        '--file-format=WAVE',
        '--data-format=LEI16@16000',
        '-r',
        wpm,
        '-o',
        tmpFile
      ];

      try {
        try {
          await runSay([...baseArgs, '-v', voiceName, '--', text]);
        } catch {
          // Retry with the system default voice if the mapped preset voice is absent.
          await runSay([...baseArgs, '--', text]);
        }
        return await fs.promises.readFile(tmpFile);
      } finally {
        await fs.promises.rm(tmpFile, { force: true }).catch(() => undefined);
      }
    }
  };
}
