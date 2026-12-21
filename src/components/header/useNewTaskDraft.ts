import { useMemo, useState } from 'react';
import { BoardTask, GlobalSettings, ProjectFolder, PromptImage } from '../../../shared/types';
import { imageCountLabel } from '../../../shared/composer/promptImages';
import { deriveTaskTitle } from '../../../shared/format';
import { pullRequestIn, ticketInText } from '../../../shared/task/links';
import { notifySuccess, reportError } from '../../app/notify';
import { WorktreeTarget, useWorktreeTarget } from './useWorktreeTarget';

/**
 * The task being typed in the new-task sheet, up to the moment it lands on the board.
 *
 * It carries the board's defaults — model, agent, thinking level, permission
 * mode — because a task created here has no column of its own to read them
 * from yet.
 */

export interface NewTaskDraft {
  prompt: string;
  setPrompt: (text: string) => void;
  isSubmitting: boolean;
  /** Where it will run, and the picker's state for it. */
  worktree: WorktreeTarget;
  project?: ProjectFolder;
  /** True when the first column starts the agent on arrival. */
  runsOnCreate: boolean;
  firstColumnTitle?: string;
  /**
   * Create the task. `composed` is the prompt the composer built — what was
   * typed plus any ticket blocks it fetched. The card's title and description
   * stay with the typed text; only the turn itself carries the attached context.
   * `images` ride along with the task's first turn. Resolves true once the
   * task exists, so the sheet knows it can close.
   */
  submit: (composed: string, images?: PromptImage[]) => Promise<boolean>;
  /**
   * Create a task from a line of text typed somewhere else — the command
   * palette — with the same defaults and the same target as the sheet's own.
   * What is being typed in the sheet is left alone.
   */
  create: (text: string) => Promise<void>;
}

function relatedWorktreeCwds(
  tasks: BoardTask[],
  ticketRef: string | undefined,
  pr: { repo: string; number: number } | undefined
): string[] {
  if (!ticketRef && !pr) return [];
  const wantedTicket = ticketRef?.toLowerCase();
  const wantedPr = pr ? `${pr.repo.toLowerCase()}#${pr.number}` : undefined;
  const cwds: string[] = [];
  for (const task of tasks) {
    if (!task.cwd) continue;
    const matches = (task.links || []).some((link) => {
      const ref = link.ref?.toLowerCase();
      if (!ref) return false;
      return (wantedTicket && ref === wantedTicket) || (wantedPr && ref === wantedPr);
    });
    if (matches) cwds.push(task.cwd);
  }
  return cwds;
}

export function useNewTaskDraft(
  settings: GlobalSettings,
  projects: ProjectFolder[],
  tasks: BoardTask[],
  onCreateTask: (taskInput: Partial<BoardTask>, startImmediately?: boolean) => Promise<void>
): NewTaskDraft {
  const [prompt, setPrompt] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const project = projects.find(p => p.id === settings.selectedProjectId) || projects[0];
  const ticket = useMemo(() => ticketInText(prompt), [prompt]);
  const pullRequest = useMemo(() => pullRequestIn(undefined, prompt), [prompt]);
  const relatedCwds = useMemo(
    () => relatedWorktreeCwds(tasks, ticket?.ref, pullRequest),
    [tasks, ticket?.ref, pullRequest]
  );
  const worktree = useWorktreeTarget(project?.path, settings.defaultCwd, undefined, {
    ticket,
    pullRequest,
    relatedCwds
  });

  // A new task lands in the first column, so that column's autoRun — not a
  // separate composer toggle — decides whether the agent starts right away.
  const firstColumn = settings.columns[0];
  const runsOnCreate = firstColumn?.autoRun === true;

  const createFrom = async (
    text: string,
    composed: string,
    images?: PromptImage[],
    resolveOpts?: { forceReuseForTicket?: boolean }
  ) => {
    const turn = composed.trim() || text;
    // A card dropped as a picture with nothing typed still needs a name.
    const derivedTitle = deriveTaskTitle(text) || imageCountLabel(images || []);
    const { cwd, worktreeName, existing } = await worktree.resolveCwd(text, undefined, resolveOpts);

    await onCreateTask(
      {
        title: derivedTitle,
        prompt: turn,
        description: text,
        // Keeps `{{prompt}}` exact even after columns stack their templates.
        originalPrompt: turn,
        model: settings.defaultModel,
        agent: settings.defaultAgent,
        thinkingLevel: settings.defaultThinkingLevel,
        permissionMode: settings.defaultPermissionMode,
        cwd,
        projectId: project?.id,
        columnId: firstColumn?.id,
        promptImages: images?.length ? images : undefined
      },
      runsOnCreate
    );

    notifySuccess(
      runsOnCreate ? 'Agent dispatched' : 'Queued',
      worktreeName
        ? `"${derivedTitle}" in ${existing ? 'existing ' : ''}worktree ${worktreeName}`
        : `"${derivedTitle}"`
    );
  };

  return {
    prompt,
    setPrompt,
    isSubmitting,
    worktree,
    project,
    runsOnCreate,
    firstColumnTitle: firstColumn?.title,

    async submit(composed, images) {
      if ((!prompt.trim() && !images?.length) || isSubmitting) return false;

      setIsSubmitting(true);
      try {
        await createFrom(prompt.trim(), composed, images);
        setPrompt('');
        return true;
      } catch (err) {
        reportError('Could not create task', err);
        return false;
      } finally {
        setIsSubmitting(false);
      }
    },

    async create(text) {
      const typed = text.trim();
      if (!typed || isSubmitting) return;

      setIsSubmitting(true);
      try {
        await createFrom(typed, typed, undefined, { forceReuseForTicket: true });
      } catch (err) {
        reportError('Could not create task', err);
      } finally {
        setIsSubmitting(false);
      }
    }
  };
}
