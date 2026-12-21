/**
 * The manager's board tools: reading every task, sending prompts, and
 * answering open question tool (`elicitation`) requests on the user's behalf.
 *
 * Like the task tools in `handler.ts`, each is an HTTP call back to the board,
 * so what the manager reads is what the board shows.
 */

import {
  QuestionValue,
  missingQuestionFields,
  questionAnswerContent
} from '../../shared/agent/questionForm.js';
import { deriveTaskTitle } from '../../shared/format.js';
import { BoardDigest, TaskDetail } from '../../shared/manager/digest.js';
import { isManagerTask } from '../../shared/manager/identity.js';
import {
  BoardOptions,
  findProjectByCwd,
  parsePermissionMode,
  renderBoardOptions,
  resolveColumnChoice,
  resolveProjectChoice
} from '../../shared/manager/options.js';
import { renderBoardDigest, renderTaskDetail } from '../../shared/manager/render.js';
import { PendingQuestion, PermissionAnswer, QuestionField, QuestionOption } from '../../shared/types.js';
import { BoardMcpContext, ToolResult, boardRequest, toolResult } from './request.js';
import { MANAGER_TOOLS } from './tools.js';

const MANAGER_TOOL_NAMES = new Set<string>(MANAGER_TOOLS.map((tool) => tool.name));

export function isManagerTool(name: string): boolean {
  return MANAGER_TOOL_NAMES.has(name);
}

/** More than this and the "recent" conversation is a transcript again. */
const MAX_TURNS = 30;

function trimmedString(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim() : '';
}

function taskIdOf(input: Record<string, unknown>): string {
  return typeof input.taskId === 'string' ? input.taskId.trim().toUpperCase() : '';
}

function matchChoiceValue(raw: string, options: QuestionOption[]): string | undefined {
  const needle = raw.trim().toLowerCase();
  const exact = options.find((opt) => opt.value === raw);
  if (exact) return exact.value;
  const byCase = options.find(
    (opt) => opt.value.toLowerCase() === needle || opt.label.trim().toLowerCase() === needle
  );
  return byCase?.value;
}

function coerceFieldValue(
  raw: unknown,
  field: QuestionField
): { ok: true; value: QuestionValue } | { ok: false; error: string } {
  if (field.type === 'boolean') {
    if (typeof raw === 'boolean') return { ok: true, value: raw };
    if (typeof raw === 'string') {
      const lower = raw.trim().toLowerCase();
      if (lower === 'true' || lower === 'yes') return { ok: true, value: true };
      if (lower === 'false' || lower === 'no') return { ok: true, value: false };
    }
    return { ok: false, error: `Field "${field.name}" expects a boolean (true or false).` };
  }

  if (field.options && field.options.length > 0) {
    if (field.type === 'array') {
      const items = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [];
      const resolved: string[] = [];
      for (const item of items) {
        if (typeof item !== 'string') continue;
        const matched = matchChoiceValue(item, field.options);
        if (!matched) {
          const valid = field.options.map((o) => o.value).join(', ');
          return { ok: false, error: `Unknown option "${item}" for "${field.name}". Valid values: ${valid}.` };
        }
        if (!resolved.includes(matched)) resolved.push(matched);
      }
      return { ok: true, value: resolved };
    }

    if (typeof raw === 'string') {
      const matched = matchChoiceValue(raw, field.options);
      if (matched !== undefined) return { ok: true, value: matched };
    }
    const valid = field.options.map((o) => `${o.value} (${o.label})`).join(', ');
    return { ok: false, error: `Invalid option for "${field.name}". Valid options: ${valid}.` };
  }

  if (field.type === 'number' || field.type === 'integer') {
    const num = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
    if (!Number.isFinite(num)) {
      return { ok: false, error: `Field "${field.name}" expects a number.` };
    }
    return { ok: true, value: field.type === 'integer' ? Math.trunc(num) : num };
  }

  if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') {
    return { ok: true, value: String(raw) };
  }
  return { ok: false, error: `Invalid value for field "${field.name}".` };
}

type QuestionPermissionAnswer = Extract<PermissionAnswer, { kind: 'question' }>;

function buildQuestionAnswer(
  question: PendingQuestion,
  input: Record<string, unknown>
): { ok: true; answer: QuestionPermissionAnswer } | { ok: false; error: string } {
  const rawAction = typeof input.action === 'string' ? input.action.trim().toLowerCase() : 'accept';
  if (rawAction === 'decline' || rawAction === 'cancel') {
    return { ok: true, answer: { kind: 'question', requestId: question.requestId, action: rawAction } };
  }
  if (rawAction !== 'accept') {
    return { ok: false, error: 'Pass `action`: "accept", "decline", or "cancel".' };
  }

  const rawAnswers =
    input.answers && typeof input.answers === 'object' && !Array.isArray(input.answers)
      ? (input.answers as Record<string, unknown>)
      : {};
  const values: Record<string, QuestionValue> = {};
  for (const field of question.fields) {
    if (field.default !== undefined) values[field.name] = field.default;
    if (rawAnswers[field.name] === undefined) continue;
    const coerced = coerceFieldValue(rawAnswers[field.name], field);
    if (!coerced.ok) return coerced;
    values[field.name] = coerced.value;
  }

  const missing = missingQuestionFields(question.fields, values);
  if (missing.length > 0) {
    return {
      ok: false,
      error: `Missing required answer(s): ${missing.map((f) => f.name).join(', ')}.`
    };
  }

  return {
    ok: true,
    answer: {
      kind: 'question',
      requestId: question.requestId,
      action: 'accept',
      content: questionAnswerContent(question.fields, values)
    }
  };
}

async function createTaskFromManager(input: Record<string, unknown>, ctx: BoardMcpContext): Promise<ToolResult> {
  const prompt = trimmedString(input.prompt);
  if (!prompt) return toolResult('Pass `prompt` — the instructions for the new task.', true);

  if (input.start !== undefined && typeof input.start !== 'boolean') {
    return toolResult('Pass `start` as a boolean (true or false).', true);
  }
  if (
    input.newWorktree !== undefined &&
    typeof input.newWorktree !== 'boolean' &&
    typeof input.newWorktree !== 'string'
  ) {
    return toolResult('Pass `newWorktree` as true, false, or a worktree/branch name string.', true);
  }

  const perm = parsePermissionMode(input.permissionMode);
  if (perm.error) return toolResult(perm.error, true);

  const explicitTitle = trimmedString(input.title);
  const title = explicitTitle || deriveTaskTitle(prompt) || prompt.slice(0, 60);

  const options = (await boardRequest(ctx, 'GET', '/api/manager/options')) as BoardOptions;
  const rawProject = trimmedString(input.project) || trimmedString(input.projectId);
  const explicitCwd = trimmedString(input.cwd);

  let resolvedProject = options.projects.find((p) => p.selected) ?? options.projects[0];
  if (rawProject) {
    const matched = resolveProjectChoice(options.projects, rawProject);
    if (matched.error) return toolResult(matched.error, true);
    resolvedProject = matched.project;
  } else if (explicitCwd) {
    resolvedProject = findProjectByCwd(options.projects, explicitCwd);
  }

  const rawColumn = trimmedString(input.column) || trimmedString(input.columnId);
  let targetColumn = options.columns.find((c) => c.isDefault) ?? options.columns[0];
  if (rawColumn) {
    const matched = resolveColumnChoice(options.columns, rawColumn);
    if (matched.error) return toolResult(matched.error, true);
    targetColumn = matched.column;
  }

  let cwd = explicitCwd || resolvedProject?.path || options.defaults.cwd || '';
  let worktreeBranch: string | undefined;
  const worktreeInput = typeof input.newWorktree === 'string' ? input.newWorktree.trim() : '';
  if (input.newWorktree === true || worktreeInput.length > 0) {
    if (!cwd) {
      return toolResult('Cannot create a git worktree because no project or cwd is configured.', true);
    }
    const createdWt = (await boardRequest(ctx, 'POST', '/api/worktrees', {
      cwd,
      name: worktreeInput || title
    })) as { path?: string; branch?: string } | undefined;
    if (!createdWt?.path) return toolResult('The board did not return a worktree path.', true);
    cwd = createdWt.path;
    worktreeBranch = createdWt.branch;
  }

  const payload: Record<string, unknown> = {
    title,
    prompt,
    description: prompt,
    originalPrompt: prompt
  };
  if (targetColumn?.id) payload.columnId = targetColumn.id;
  if (resolvedProject?.id) payload.projectId = resolvedProject.id;
  if (cwd) payload.cwd = cwd;
  const model = trimmedString(input.model);
  if (model) payload.model = model;
  const agent = trimmedString(input.agent);
  if (agent) payload.agent = agent;
  const thinkingLevel = trimmedString(input.thinkingLevel);
  if (thinkingLevel) payload.thinkingLevel = thinkingLevel;
  if (perm.mode) payload.permissionMode = perm.mode;

  const created = (await boardRequest(ctx, 'POST', '/api/tasks', payload)) as {
    id?: string;
    title?: string;
  };
  const createdId = created.id || '';
  if (!createdId) return toolResult('The board did not return a task id.', true);

  const columnLabel = targetColumn?.title || targetColumn?.id || 'board';
  const shouldStart = typeof input.start === 'boolean' ? input.start : targetColumn?.autoRun === true;
  let started = false;
  if (shouldStart) {
    try {
      await boardRequest(ctx, 'POST', `/api/tasks/${encodeURIComponent(createdId)}/run`, {});
      started = true;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      return toolResult(`Created ${createdId} "${created.title || title}" in "${columnLabel}", but starting it failed: ${reason}`, true);
    }
  }

  const details = [`Created ${createdId} "${created.title || title}" in "${columnLabel}"`];
  if (resolvedProject) details.push(`project ${resolvedProject.name}`);
  if (worktreeBranch) details.push(`worktree ${worktreeBranch} (${cwd})`);
  else if (cwd && !resolvedProject) details.push(`folder ${cwd}`);
  const status = started
    ? 'Started agent.'
    : 'Task is idle (pass `start: true` or call `start_task` to run it).';
  return toolResult(`${details.join(' · ')}. ${status}`);
}

async function moveTaskFromManager(
  taskId: string,
  input: Record<string, unknown>,
  ctx: BoardMcpContext
): Promise<ToolResult> {
  const rawColumn = trimmedString(input.column) || trimmedString(input.columnId);
  if (!rawColumn) return toolResult('Pass `column` — a column title or id from `board_options`.', true);

  const options = (await boardRequest(ctx, 'GET', '/api/manager/options')) as BoardOptions;
  const resolved = resolveColumnChoice(options.columns, rawColumn);
  if (resolved.error || !resolved.column) return toolResult(resolved.error || 'Unknown column.', true);

  const moved = (await boardRequest(ctx, 'POST', `/api/tasks/${encodeURIComponent(taskId)}/move`, {
    columnId: resolved.column.id
  })) as { runState?: string };
  const suffix = moved.runState === 'running' ? ' (agent started).' : '.';
  return toolResult(`Moved ${taskId} to "${resolved.column.title}"${suffix}`);
}

export async function handleManagerTool(
  name: string,
  input: Record<string, unknown>,
  ctx: BoardMcpContext
): Promise<ToolResult> {
  try {
    if (name === 'board_overview') {
      const digest = (await boardRequest(ctx, 'GET', '/api/manager/overview')) as BoardDigest;
      return toolResult(renderBoardDigest(digest));
    }

    if (name === 'board_options') {
      const options = (await boardRequest(ctx, 'GET', '/api/manager/options')) as BoardOptions;
      return toolResult(renderBoardOptions(options));
    }

    if (name === 'create_task') {
      return await createTaskFromManager(input, ctx);
    }

    const taskId = taskIdOf(input);
    if (!taskId) return toolResult('Pass `taskId` — an id from board_overview.', true);
    if (isManagerTask(taskId)) return toolResult('That is your own task; pick one from board_overview.', true);

    if (name === 'task_detail') {
      const turns = typeof input.turns === 'number' && input.turns > 0 ? Math.min(Math.floor(input.turns), MAX_TURNS) : 8;
      const detail = (await boardRequest(
        ctx,
        'GET',
        `/api/manager/tasks/${encodeURIComponent(taskId)}?turns=${turns}`
      )) as TaskDetail & { now: number };
      return toolResult(renderTaskDetail(detail, detail.now));
    }

    if (name === 'start_task') {
      const prompt = trimmedString(input.prompt);
      await boardRequest(
        ctx,
        'POST',
        `/api/tasks/${encodeURIComponent(taskId)}/run`,
        prompt ? { prompt } : {}
      );
      return toolResult(`Started ${taskId}.`);
    }

    if (name === 'move_task') {
      return await moveTaskFromManager(taskId, input, ctx);
    }

    if (name === 'prompt_task') {
      const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
      if (!prompt) return toolResult('Pass `prompt` — the message for that task.', true);
      const task = (await boardRequest(ctx, 'POST', `/api/tasks/${encodeURIComponent(taskId)}/prompt`, { prompt })) as {
        runState?: string;
        queued?: unknown[];
      };
      const queued = task.queued?.length ? ` It is queued behind the running turn (${task.queued.length} waiting).` : '';
      return toolResult(`Sent to ${taskId}.${queued}`);
    }

    if (name === 'answer_question') {
      const detail = (await boardRequest(
        ctx,
        'GET',
        `/api/manager/tasks/${encodeURIComponent(taskId)}?turns=1`
      )) as TaskDetail & { now: number };
      const q = detail.digest.question;
      if (!q) {
        if (detail.digest.attention === 'needs-you') {
          return toolResult(
            `${taskId} is blocked on a permission approval, not a question — ask the user to say allow or deny.`,
            true
          );
        }
        return toolResult(`${taskId} is not waiting on a question right now.`, true);
      }

      const built = buildQuestionAnswer(q, input);
      if (!built.ok) return toolResult(built.error, true);

      await boardRequest(ctx, 'POST', `/api/tasks/${encodeURIComponent(taskId)}/respond`, built.answer);
      const outcomeLabel =
        built.answer.action === 'accept' ? 'Answered' : built.answer.action === 'decline' ? 'Declined' : 'Cancelled';
      return toolResult(`${outcomeLabel} ${taskId}'s question. The task has resumed.`);
    }

    return toolResult(`Unknown tool: ${name}`, true);
  } catch (e) {
    return toolResult(e instanceof Error ? e.message : String(e), true);
  }
}
