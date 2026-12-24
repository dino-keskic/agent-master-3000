/**
 * What the VR view shows and what its buttons do: the stage kept up with the
 * board, the sheets drawn from it, and the board's own calls behind each press.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { api } from '../../api';
import { BoardColumn, BoardTask, PermissionAnswer } from '../../../shared/types';
import { isManagerTask } from '../../../shared/manager/identity';
import { CallState, captionOf, isPaused, lineMood } from '../../../shared/vr/call';
import { changeBlocks } from '../../../shared/vr/content';
import { ChangesState, Sheet, SheetAction, buildSheet } from '../../../shared/vr/sheets';
import { advanceStage, bringForward, createStage, endsTaskTalk, putAway } from '../../../shared/vr/stage';
import { VoiceConversation } from '../../voice/useVoiceConversation';

export interface VrCallOptions {
  tasks: BoardTask[];
  columns: BoardColumn[];
  openTaskId?: string;
  voice: VoiceConversation;
  applySnapshot: (task: BoardTask) => void;
  onOpenTask: (task: BoardTask) => void;
  onShowAll: () => void;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function useVrCall({ tasks, columns, openTaskId, voice, applySnapshot, onOpenTask, onShowAll }: VrCallOptions) {
  const openTask = tasks.find((task) => task.id === openTaskId && !isManagerTask(task));
  const [notice, setNotice] = useState<string>();
  const [changes, setChanges] = useState<Record<string, ChangesState>>({});
  const sending = useRef(new Set<string>());

  const lastEntry = voice.entries[voice.entries.length - 1];
  const call: CallState = {
    active: voice.active,
    phase: voice.phase,
    muted: voice.muted,
    error: voice.error,
    taskTitle: openTask?.title,
    lastEntry,
    notice
  };

  // Kept up during render: `advanceStage` returns the same stage when nothing
  // moved, which is what ends this.
  const input = { tasks, openTaskId: openTask?.id, paused: isPaused(call) };
  const [stored, setStage] = useState(() => createStage(input));
  const stage = advanceStage(stored, input);
  if (stage !== stored) setStage(stage);

  const sheets = useMemo(
    () => stage.sheets.map((id) => buildSheet(id, { tasks, columns, changes })).filter((sheet): sheet is Sheet => !!sheet),
    [stage.sheets, tasks, columns, changes]
  );

  const showChanges = useCallback(async (taskId: string) => {
    setStage((prev) => bringForward(prev, `changes:${taskId}`));
    setChanges((prev) => ({ ...prev, [taskId]: { status: 'loading' } }));
    let next: ChangesState;
    try {
      const { workspaces } = await api.getDiff(taskId, 'uncommitted');
      const clean = workspaces.every((workspace) => workspace.files.length === 0);
      const branch = clean ? (await api.getDiff(taskId, 'branch')).workspaces : [];
      next = { status: 'ready', blocks: changeBlocks(workspaces, branch) };
    } catch (e) {
      next = { status: 'error', message: messageOf(e) };
    }
    setChanges((prev) => ({ ...prev, [taskId]: next }));
  }, []);

  const answer = useCallback(
    async (taskId: string, reply: PermissionAnswer) => {
      // A second pinch while the first is on its way would answer the next request.
      if (sending.current.has(reply.requestId)) return;
      sending.current.add(reply.requestId);
      setNotice(undefined);
      try {
        applySnapshot(await api.respond(taskId, reply));
      } catch (e) {
        setNotice(`Your answer was not sent: ${messageOf(e)}`);
      } finally {
        sending.current.delete(reply.requestId);
      }
    },
    [applySnapshot]
  );

  const act = (action: SheetAction) => {
    setNotice(undefined);
    switch (action.type) {
      case 'open-task': {
        const task = tasks.find((candidate) => candidate.id === action.taskId);
        if (!task) return;
        if (task.id === openTask?.id) setStage((prev) => bringForward(prev, `task:${task.id}`));
        else onOpenTask(task);
        return;
      }
      case 'overview':
        setStage((prev) => bringForward(prev, 'overview'));
        onShowAll();
        return;
      case 'changes':
        void showChanges(action.taskId);
        return;
      case 'answer':
        void answer(action.taskId, action.answer);
        return;
      case 'close':
        setStage((prev) => putAway(prev, action.id));
        if (endsTaskTalk(action.id, openTask?.id)) onShowAll();
        return;
      case 'bring':
        setStage((prev) => bringForward(prev, action.id));
    }
  };

  return { sheets, caption: captionOf(call), mood: lineMood(call), act };
}
