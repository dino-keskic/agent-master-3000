import test from 'node:test';
import assert from 'node:assert';
import { AcpManager } from '../../../server/acp/client.js';
import { ApprovalDesk } from '../../../server/acp/approvals.js';
import { AcpEvent } from '../../../server/acp/events.js';
import { SessionConfigurator } from '../../../server/acp/sessionConfig.js';
import { AcpSessionRegistry } from '../../../server/acp/sessionRegistry.js';
import { SessionLifecycle } from '../../../server/acp/sessions.js';
import { TranscriptStream } from '../../../server/acp/transcript.js';
import { AcpTransport } from '../../../server/acp/transport.js';
import { TurnRunner } from '../../../server/acp/turns.js';
import { BoardTask } from '../../../shared/types.js';
import { FAKE_AGENT } from '../../fixtures/paths.js';

/**
 * Turns against the fake agent: what a start sends, and what it does not.
 * The "permission" script answers every prompt with a permission request, so
 * a turn that reached the agent always leaves one parked; "stream" runs each
 * prompt for a couple of seconds and ends it early on a cancel.
 */

function task(id: string): BoardTask {
  return {
    id,
    title: 'fake',
    description: 'fake',
    prompt: 'do the thing',
    columnId: 'backlog',
    runState: 'idle',
    model: 'test/model',
    agent: 'Local',
    thinkingLevel: 'default',
    cwd: process.cwd(),
    createdAt: Date.now(),
    updatedAt: Date.now(),
    logs: []
  };
}

async function withFakeAgent(
  fn: (manager: AcpManager, events: AcpEvent[]) => Promise<void>,
  script = 'permission'
) {
  process.env.ACP_COMMAND = `node ${FAKE_AGENT}`;
  process.env.ACP_FAKE_SCRIPT = script;
  const manager = new AcpManager();
  const events: AcpEvent[] = [];
  manager.setEventCallback((_taskId, event) => events.push(event));
  try {
    await fn(manager, events);
  } finally {
    manager.destroy();
    delete process.env.ACP_COMMAND;
    delete process.env.ACP_FAKE_SCRIPT;
  }
}

const settle = () => new Promise((r) => setTimeout(r, 300));

test('an open-only start opens a session and sends nothing', async () => {
  await withFakeAgent(async (manager, events) => {
    const sessionId = await manager.startTaskExecution(task('TASK-1'), undefined, {
      newSession: true,
      primary: true,
      openOnly: true
    });
    await settle();

    assert.strictEqual(sessionId, 'ses_fake_1');
    assert.ok(events.some((e) => e.type === 'session_bound'));
    // Neither the task's prompt nor "Continue." went to the agent.
    assert.ok(!events.some((e) => e.type === 'log' && e.log?.type === 'user_say'));
    assert.ok(!events.some((e) => e.type === 'awaiting_input'));
  });
});

test('a new session without openOnly still runs the task prompt', async () => {
  await withFakeAgent(async (manager, events) => {
    await manager.startTaskExecution(task('TASK-2'), undefined, { newSession: true, primary: true });
    await settle();

    const echo = events.find((e) => e.type === 'log' && e.log?.type === 'user_say');
    assert.strictEqual(echo?.type === 'log' ? echo.log?.text : undefined, 'do the thing');
  });
});

test('a stopped turn answering late leaves the turn that replaced it running', async () => {
  await withFakeAgent(async (manager, events) => {
    const first = task('TASK-3');
    const sessionId = await manager.startTaskExecution(first, 'one', { newSession: true, primary: true });
    await settle();
    await manager.cancelSessionTurn(first.id, sessionId);
    const before = events.length;
    await manager.startTaskExecution({ ...first, sessionId }, 'two', { sessionId });
    // Long enough for the cancelled prompt to answer, short of the new turn's end.
    await settle();

    assert.ok(manager.isSessionTurnInFlight(sessionId));
    // A status change here is what idled the session under the new turn.
    assert.ok(!events.slice(before).some((e) => e.type === 'status_change'));
  }, 'stream');
});

test('voiceMode keeps user_say log clean of injected voice instructions', async () => {
  await withFakeAgent(async (manager, events) => {
    await manager.startTaskExecution(task('TASK-VOICE'), 'Status update please', {
      newSession: true,
      primary: true,
      voiceMode: true,
      voiceContext: 'Hidden briefing context'
    });
    await settle();

    const echo = events.find((e) => e.type === 'log' && e.log?.type === 'user_say');
    assert.strictEqual(echo?.type === 'log' ? echo.log?.text : undefined, 'Status update please');
  });
});

test('a failing MCP rebind leaves the loaded session bound and still dispatches the turn', async () => {
  const prompted: string[] = [];
  const loadCalls: string[] = [];
  const transport = {
    request: (method: string, params: Record<string, unknown>) => {
      if (method === 'session/load') {
        const sid = String(params.sessionId);
        loadCalls.push(sid);
        return Promise.reject(new Error('Internal error: Internal service failure'));
      }
      if (method === 'session/prompt') {
        prompted.push(String(params.sessionId));
        return Promise.resolve({ stopReason: 'end_turn' });
      }
      return Promise.resolve({});
    },
    notify: () => {},
    respond: () => {}
  } as unknown as AcpTransport;

  const registry = new AcpSessionRegistry();
  const events: AcpEvent[] = [];
  const emit = (_taskId: string, ev: AcpEvent) => events.push(ev);
  const approvals = new ApprovalDesk({
    respond: () => {},
    emit,
    folderFor: () => undefined,
    knownToolCall: () => undefined
  });
  const transcript = new TranscriptStream(registry);
  const config = new SessionConfigurator(transport, registry, emit, () => {});
  const sessions = new SessionLifecycle(transport, registry, approvals, transcript, config, emit);
  const runner = new TurnRunner(transport, registry, config, sessions, emit);

  // Task 1 already has ses_1 loaded in /repo, then Task 2 overwrites boardMcpOwner for /repo.
  registry.setPrimary('TASK-1', 'ses_1');
  registry.bind('ses_1', 'TASK-1');
  registry.setConfigOptions('ses_1', []);
  registry.noteSessionMcp('ses_1', 'TASK-1', '/repo');
  registry.noteSessionMcp('ses_2', 'TASK-2', '/repo');

  const sid = await runner.start({ ...task('TASK-1'), sessionId: 'ses_1', cwd: '/repo' }, 'follow up');
  await new Promise((r) => setTimeout(r, 20));

  assert.strictEqual(sid, 'ses_1');
  assert.deepStrictEqual(loadCalls, ['ses_1']);
  assert.deepStrictEqual(prompted, ['ses_1'], 'prompt still ran despite failed MCP rebind');
  assert.strictEqual(registry.taskOf('ses_1'), 'TASK-1', 'session stayed bound');
  assert.strictEqual(registry.primaryOf('TASK-1'), 'ses_1', 'primary stayed intact');
  assert.ok(events.some((e) => e.type === 'status_change'));
  assert.ok(!events.some((e) => e.type === 'error'));
});
