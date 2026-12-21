import { Express, Request, Response } from 'express';
import { MANAGER_BRIEFING } from '../../shared/manager/briefing.js';
import { boardDigest, taskDetail } from '../../shared/manager/digest.js';
import { MANAGER_TASK_ID, MANAGER_TITLE } from '../../shared/manager/identity.js';
import { buildBoardOptions } from '../../shared/manager/options.js';
import { isArchived } from '../../shared/task/archive.js';
import { buildVoiceScreenContext } from '../../shared/voice/voicePrompt.js';
import { listWorktrees } from '../git/worktree.js';
import { IdParams, route } from '../http/app.js';
import { taskStore } from '../board/taskStore.js';
import { RouteContext } from './context.js';

function voiceScreenContextFrom(body: Record<string, unknown> | undefined): string {
  const focusedTaskId = typeof body?.focusedTaskId === 'string' ? body.focusedTaskId : undefined;
  const openTaskIds = Array.isArray(body?.openTaskIds)
    ? body.openTaskIds.filter((id): id is string => typeof id === 'string')
    : [];
  const settings = taskStore.getSettings();
  return buildVoiceScreenContext(taskStore.listLiveTasks(), settings.columns, focusedTaskId, openTaskIds);
}

/**
 * The manager: the one task that talks about all the others.
 *
 * `POST /api/manager` is what the header's button calls — it opens the manager
 * there is, or makes one and sends it its briefing. The two reads are what its
 * board tools (`server/mcp/`) are made of; what they mean is
 * `shared/manager/digest.ts`.
 */
export function registerManagerRoutes(app: Express, { publisher, orchestrator }: RouteContext): void {
  app.post('/api/manager', (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown> | undefined;
    const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
    const voiceMode = body?.voice === true;
    const screenContext = voiceMode ? voiceScreenContextFrom(body) : undefined;

    const existing = taskStore.getTask(MANAGER_TASK_ID);
    if (existing) {
      // Archived from its drawer, most likely; there is only ever one manager.
      const task = isArchived(existing) ? taskStore.restoreTask(MANAGER_TASK_ID) || existing : existing;
      if (prompt) {
        void orchestrator.start(task.id, prompt, { voiceMode, voiceContext: screenContext });
      }
      return res.json(publisher.updated(taskStore.getTask(task.id) || task));
    }

    if (voiceMode && prompt) {
      const task = taskStore.createTask({ id: MANAGER_TASK_ID, title: MANAGER_TITLE, prompt: MANAGER_BRIEFING });
      const voiceContext = [MANAGER_BRIEFING, screenContext].filter(Boolean).join('\n\n');
      void orchestrator.start(task.id, prompt, { voiceMode: true, voiceContext });
      return res.status(201).json(publisher.updated(taskStore.getTask(task.id) || task));
    }

    const initialPrompt = prompt
      ? `${MANAGER_BRIEFING}\n\nThe user just spoke to you: "${prompt}"\nAnswer their request directly and concisely.`
      : MANAGER_BRIEFING;
    const task = taskStore.createTask({ id: MANAGER_TASK_ID, title: MANAGER_TITLE, prompt: initialPrompt });
    void orchestrator.start(task.id, initialPrompt, { voiceMode, voiceContext: screenContext });
    res.status(201).json(publisher.updated(taskStore.getTask(task.id) || task));
  });

  app.get('/api/manager/overview', (_req: Request, res: Response) => {
    res.json(boardDigest(taskStore.listLiveTasks(), taskStore.getSettings().columns, Date.now()));
  });

  app.get('/api/manager/options', route(async (_req: Request, res: Response) => {
    const settings = taskStore.getSettings();
    const checkouts = new Map<string, { path: string; branch?: string }[]>();
    await Promise.all(
      settings.projects.map(async (project) => {
        const worktrees = await listWorktrees(project.path).catch(() => []);
        const entries = worktrees
          .filter((entry) => !entry.bare && !entry.prunable)
          .map((entry) => ({ path: entry.path, branch: entry.branch }));
        if (entries.length > 0) checkouts.set(project.id, entries);
      })
    );
    res.json(buildBoardOptions(settings, checkouts));
  }));

  app.get('/api/manager/tasks/:id', (req: Request<IdParams>, res: Response) => {
    const task = taskStore.getTask(req.params.id);
    if (!task || isArchived(task)) return res.status(404).json({ error: `No task ${req.params.id} on the board` });
    const turns = Number(req.query.turns);
    const limit = Number.isFinite(turns) && turns > 0 ? Math.min(Math.floor(turns), 30) : undefined;
    res.json({ ...taskDetail(task, taskStore.getSettings().columns, limit), now: Date.now() });
  });
}
