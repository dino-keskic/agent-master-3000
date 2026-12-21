import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';

/**
 * Detached background-process management for `agent-master-3000 --background`,
 * `--status`, and `--stop`. Keeps its PID and log under the board's data dir
 * so foreground checkouts and built installs never collide.
 */

export interface DaemonPaths {
  pidFile: string;
  logFile: string;
}

export function daemonPaths(dir: string): DaemonPaths {
  return {
    pidFile: path.join(dir, 'board.pid'),
    logFile: path.join(dir, 'board.log')
  };
}

export function readDaemonPid(pidFile: string): number | null {
  try {
    const pid = Number(fs.readFileSync(pidFile, 'utf-8').trim());
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function stripBackgroundArgs(argv: readonly string[]): string[] {
  return argv.filter((arg) => arg !== '--background' && arg !== '--daemon' && arg !== '-d');
}

export interface DaemonStatusResult {
  running: boolean;
  pid: number | null;
  logFile: string;
}

export function getDaemonStatus(dir: string): DaemonStatusResult {
  const { pidFile, logFile } = daemonPaths(dir);
  const pid = readDaemonPid(pidFile);
  if (pid && isProcessAlive(pid)) {
    return { running: true, pid, logFile };
  }
  if (pid !== null) {
    fs.rmSync(pidFile, { force: true });
  }
  return { running: false, pid: null, logFile };
}

export function startDaemon(opts: {
  dir: string;
  scriptPath: string;
  argv: readonly string[];
  env?: NodeJS.ProcessEnv;
}): { pid: number; alreadyRunning: boolean; logFile: string } {
  const existing = getDaemonStatus(opts.dir);
  if (existing.running && existing.pid !== null) {
    return { pid: existing.pid, alreadyRunning: true, logFile: existing.logFile };
  }

  const { pidFile, logFile } = daemonPaths(opts.dir);
  fs.mkdirSync(opts.dir, { recursive: true });
  const logFd = fs.openSync(logFile, 'a');
  try {
    const child = spawn(
      process.execPath,
      [opts.scriptPath, ...stripBackgroundArgs(opts.argv)],
      {
        detached: true,
        stdio: ['ignore', logFd, logFd],
        env: opts.env ?? process.env
      }
    );
    if (!child.pid) {
      throw new Error('Could not start background process');
    }
    fs.writeFileSync(pidFile, `${child.pid}\n`, 'utf-8');
    child.unref();
    return { pid: child.pid, alreadyRunning: false, logFile };
  } finally {
    fs.closeSync(logFd);
  }
}

export async function stopDaemon(
  dir: string,
  timeoutMs = 5_000
): Promise<{ stopped: boolean; pid: number | null }> {
  const { pidFile } = daemonPaths(dir);
  const pid = readDaemonPid(pidFile);
  if (pid === null) return { stopped: false, pid: null };
  if (!isProcessAlive(pid)) {
    fs.rmSync(pidFile, { force: true });
    return { stopped: false, pid: null };
  }

  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    fs.rmSync(pidFile, { force: true });
    return { stopped: false, pid: null };
  }

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isProcessAlive(pid)) {
      fs.rmSync(pidFile, { force: true });
      return { stopped: true, pid };
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  return { stopped: false, pid };
}
