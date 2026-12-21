import test from 'node:test';
import assert from 'node:assert';
import { handleBoardTool } from '../../../server/mcp/handler.js';
import { BOARD_MANAGER_MCP_NAME, BOARD_MCP_NAME, BOARD_MCP_TOOLS, MANAGER_TOOLS, boardMcpName, toolsFor } from '../../../server/mcp/tools.js';
import { boardDigest, taskDetail } from '../../../shared/manager/digest.js';
import { MANAGER_TASK_ID } from '../../../shared/manager/identity.js';
import { buildBoardOptions } from '../../../shared/manager/options.js';
import { BoardColumn, GlobalSettings, PendingQuestion } from '../../../shared/types.js';
import { question, task } from '../../fixtures/boardTasks.js';

const columns = [
  { id: 'backlog', title: 'Backlog', prompt: '', autoRun: false },
  { id: 'execute', title: 'In progress', prompt: '', autoRun: true }
] as BoardColumn[];

const boardSettings: GlobalSettings = {
  defaultModel: 'anthropic/claude-sonnet-4',
  defaultAgent: 'build',
  defaultThinkingLevel: 'high',
  defaultPermissionMode: 'review-writes',
  defaultCwd: '/repos/api-core',
  selectedProjectId: 'proj-2',
  projects: [
    { id: 'proj-1', name: 'Web App', path: '/repos/web-app', createdAt: 1 },
    { id: 'proj-2', name: 'API Core', path: '/repos/api-core', createdAt: 2 },
    { id: 'proj-3', name: 'API Gateway', path: '/repos/api-gateway', createdAt: 3 }
  ],
  columns
};

const deployQuestion: PendingQuestion = {
  type: 'question',
  requestId: 'q-deploy',
  askedAt: 10,
  message: 'Where should I deploy?',
  mode: 'form',
  fields: [
    {
      name: 'environment',
      type: 'string',
      title: 'Environment',
      required: true,
      options: [
        { value: 'staging', label: 'Staging' },
        { value: 'production', label: 'Production' }
      ]
    },
    { name: 'confirm', type: 'boolean', title: 'Confirm?', required: true }
  ]
};

function fakeBoard(taskId = MANAGER_TASK_ID, pending: PendingQuestion | null = question) {
  const calls: { method: string; url: string; body?: Record<string, unknown> }[] = [];
  const fetchFn: typeof fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method || 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body });
    if (url.endsWith('/api/manager/overview')) {
      const digest = boardDigest([task({ id: 'TASK-7', title: 'Login', pendingRequest: pending ?? undefined })], columns, 0);
      return new Response(JSON.stringify(digest), { status: 200 });
    }
    if (url.endsWith('/api/manager/options')) {
      const checkouts = new Map([['proj-2', [{ path: '/repos/api-core', branch: 'main' }]]]);
      return new Response(JSON.stringify(buildBoardOptions(boardSettings, checkouts)), { status: 200 });
    }
    if (method === 'POST' && url.endsWith('/api/worktrees')) {
      return new Response(
        JSON.stringify({ path: `${body.cwd}.worktrees/feat`, branch: 'feat/manager-task' }),
        { status: 201 }
      );
    }
    if (method === 'POST' && url.endsWith('/api/tasks')) {
      return new Response(JSON.stringify(task({ id: 'TASK-42', ...body })), { status: 201 });
    }
    if (method === 'POST' && /\/api\/tasks\/TASK-\d+\/run$/.test(url)) {
      const id = url.split('/').slice(-2, -1)[0]!;
      return new Response(JSON.stringify(task({ id, runState: 'running' })), { status: 200 });
    }
    if (method === 'POST' && /\/api\/tasks\/TASK-\d+\/move$/.test(url)) {
      const id = url.split('/').slice(-2, -1)[0]!;
      const colId = String(body?.columnId || 'backlog');
      return new Response(
        JSON.stringify(task({ id, columnId: colId, runState: colId === 'execute' ? 'running' : 'idle' })),
        { status: 200 }
      );
    }
    if (url.includes('/api/manager/tasks/TASK-7')) {
      return new Response(
        JSON.stringify({ ...taskDetail(task({ id: 'TASK-7', pendingRequest: pending ?? undefined }), columns), now: 0 }),
        { status: 200 }
      );
    }
    if (method === 'POST' && url.endsWith('/api/tasks/TASK-7/prompt')) {
      return new Response(
        JSON.stringify(task({ id: 'TASK-7', queued: [{ id: 'q', prompt: body.prompt, queuedAt: 0 }] })),
        { status: 200 }
      );
    }
    if (method === 'POST' && url.endsWith('/api/tasks/TASK-7/respond')) {
      return new Response(JSON.stringify(task({ id: 'TASK-7', runState: 'running' })), { status: 200 });
    }
    return new Response(JSON.stringify({ error: `No task at ${url}` }), { status: 404 });
  };
  return { calls, ctx: { boardUrl: 'http://127.0.0.1:3002', taskId, fetchFn } };
}

function text(result: { content: { text: string }[] }): string {
  return result.content.map((item) => item.text).join('');
}

test('only the manager is offered the manager tools on its dedicated MCP server name', () => {
  assert.strictEqual(toolsFor(MANAGER_TASK_ID), MANAGER_TOOLS);
  assert.strictEqual(toolsFor('TASK-1'), BOARD_MCP_TOOLS);
  assert.strictEqual(boardMcpName(MANAGER_TASK_ID), BOARD_MANAGER_MCP_NAME);
  assert.strictEqual(boardMcpName('TASK-1'), BOARD_MCP_NAME);
});

test('an ordinary task cannot call a manager tool', async () => {
  const { calls, ctx } = fakeBoard('TASK-1');
  const result = await handleBoardTool('prompt_task', { taskId: 'TASK-7', prompt: 'go' }, ctx);
  assert.equal(result.isError, true);
  assert.equal(calls.length, 0);
});

test('board_overview renders the digest including question fields', async () => {
  const { ctx } = fakeBoard(MANAGER_TASK_ID, deployQuestion);
  const result = await handleBoardTool('board_overview', {}, ctx);
  assert.notEqual(result.isError, true);
  assert.match(text(result), /## Blocked on the user\n- TASK-7 "Login"/);
  assert.match(text(result), /question fields: environment \(string, required\)/);
});

test('task_detail takes a lower-case id and caps the turns it asks for', async () => {
  const { calls, ctx } = fakeBoard();
  const result = await handleBoardTool('task_detail', { taskId: 'task-7', turns: 500 }, ctx);
  assert.match(text(result), /## Original request/);
  assert.match(calls[0]?.url ?? '', /\/api\/manager\/tasks\/TASK-7\?turns=30$/);
});

test('prompt_task sends the message and says when it was queued', async () => {
  const { calls, ctx } = fakeBoard();
  const result = await handleBoardTool('prompt_task', { taskId: 'TASK-7', prompt: ' run the tests ' }, ctx);
  assert.deepStrictEqual(calls[0]?.body, { prompt: 'run the tests' });
  assert.match(text(result), /^Sent to TASK-7\. It is queued/);
});

test('answer_question submits normalized question answers directly via respond endpoint', async () => {
  const { calls, ctx } = fakeBoard(MANAGER_TASK_ID, deployQuestion);
  const result = await handleBoardTool(
    'answer_question',
    { taskId: 'task-7', action: 'accept', answers: { environment: 'Staging', confirm: 'yes' } },
    ctx
  );
  assert.notEqual(result.isError, true);
  assert.match(text(result), /^Answered TASK-7's question/);
  assert.deepStrictEqual(calls[1]?.body, {
    kind: 'question',
    requestId: 'q-deploy',
    action: 'accept',
    content: { environment: 'staging', confirm: true }
  });
});

test('answer_question supports decline and rejects missing required fields or unblocked tasks', async () => {
  const { calls, ctx } = fakeBoard(MANAGER_TASK_ID, deployQuestion);
  const missing = await handleBoardTool(
    'answer_question',
    { taskId: 'TASK-7', answers: { environment: 'staging' } },
    ctx
  );
  assert.equal(missing.isError, true);
  assert.match(text(missing), /Missing required answer\(s\): confirm/);
  assert.equal(calls.length, 1);

  const declined = await handleBoardTool('answer_question', { taskId: 'TASK-7', action: 'decline' }, ctx);
  assert.notEqual(declined.isError, true);
  assert.deepStrictEqual(calls[2]?.body, {
    kind: 'question',
    requestId: 'q-deploy',
    action: 'decline'
  });

  const idleBoard = fakeBoard(MANAGER_TASK_ID, null);
  const notBlocked = await handleBoardTool('answer_question', { taskId: 'TASK-7' }, idleBoard.ctx);
  assert.equal(notBlocked.isError, true);
  assert.match(text(notBlocked), /not waiting on a question/);
});

test('the manager cannot prompt itself, and a missing task is an error', async () => {
  const { calls, ctx } = fakeBoard();
  const self = await handleBoardTool('prompt_task', { taskId: 'manager', prompt: 'hi' }, ctx);
  assert.equal(self.isError, true);
  assert.equal(calls.length, 0);

  const missing = await handleBoardTool('task_detail', { taskId: 'TASK-99' }, ctx);
  assert.equal(missing.isError, true);
});

test('the manager can call present_visual and dismiss_visual', async () => {
  const calls: { method: string; url: string; body?: Record<string, unknown> }[] = [];
  const fetchFn: typeof fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method || 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body });
    if (method === 'POST' && url.endsWith('/api/vr/visuals')) {
      return new Response(JSON.stringify({ visual: { id: 'mgr-1', kind: 'chart', title: 'Spend' } }), { status: 201 });
    }
    if (method === 'DELETE' && url.endsWith('/api/vr/visuals/mgr-1')) {
      return new Response(JSON.stringify({ ok: true, id: 'mgr-1' }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: 'unexpected' }), { status: 500 });
  };
  const ctx = { boardUrl: 'http://127.0.0.1:3002', taskId: MANAGER_TASK_ID, fetchFn };
  const presented = await handleBoardTool(
    'present_visual',
    { kind: 'chart', title: 'Spend', chart: { series: [{ label: 'Today', value: 4.2 }] } },
    ctx
  );
  assert.notEqual(presented.isError, true);
  assert.strictEqual(calls[0]?.body?.taskId, MANAGER_TASK_ID);
  const dismissed = await handleBoardTool('dismiss_visual', { id: 'mgr-1' }, ctx);
  assert.notEqual(dismissed.isError, true);
});

test('board_options lists columns, projects, checkouts, and defaults', async () => {
  const { ctx } = fakeBoard();
  const result = await handleBoardTool('board_options', {}, ctx);
  assert.notEqual(result.isError, true);
  assert.match(text(result), /Backlog \(id: backlog; default, idle on arrival\)/);
  assert.match(text(result), /In progress \(id: execute; auto-starts agent\)/);
  assert.match(text(result), /Web App \(id: proj-1\) — \/repos\/web-app/);
  assert.match(text(result), /API Core \(id: proj-2\) \[selected default\] — \/repos\/api-core/);
});

test('create_task resolves project, derives title, respects start / column autoRun, and cuts worktrees', async () => {
  const { calls, ctx } = fakeBoard();

  // Idle task in Backlog for Web App
  const idle = await handleBoardTool(
    'create_task',
    { prompt: 'Fix the header spacing across mobile viewports', project: 'Web App' },
    ctx
  );
  assert.notEqual(idle.isError, true);
  assert.match(text(idle), /Created TASK-42 "Fix the header spacing across mobile viewports" in "Backlog" · project Web App/);
  assert.match(text(idle), /idle/i);
  assert.equal(calls.length, 2);
  assert.deepStrictEqual(calls[1]?.body, {
    title: 'Fix the header spacing across mobile viewports',
    prompt: 'Fix the header spacing across mobile viewports',
    description: 'Fix the header spacing across mobile viewports',
    originalPrompt: 'Fix the header spacing across mobile viewports',
    columnId: 'backlog',
    projectId: 'proj-1',
    cwd: '/repos/web-app'
  });

  // Auto-started with worktree when start: true
  const started = await handleBoardTool(
    'create_task',
    {
      title: 'Auth fix',
      prompt: 'Fix JWT validation',
      project: 'Web App',
      newWorktree: 'fix/jwt',
      start: true,
      permissionMode: 'auto'
    },
    ctx
  );
  assert.notEqual(started.isError, true);
  assert.match(text(started), /worktree feat\/manager-task/);
  assert.match(text(started), /Started agent/);
  assert.equal(calls[3]?.url.endsWith('/api/worktrees'), true);
  assert.deepStrictEqual(calls[3]?.body, { cwd: '/repos/web-app', name: 'fix/jwt' });
  assert.equal(calls[4]?.body?.cwd, '/repos/web-app.worktrees/feat');
  assert.equal(calls[4]?.body?.permissionMode, 'auto');
  assert.equal(calls[5]?.url.endsWith('/api/tasks/TASK-42/run'), true);

  // Column autoRun starts automatically when `start` is omitted
  const autoCol = await handleBoardTool(
    'create_task',
    { prompt: 'Run regression tests', column: 'In progress' },
    ctx
  );
  assert.notEqual(autoCol.isError, true);
  assert.match(text(autoCol), /Started agent/);
  assert.equal(calls[8]?.url.endsWith('/api/tasks/TASK-42/run'), true);
});

test('create_task validates prompt, project, column, and permissionMode before creating', async () => {
  const { calls, ctx } = fakeBoard();

  assert.equal((await handleBoardTool('create_task', { prompt: '   ' }, ctx)).isError, true);
  assert.equal((await handleBoardTool('create_task', { prompt: 'Work', permissionMode: 'bad' }, ctx)).isError, true);
  assert.equal((await handleBoardTool('create_task', { prompt: 'Work', project: 'API' }, ctx)).isError, true);
  assert.equal((await handleBoardTool('create_task', { prompt: 'Work', project: 'Nope' }, ctx)).isError, true);
  assert.equal((await handleBoardTool('create_task', { prompt: 'Work', column: 'Missing' }, ctx)).isError, true);

  assert.equal(calls.some((c) => c.method === 'POST'), false);
});

test('start_task and move_task dispatch runs/moves and reject ordinary tasks or MANAGER', async () => {
  const { calls, ctx } = fakeBoard();

  const started = await handleBoardTool('start_task', { taskId: 'task-7', prompt: 'Start now' }, ctx);
  assert.notEqual(started.isError, true);
  assert.match(text(started), /^Started TASK-7\./);
  assert.deepStrictEqual(calls[0]?.body, { prompt: 'Start now' });

  const moved = await handleBoardTool('move_task', { taskId: 'TASK-7', column: 'In progress' }, ctx);
  assert.notEqual(moved.isError, true);
  assert.match(text(moved), /^Moved TASK-7 to "In progress" \(agent started\)\./);
  assert.deepStrictEqual(calls[2]?.body, { columnId: 'execute' });

  const selfMove = await handleBoardTool('move_task', { taskId: 'MANAGER', column: 'Backlog' }, ctx);
  assert.equal(selfMove.isError, true);

  const workerCreate = await handleBoardTool('create_task', { prompt: 'Sneaky' }, fakeBoard('TASK-1').ctx);
  assert.equal(workerCreate.isError, true);
});
