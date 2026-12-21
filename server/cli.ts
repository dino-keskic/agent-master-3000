import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { cliHelp, parseCliArgs } from '../shared/app/cliArgs.js';
import { dataDir, PACKAGE_ROOT, PRODUCTION_PORT } from './app/appPaths.js';
import { getDaemonStatus, startDaemon, stopDaemon } from './app/daemon.js';

/**
 * The entry point of the built app — what `agent-master-3000` and `npm start` run, and
 * what `scripts/build-server.mjs` bundles into `dist-server/cli.mjs`.
 *
 * Flags become the environment variables the server already reads, and only
 * then is the server loaded: modules such as the state file settle their paths
 * when they are first evaluated, so the import has to come after, and has to
 * be dynamic.
 */

function packageVersion(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(PACKAGE_ROOT, 'package.json'), 'utf-8')) as { version?: string };
    return pkg.version || 'unknown';
  } catch {
    return 'unknown';
  }
}

const rawArgs = process.argv.slice(2);
const parsed = parseCliArgs(rawArgs);
if (!parsed.ok) {
  console.error(`agent-master-3000: ${parsed.error}\nRun 'agent-master-3000 --help' for usage.`);
  process.exit(2);
}
const { options } = parsed;

if (options.help) {
  console.log(cliHelp(packageVersion(), PRODUCTION_PORT));
  process.exit(0);
}
if (options.version) {
  console.log(packageVersion());
  process.exit(0);
}

if (options.port !== undefined) process.env.PORT = String(options.port);
if (options.host) process.env.HOST = options.host;
if (options.dataDir) process.env.AGENT_MASTER_DATA_DIR = path.resolve(options.dataDir);
if (options.config) process.env.AGENT_MASTER_CONFIG = path.resolve(options.config);

if (options.paths) {
  // Only the path code: loading the server would open the board.
  const [{ setupReport }, { formatSetupReport, setupSeverity }] = await Promise.all([
    import('./setup/configLayers.js'),
    import('../shared/setup/report.js')
  ]);
  const report = setupReport();
  console.log(formatSetupReport(report));
  process.exit(setupSeverity(report.locations) === 'error' ? 1 : 0);
}

const activeDataDir = dataDir();
const activeHost = process.env.HOST || '127.0.0.1';
const activePort = Number(process.env.PORT) || PRODUCTION_PORT;
const activeUrl = `http://${activeHost}:${activePort}`;

if (options.status) {
  const status = getDaemonStatus(activeDataDir);
  if (status.running) {
    console.log(`agent-master-3000 is running in the background (pid ${status.pid}) at ${activeUrl}`);
    console.log(`Log: ${status.logFile}`);
    process.exit(0);
  }
  console.log('agent-master-3000 is not running in the background.');
  process.exit(1);
}

if (options.stop) {
  const result = await stopDaemon(activeDataDir);
  if (result.stopped) {
    console.log(`Stopped background agent-master-3000 (pid ${result.pid}).`);
    process.exit(0);
  }
  if (result.pid !== null) {
    console.error(`Timed out waiting for agent-master-3000 (pid ${result.pid}) to stop.`);
    process.exit(1);
  }
  console.log('No background agent-master-3000 process is running.');
  process.exit(0);
}

if (options.background) {
  const scriptPath = process.argv[1] || fileURLToPath(import.meta.url);
  const started = startDaemon({ dir: activeDataDir, scriptPath, argv: rawArgs, env: process.env });
  if (started.alreadyRunning) {
    console.log(`agent-master-3000 is already running in the background (pid ${started.pid}) at ${activeUrl}`);
  } else {
    console.log(`Started agent-master-3000 in the background (pid ${started.pid}) at ${activeUrl}`);
  }
  console.log(`Log: ${started.logFile}`);
  process.exit(0);
}

await import('./index.js');
