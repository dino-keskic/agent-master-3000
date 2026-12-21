import { spawn, ChildProcess } from 'child_process';
import readline from 'readline';
import { AgentExit, agentExitMessage, appendStderr } from '../../shared/agent/agentExit.js';
import { agentMajorVersion } from '../../shared/agent/agents.js';
import { toolPolicySignature } from '../../shared/agent/tools.js';
import { isOpencodeAcp } from '../../shared/toolCatalog/policyDelivery.js';
import { opencodeEnv } from '../opencode/env.js';
import { agentPolicyFile, writeBoardPolicyFile } from '../opencode/policyFile.js';
import { opencodeVersion } from '../opencode/version.js';
import { childBaseEnv, opencodeBin } from '../setup/locations.js';
import { isIncomingJsonRpcRequest, jsonRpcMessageSchema, JsonRpcId } from './schema.js';

export const DEFAULT_REQUEST_TIMEOUT_MS = 30000;
/** Turns take as long as they take; a timeout here would abandon a live agent. */
export const NO_TIMEOUT = 0;

/** Set ACP_DEBUG=1 to log every inbound ACP method — invaluable when the agent
 *  is not sending something you expect (e.g. permission requests). */
const ACP_DEBUG = process.env.ACP_DEBUG === '1';

const RESTART_DELAY_MS = 3000;
/** How far apart retries get while the agent cannot be started at all. */
const MAX_RESTART_DELAY_MS = 60000;
/**
 * How long a dead agent's stderr gets to finish arriving. `exit` can beat the
 * last of it through the pipe; `close` waits for it, but never comes while
 * something the agent started still holds the pipe open.
 */
const STDERR_DRAIN_MS = 200;

interface JsonRpcErrorPayload {
  code?: number;
  message?: string;
  data?: unknown;
}

function extractErrorDetail(data: unknown): string | undefined {
  if (typeof data === 'string') return data.trim() || undefined;
  if (!data || typeof data !== 'object') return undefined;
  const obj = data as Record<string, unknown>;
  for (const key of ['message', 'error', 'detail', 'details']) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return undefined;
}

/** Build a clear error message from a JSON-RPC error payload, keeping non-duplicate `data` detail. */
export function formatJsonRpcError(error: JsonRpcErrorPayload): { message: string; detail?: string } {
  const base = error.message?.trim() || 'JSON-RPC Error';
  const detail = extractErrorDetail(error.data);
  if (!detail || base.toLowerCase().includes(detail.toLowerCase())) {
    return { message: base };
  }
  return { message: `${base} (${detail})`, detail };
}

/** The wait before the `failures`th retry in a row: doubling, to a ceiling. */
function retryDelay(failures: number): number {
  return Math.min(RESTART_DELAY_MS * 2 ** Math.max(0, failures - 1), MAX_RESTART_DELAY_MS);
}

/**
 * The board's tool policy, read at spawn time — and, on OpenCode 2, written to
 * the file it watches whenever it changes (`applyToolPolicyLive`).
 *
 * A function rather than a value: the agent process is created lazily on first
 * use, which can happen before — or after — the server has loaded its state.
 */
let toolPolicySource: () => Record<string, boolean> = () => ({});
let agentToolPolicySource: () => Record<string, Record<string, boolean>> = () => ({});
let skillPolicySource: () => Record<string, boolean> = () => ({});

export function setToolPolicySource(source: () => Record<string, boolean>): void {
  toolPolicySource = source;
}

export function setAgentToolPolicySource(source: () => Record<string, Record<string, boolean>>): void {
  agentToolPolicySource = source;
}

export function setSkillPolicySource(source: () => Record<string, boolean>): void {
  skillPolicySource = source;
}

/**
 * A fingerprint of every OpenCode config file the agent could load, read at
 * spawn. OpenCode reads its config once per process — an edited
 * `opencode.json` is invisible to a running agent, even for a project it has
 * not opened yet — so a different fingerprint means the lists it gives are stale.
 */
let configStampSource: () => string = () => '';

export function setConfigStampSource(source: () => string): void {
  configStampSource = source;
}

/**
 * The agent process to speak ACP with: `ACP_COMMAND`, or `acp` on the OpenCode
 * the setup found. Read at spawn time, not module load, so tests can point it
 * at a stub after importing this module, and a moved OpenCode is picked up on
 * the next restart.
 */
function acpCommand(): [string, string[]] {
  if (!process.env.ACP_COMMAND) return [opencodeBin(), ['acp']];
  const [bin = 'opencode', ...args] = process.env.ACP_COMMAND.split(' ').filter(Boolean);
  return [bin, args];
}

export interface AcpTransportHandlers {
  /** The agent is asking us something and is blocked until we answer. */
  onRequest(id: JsonRpcId, method: string, params: unknown): void;
  /** The agent is telling us something; no reply expected. */
  onNotification(method: string, params: unknown): void;
  /** The process died. Everything keyed to it is now stale. */
  onExit(code: number | null): void;
}

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer?: NodeJS.Timeout;
}

/**
 * The `opencode acp` child process and the JSON-RPC wire to it.
 *
 * Nothing here knows what a task or a session is: it owns the process, frames
 * messages, matches replies to their requests, and hands anything inbound to
 * the handlers. That is what makes the manager above it testable against a stub
 * agent — the whole protocol surface is these few methods.
 */
export class AcpTransport {
  private child: ChildProcess | null = null;
  private requestId = 1;
  private readonly pending = new Map<JsonRpcId, PendingCall>();
  /** Signature of the tool policy the running agent process has. */
  private appliedToolPolicy = '';
  /** The policy file the running agent watches (OpenCode 2), if it has one. */
  private policyFile: string | undefined;
  /** The config fingerprint the running agent process was started with. */
  private appliedConfigStamp = '';
  /** Settled when the process being restarted has gone. */
  private exitWaiters: (() => void)[] = [];
  private destroyed = false;
  private restartTimer: NodeJS.Timeout | null = null;
  /** Why the last spawn failed, while it keeps failing; see `onSpawnFailed`. */
  private spawnError = '';
  private spawnFailures = 0;
  /** Processes in a row that quit before answering `initialize`. */
  private startupFailures = 0;
  /** The process `restart` is stopping: its exit is ours, not a failure. */
  private stopping: ChildProcess | null = null;
  /** The running agent's major version, from its `initialize` reply. */
  private major: number | undefined;

  constructor(private readonly handlers: AcpTransportHandlers) {
    this.start();
  }

  /**
   * The running OpenCode's major version, or undefined before it has answered
   * `initialize` (or when it did not say). 2.x answers some things early that
   * 1.x never did; see `SessionConfigurator.realLists`.
   */
  agentMajor(): number | undefined {
    return this.major;
  }

  /** True when settings hold a tool policy the running agent has not picked up. */
  policyPending(): boolean {
    return toolPolicySignature(toolPolicySource(), agentToolPolicySource(), skillPolicySource()) !== this.appliedToolPolicy;
  }

  /**
   * Hand the running agent the current tool policy without restarting it —
   * true when that was possible: an OpenCode 2 watching the board's file picks
   * the change up on its next turn. Otherwise the policy waits for `restart`.
   */
  applyToolPolicyLive(forceTouch = false): boolean {
    if (!this.child || !this.policyFile) return false;
    const policy = toolPolicySource();
    const agentPolicy = agentToolPolicySource();
    const skillPolicy = skillPolicySource();
    try {
      writeBoardPolicyFile(policy, this.policyFile, agentPolicy, skillPolicy, { forceTouch });
    } catch (e) {
      console.warn('[ACP] Could not write the tool policy file:', e);
      return false;
    }
    this.appliedToolPolicy = toolPolicySignature(policy, agentPolicy, skillPolicy);
    return true;
  }

  /** True when an OpenCode config file changed after the running agent read them. */
  configPending(): boolean {
    return !!this.child && configStampSource() !== this.appliedConfigStamp;
  }

  /**
   * Drop the agent process so it comes back with the current tool policy and
   * config. Resolves once the old process is gone; the next request starts the
   * new one without waiting out the crash delay. Sessions are re-loaded on
   * their next turn, which is the same path an agent crash already takes.
   */
  restart(): Promise<void> {
    if (!this.child) {
      this.start();
      return Promise.resolve();
    }
    const gone = new Promise<void>((resolve) => this.exitWaiters.push(resolve));
    this.stopping = this.child;
    try {
      this.child.kill();
    } catch {
      /* already gone */
    }
    return gone;
  }

  destroy(): void {
    this.destroyed = true;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.failAllPending('ACP manager destroyed');
    for (const resolve of this.exitWaiters.splice(0)) resolve();
    if (this.child) {
      try { this.child.kill(); } catch { /* ignore */ }
      this.child = null;
    }
  }

  pid(): number | undefined {
    return this.child?.pid;
  }

  // --- sending ---

  request(method: string, params: unknown = {}, timeoutMs: number = DEFAULT_REQUEST_TIMEOUT_MS): Promise<unknown> {
    return new Promise((resolve, reject) => {
      // Between a crash and its restart there is no agent; someone asking for
      // one is reason enough not to wait out the delay.
      if (!this.child) this.start();
      if (!this.child || !this.child.stdin) {
        return reject(new Error(this.spawnError ? this.notStarted() : 'ACP process stdin not available'));
      }
      const id = ++this.requestId;

      const timer = timeoutMs > 0
        ? setTimeout(() => {
            if (this.pending.has(id)) {
              this.pending.delete(id);
              reject(new Error(`ACP request timed out for method: ${method}`));
            }
          }, timeoutMs)
        : undefined;

      this.pending.set(id, { resolve, reject, timer });
      this.write({ jsonrpc: '2.0', id, method, params });
    });
  }

  /**
   * JSON-RPC notification: no `id`, no reply. `session/cancel` is specified this
   * way — sending it as a request makes OpenCode's SDK look for a request handler
   * it does not have, so the turn never aborts.
   */
  notify(method: string, params: unknown = {}): void {
    if (!this.child?.stdin) {
      console.warn(`[ACP] Cannot send ${method}: stdin not available`);
      return;
    }
    this.write({ jsonrpc: '2.0', method, params });
  }

  /** Result for a request the agent is blocked on. */
  respond(id: JsonRpcId, result: unknown): void {
    this.write({ jsonrpc: '2.0', id, result });
  }

  respondWithError(id: JsonRpcId, code: number, message: string): void {
    this.write({ jsonrpc: '2.0', id, error: { code, message } });
  }

  private write(message: unknown): void {
    this.child?.stdin?.write(JSON.stringify(message) + '\n');
  }

  // --- the process ---

  private start(): void {
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    if (this.destroyed || this.child) return;
    try {
      const [bin, args] = acpCommand();
      const policy = toolPolicySource();
      const agentPolicy = agentToolPolicySource();
      const skillPolicy = skillPolicySource();
      const base = childBaseEnv(isOpencodeAcp(bin, args, opencodeBin()) ? opencodeVersion(bin, process.env) : undefined);
      this.appliedToolPolicy = toolPolicySignature(policy, agentPolicy, skillPolicy);
      this.appliedConfigStamp = configStampSource();
      this.policyFile = agentPolicyFile(bin, args, base, policy, agentPolicy, skillPolicy);
      this.major = undefined;
      const child = spawn(bin, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: opencodeEnv(base, policy, this.policyFile, agentPolicy, skillPolicy)
      });
      this.child = child;

      if (!this.child.stdout || !this.child.stdin) {
        console.error('[ACP] Failed to attach stdin/stdout to opencode acp process');
        return;
      }

      this.child.unref();
      // Writing to an agent that already died is EPIPE on the pipe, not on the
      // process; unheard, it takes the whole board down with it. `exit` is what
      // reports the death and restarts it.
      this.child.stdin.on('error', (err: Error) => {
        console.warn('[ACP] Agent stdin closed:', err.message);
      });

      const rl = readline.createInterface({ input: this.child.stdout });
      rl.on('line', (line: string) => this.handleLine(line));

      // OpenCode's stderr still reaches the server's terminal, and the last of
      // it is kept: it is the only place OpenCode says why it quit.
      let stderr = '';
      let started = false;
      child.stderr.on('data', (chunk: Buffer) => {
        process.stderr.write(chunk);
        stderr = appendStderr(stderr, chunk.toString());
      });

      this.child.on('spawn', () => {
        this.spawnError = '';
        this.spawnFailures = 0;
      });
      this.child.on('exit', (code: number | null, signal: NodeJS.Signals | null) => {
        let reported = false;
        const report = () => {
          if (reported) return;
          reported = true;
          this.onExit(child, { code, signal, started, stderr });
        };
        if (child.stderr.readableEnded) return report();
        child.stderr.once('end', report);
        setTimeout(report, STDERR_DRAIN_MS).unref();
      });
      this.child.on('error', (err: Error) => {
        console.error('[ACP] opencode acp process error:', err.message);
        if (child.pid === undefined) this.onSpawnFailed(child, err);
        else this.failAllPending(`opencode acp process error: ${err.message}`);
      });

      void this.request('initialize', {
        protocolVersion: 1,
        clientInfo: { name: 'agent-master-3000', version: '1.0.0' },
        // OpenCode 2 only forwards its `question` tool as `elicitation/create`
        // to a client that says it can show forms. Without this it cancels
        // the question and tells the agent to carry on without an answer.
        clientCapabilities: { elicitation: { form: {} } }
      }).then((reply) => {
        if (this.child === child) this.major = agentMajorVersion(reply);
        started = true;
        this.startupFailures = 0;
        console.log('[ACP] Initialized successfully with OpenCode ACP server');
      }).catch((err) => {
        console.error('[ACP] Initialize failed:', err);
      });
    } catch (e) {
      console.error('[ACP] Process spawn error:', e);
    }
  }

  /**
   * A process that quits before answering `initialize` will most likely do so
   * again — a config file it cannot load, a database it cannot open — so those
   * are retried further apart each time, like a binary that is not there. A
   * request still tries at once: the user may just have fixed it.
   */
  private onExit(child: ChildProcess, exit: AgentExit): void {
    if (this.child !== child) return;
    // Dropped, not kept: a request written to a dead process's stdin was never
    // answered, and a turn has no timeout to end it.
    this.child = null;
    const deliberate = this.stopping === child;
    if (deliberate) this.stopping = null;
    this.handlers.onExit(exit.code);
    const reason = agentExitMessage({ ...exit, started: exit.started || deliberate });
    this.failAllPending(reason);
    for (const resolve of this.exitWaiters.splice(0)) resolve();
    if (this.destroyed) return;
    if (exit.started || deliberate) {
      console.warn(`[ACP] ${reason}`);
      this.scheduleStart(RESTART_DELAY_MS);
      return;
    }
    this.startupFailures += 1;
    console.error(`[ACP] ${reason}`);
    this.scheduleStart(retryDelay(this.startupFailures));
  }

  /**
   * The agent never started — no such binary, not executable. Node reports
   * that as `error` with no `exit` to follow, so without this the dead handle
   * stayed in place: every request was written to it and waited out its
   * timeout, a turn hung in "running", and nothing ever tried again. Now the
   * handle is dropped, requests fail at once saying why, and the spawn is
   * retried — on the next request, and on a timer further apart each time.
   */
  private onSpawnFailed(child: ChildProcess, err: Error): void {
    if (this.child !== child) return;
    this.child = null;
    for (const resolve of this.exitWaiters.splice(0)) resolve();
    this.spawnError = err.message;
    this.spawnFailures += 1;
    this.failAllPending(this.notStarted());
    if (this.destroyed) return;
    this.scheduleStart(retryDelay(this.spawnFailures));
  }

  private notStarted(): string {
    return `The agent could not be started (${this.spawnError}). Is OpenCode installed? Settings → Locations shows where the board looks for it.`;
  }

  private scheduleStart(delayMs: number): void {
    if (this.restartTimer) return;
    this.restartTimer = setTimeout(() => this.start(), delayMs);
    this.restartTimer.unref();
  }

  // --- receiving ---

  private handleLine(line: string): void {
    if (!line.trim()) return;
    try {
      const envelope = jsonRpcMessageSchema.safeParse(JSON.parse(line));
      if (!envelope.success) {
        console.warn('[ACP] Ignoring malformed JSON-RPC line:', line.slice(0, 200));
        return;
      }
      const msg = envelope.data;
      if (ACP_DEBUG && msg.method) {
        console.log(`[ACP<-] ${msg.method}${msg.id !== undefined ? ` (request #${msg.id})` : ''}`,
          JSON.stringify(msg.params).slice(0, 400));
      }

      // Requests first: JSON-RPC ids are per sender, so an in-flight
      // `session/prompt` can share a numeric id with `session/request_permission`.
      if (isIncomingJsonRpcRequest(msg)) {
        this.handlers.onRequest(msg.id, msg.method, msg.params);
        return;
      }

      if (msg.id !== undefined && this.pending.has(msg.id)) {
        this.settle(msg.id, msg.error, msg.result);
        return;
      }

      if (msg.method) this.handlers.onNotification(msg.method, msg.params);
    } catch (e) {
      console.error('[ACP] Raw Output Parse Error:', line, e);
    }
  }

  private settle(id: JsonRpcId, error: JsonRpcErrorPayload | undefined, result: unknown): void {
    const call = this.pending.get(id);
    if (!call) return;
    this.pending.delete(id);
    if (call.timer) clearTimeout(call.timer);
    if (error) {
      const formatted = formatJsonRpcError(error);
      if (error.data !== undefined) {
        console.warn(`[ACP] JSON-RPC error (${error.code ?? 'unknown'}): ${error.message || 'JSON-RPC Error'}`, error.data);
      }
      call.reject(new Error(formatted.message));
    } else {
      call.resolve(result);
    }
  }

  private failAllPending(reason: string): void {
    const calls = [...this.pending.values()];
    this.pending.clear();
    for (const { reject, timer } of calls) {
      if (timer) clearTimeout(timer);
      reject(new Error(reason));
    }
  }
}
