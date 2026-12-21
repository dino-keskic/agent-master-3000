import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBoardOptions,
  findProjectByCwd,
  parsePermissionMode,
  renderBoardOptions,
  resolveColumnChoice,
  resolveProjectChoice
} from '../../../shared/manager/options.js';
import { GlobalSettings } from '../../../shared/types.js';

const settings: GlobalSettings = {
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
  columns: [
    { id: 'backlog', title: 'Backlog', prompt: '', autoRun: false },
    { id: 'execute', title: 'In Progress', prompt: 'Do {{prompt}}', autoRun: true },
    { id: 'review', title: 'Review', prompt: '', autoRun: false }
  ]
};

test('buildBoardOptions and renderBoardOptions summarize columns, projects, checkouts, and defaults', () => {
  const checkouts = new Map([
    ['proj-2', [{ path: '/repos/api-core', branch: 'main' }, { path: '/repos/api-core.worktrees/jwt', branch: 'fix/jwt' }]]
  ]);
  const options = buildBoardOptions(settings, checkouts);

  assert.equal(options.columns[0]?.isDefault, true);
  assert.equal(options.columns[1]?.autoRun, true);
  assert.equal(options.projects[1]?.selected, true);
  assert.equal(options.projects[1]?.checkouts?.length, 2);
  assert.equal(options.defaults.projectId, 'proj-2');
  assert.equal(options.defaults.columnId, 'backlog');

  const rendered = renderBoardOptions(options);
  assert.match(rendered, /## Columns/);
  assert.match(rendered, /Backlog \(id: backlog; default, idle on arrival\)/);
  assert.match(rendered, /In Progress \(id: execute; auto-starts agent\)/);
  assert.match(rendered, /API Core \(id: proj-2\) \[selected default\] — \/repos\/api-core/);
  assert.match(rendered, /checkout: \/repos\/api-core\.worktrees\/jwt \[fix\/jwt\]/);
  assert.match(rendered, /create_task/);
});

test('resolveProjectChoice matches id, normalized path, name, basename, substring, and rejects ambiguous/unknown', () => {
  const { projects } = buildBoardOptions(settings);

  assert.equal(resolveProjectChoice(projects, 'proj-1').project?.id, 'proj-1');
  assert.equal(resolveProjectChoice(projects, '/repos/web-app/').project?.id, 'proj-1');
  assert.equal(resolveProjectChoice(projects, 'web app').project?.id, 'proj-1');
  assert.equal(resolveProjectChoice(projects, 'web-app').project?.id, 'proj-1');
  assert.equal(resolveProjectChoice(projects, 'Gateway').project?.id, 'proj-3');

  const ambiguous = resolveProjectChoice(projects, 'API');
  assert.match(ambiguous.error || '', /ambiguous/i);

  const missing = resolveProjectChoice(projects, 'mobile');
  assert.match(missing.error || '', /Unknown project "mobile"/);
  assert.match(missing.error || '', /Web App \(proj-1\)/);
});

test('findProjectByCwd resolves project root, sibling worktrees, and checked-out folders', () => {
  const checkouts = new Map([
    ['proj-2', [{ path: '/tmp/custom-checkout', branch: 'feat' }]]
  ]);
  const { projects } = buildBoardOptions(settings, checkouts);

  assert.equal(findProjectByCwd(projects, '/repos/web-app/packages/ui')?.id, 'proj-1');
  assert.equal(findProjectByCwd(projects, '/repos/api-core.worktrees/hotfix')?.id, 'proj-2');
  assert.equal(findProjectByCwd(projects, '/tmp/custom-checkout')?.id, 'proj-2');
  assert.equal(findProjectByCwd(projects, '/repos/other'), undefined);
});

test('resolveColumnChoice and parsePermissionMode validate inputs clearly', () => {
  const { columns } = buildBoardOptions(settings);

  assert.equal(resolveColumnChoice(columns, 'execute').column?.id, 'execute');
  assert.equal(resolveColumnChoice(columns, 'in progress').column?.id, 'execute');
  assert.equal(resolveColumnChoice(columns, 'prog').column?.id, 'execute');
  assert.match(resolveColumnChoice(columns, 'done').error || '', /Unknown column "done"/);

  assert.deepEqual(parsePermissionMode(undefined), {});
  assert.deepEqual(parsePermissionMode('AUTO'), { mode: 'auto' });
  assert.deepEqual(parsePermissionMode('review-writes'), { mode: 'review-writes' });
  assert.match(parsePermissionMode('yolo').error || '', /Unknown permissionMode/);
});
