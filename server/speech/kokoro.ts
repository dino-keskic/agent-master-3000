/**
 * Warm local Kokoro-82M MLX neural TTS sidecar on Apple Silicon (`uv run`).
 *
 * Mirrors the `LocalModelServer` lifecycle of `server/speech/parakeet.ts`:
 * lazy-starts on first use, tracks download progress, reaps orphaned pids,
 * shuts down cleanly with the board, and unloads after an idle window.
 */

import { ChildProcess, spawn } from 'child_process';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { parakeetDownloadProgress, SpeechStatus } from '../../shared/composer/dictation.js';
import { dataDir } from '../app/appPaths.js';
import { findExecutable } from './modelServer.js';

const MODEL = process.env.KOKORO_MODEL || 'mlx-community/Kokoro-82M-bf16';
const PYTHON = '3.12';
const SCRIPT = fileURLToPath(new URL('./kokoro_server.py', import.meta.url));
const IDLE_MS = Math.max(1, Number(process.env.SPEECH_IDLE_MINUTES) || 20) * 60_000;
const FIRST_RUN_TIMEOUT_MS = 15 * 60_000;
const START_TIMEOUT_MS = 3 * 60_000;
const SYNTHESIZE_TIMEOUT_MS = 30_000;

export interface TtsBackend {
  getStatus(): SpeechStatus;
  warm(): SpeechStatus;
  synthesize(text: string, opts: { voice: string; speed: number }): Promise<Buffer>;
  stop(): void;
}

function modelName(): string {
  return path.basename(MODEL);
}

function hubCache(): string {
  if (process.env.HF_HUB_CACHE) return process.env.HF_HUB_CACHE;
  if (process.env.HF_HOME) return path.join(process.env.HF_HOME, 'hub');
  return path.join(os.homedir(), '.cache', 'huggingface', 'hub');
}

function modelIsLocal(): boolean {
  try {
    if (fs.existsSync(path.join(MODEL, 'config.json'))) return true;
    const snapshots = path.join(hubCache(), `models--${MODEL.replace(/\//g, '--')}`, 'snapshots');
    return fs.readdirSync(snapshots).some((rev) =>
      fs.readdirSync(path.join(snapshots, rev)).some((f) => f.endsWith('.safetensors'))
    );
  } catch {
    return false;
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const addr = probe.address();
      probe.close(() =>
        addr && typeof addr === 'object' ? resolve(addr.port) : reject(new Error('No port'))
      );
    });
  });
}

export class KokoroTtsServer implements TtsBackend {
  private status: SpeechStatus = { state: 'idle', model: modelName() };
  private port = 0;
  private child?: ChildProcess;
  private starting?: Promise<void>;
  private idleTimer?: NodeJS.Timeout;
  private exitHooked = false;
  private readonly pidFile = path.join(dataDir(), 'kokoro-server.pid');

  private check(): SpeechStatus {
    if (process.platform !== 'darwin' || process.arch !== 'arm64') {
      return { state: 'unavailable', detail: 'Kokoro MLX requires Apple Silicon' };
    }
    if (!findExecutable('uv', process.env.UV_BIN)) {
      return { state: 'unavailable', detail: 'uv is not installed — run `brew install uv`' };
    }
    return { state: 'idle', model: modelName() };
  }

  getStatus(): SpeechStatus {
    if (this.status.state === 'idle' || this.status.state === 'unavailable') {
      this.status = this.check();
    }
    return this.status;
  }

  warm(): SpeechStatus {
    void this.ensureStarted().catch(() => undefined);
    return this.getStatus();
  }

  async synthesize(text: string, opts: { voice: string; speed: number }): Promise<Buffer> {
    await this.ensureStarted();
    this.touch();
    try {
      const res = await fetch(`http://127.0.0.1:${this.port}/synthesize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, voice: opts.voice, speed: opts.speed }),
        signal: AbortSignal.timeout(SYNTHESIZE_TIMEOUT_MS)
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `Kokoro answered ${res.status}`);
      }
      return Buffer.from(await res.arrayBuffer());
    } finally {
      this.touch();
    }
  }

  private ensureStarted(): Promise<void> {
    if (this.status.state === 'ready' && this.child) return Promise.resolve();
    if (!this.starting) {
      this.starting = this.start().finally(() => {
        this.starting = undefined;
      });
    }
    return this.starting;
  }

  private async start(): Promise<void> {
    const available = this.check();
    if (available.state === 'unavailable') {
      this.status = available;
      throw new Error(available.detail);
    }

    const uvBin = findExecutable('uv', process.env.UV_BIN);
    if (!uvBin) throw new Error('uv is not installed');

    const firstRun = !modelIsLocal();
    const timeoutMs = firstRun ? FIRST_RUN_TIMEOUT_MS : START_TIMEOUT_MS;
    this.status = firstRun
      ? { state: 'downloading', detail: `${modelName()} (~300 MB)`, progress: 0, model: modelName() }
      : { state: 'starting', model: modelName() };

    try {
      this.reapOrphan();
      this.port = await freePort();
      const child = spawn(
        uvBin,
        [
          'run',
          '--no-project',
          '--python',
          PYTHON,
          '--with',
          'mlx-audio',
          '--with',
          'misaki[en]',
          'python',
          SCRIPT,
          '--port',
          String(this.port),
          '--model',
          MODEL
        ],
        {
          stdio: ['ignore', 'ignore', 'pipe'],
          env: { ...process.env, PYTHONUNBUFFERED: '1' }
        }
      );
      this.child = child;
      this.hookExit();

      if (child.pid) {
        fs.mkdirSync(path.dirname(this.pidFile), { recursive: true });
        fs.writeFileSync(this.pidFile, String(child.pid));
      }

      let stderr = '';
      child.stderr.on('data', (chunk: Buffer) => {
        const text = chunk.toString();
        stderr = (stderr + text).slice(-4000);
        if (this.status.state === 'downloading') {
          const progress = parakeetDownloadProgress(text);
          if (progress !== undefined) this.status = { ...this.status, progress };
        }
      });

      child.on('exit', (code) => {
        if (this.child !== child) return;
        this.child = undefined;
        const lastLine = stderr.trim().split(/[\r\n]+/).pop();
        this.status =
          code === 0 || code === null
            ? { state: 'idle', model: modelName() }
            : { state: 'error', detail: lastLine || `kokoro exited (${code})`, model: modelName() };
      });

      await this.waitUntilUp(child, timeoutMs);
      this.status = { state: 'ready', model: modelName() };
      console.log(`[Speech] kokoro-server ready on 127.0.0.1:${this.port} with ${modelName()}`);
      this.touch();
    } catch (e) {
      const failed = this.status;
      this.stop();
      if (failed.state !== 'unavailable') {
        this.status = {
          state: 'error',
          detail: e instanceof Error ? e.message : String(e),
          model: modelName()
        };
      }
      throw e;
    }
  }

  private async waitUntilUp(child: ChildProcess, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (this.child !== child) throw new Error(this.status.detail || 'kokoro exited while starting');
      try {
        const res = await fetch(`http://127.0.0.1:${this.port}/health`, {
          signal: AbortSignal.timeout(1000)
        });
        if (res.ok) return;
      } catch {
        // Still loading
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error('kokoro-server did not start in time');
  }

  private reapOrphan(): void {
    try {
      const pid = Number(fs.readFileSync(this.pidFile, 'utf8'));
      if (pid > 0) process.kill(pid, 'SIGTERM');
    } catch {
      // No orphan
    }
    fs.rmSync(this.pidFile, { force: true });
  }

  private touch(): void {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      console.log('[Speech] Stopping idle kokoro-server');
      this.stop();
    }, IDLE_MS);
    this.idleTimer.unref();
  }

  stop(): void {
    clearTimeout(this.idleTimer);
    const child = this.child;
    this.child = undefined;
    if (child && child.exitCode === null) child.kill('SIGTERM');
    fs.rmSync(this.pidFile, { force: true });
    if (
      this.status.state === 'ready' ||
      this.status.state === 'starting' ||
      this.status.state === 'downloading'
    ) {
      this.status = { state: 'idle', model: modelName() };
    }
  }

  private hookExit(): void {
    if (this.exitHooked) return;
    this.exitHooked = true;
    process.on('exit', () => this.stop());
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
      process.once(signal, () => {
        this.stop();
        process.exit(signal === 'SIGINT' ? 130 : 143);
      });
    }
  }
}
