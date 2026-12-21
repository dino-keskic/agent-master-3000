import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  daemonPaths,
  getDaemonStatus,
  readDaemonPid,
  stripBackgroundArgs
} from '../../../server/app/daemon.js';

/** Unit tests for CLI background daemon helpers. */

test('stripBackgroundArgs removes background flags while keeping other arguments', () => {
  assert.deepEqual(
    stripBackgroundArgs(['--port', '4010', '--background', '-d', '--daemon', '--host=127.0.0.1']),
    ['--port', '4010', '--host=127.0.0.1']
  );
});

test('getDaemonStatus reports running for live pids and cleans stale pid files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'am3000-daemon-'));
  try {
    const paths = daemonPaths(dir);
    assert.equal(readDaemonPid(paths.pidFile), null);
    assert.deepEqual(getDaemonStatus(dir), {
      running: false,
      pid: null,
      logFile: paths.logFile
    });

    // Current test process PID is guaranteed alive.
    fs.writeFileSync(paths.pidFile, `${process.pid}\n`, 'utf-8');
    const live = getDaemonStatus(dir);
    assert.equal(live.running, true);
    assert.equal(live.pid, process.pid);

    // Dead PID is cleaned up automatically.
    fs.writeFileSync(paths.pidFile, '999999999\n', 'utf-8');
    const stale = getDaemonStatus(dir);
    assert.equal(stale.running, false);
    assert.equal(stale.pid, null);
    assert.equal(fs.existsSync(paths.pidFile), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
