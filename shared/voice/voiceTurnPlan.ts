/**
 * Pure turn-routing planner for full-duplex Voice Mode.
 *
 * Inspects a transcribed spoken utterance against noise/filler guards, board state,
 * pending permissions/questions, recent spoken announcements, and barge-in status
 * so multi-turn conversational behavior is deterministic and unit-testable.
 */

import { pendingRequestOf } from '../manager/digest.js';
import { BoardTask } from '../types.js';
import { VoiceScope, matchVoiceIntent, pickPermissionOptionId } from './voiceIntents.js';
import { SpokenUtterance, isLikelyTtsEcho } from './voiceEcho.js';
import { isNonCommandUtterance, stripNonSpeechAnnotations } from './voiceNoise.js';
import {
  QuestionDraft,
  SpokenQuestionOutcome,
  looksLikeDirectQuestionReply,
  resolveSpokenQuestionAnswer
} from './voiceQuestion.js';

const QUESTION_RECENCY_MS = 35_000;

export type PlannedVoiceTurn =
  | { kind: 'ignore' }
  | { kind: 'end_voice' }
  | { kind: 'stop_task'; taskId: string; taskTitle: string; spoken: string }
  | { kind: 'answer_permission'; taskId: string; taskTitle: string; requestId: string; optionId: string; spoken: string }
  | { kind: 'answer_question'; taskId: string; taskTitle: string; requestId: string; outcome: SpokenQuestionOutcome }
  | { kind: 'send_prompt'; taskId?: string; prompt: string; interruptFirst: boolean; createManager: boolean };

export interface PlanVoiceTurnInput {
  transcript: string;
  scope: VoiceScope;
  targetTask?: BoardTask;
  /** Worker task currently open on screen, even when Voice scope is `manager`. */
  focusedTask?: BoardTask;
  tasks: readonly BoardTask[];
  lastQuestionTaskId?: string;
  lastQuestionAt?: number;
  questionDrafts: ReadonlyMap<string, QuestionDraft>;
  recentSpoken?: readonly SpokenUtterance[];
  nearTts?: boolean;
  bargedIn: boolean;
  now: number;
}

function findBlockedTask(
  kind: 'permission' | 'question',
  targetTask: BoardTask | undefined,
  tasks: readonly BoardTask[],
  preferredTaskId?: string,
  focusedTask?: BoardTask
): BoardTask | undefined {
  if (targetTask && pendingRequestOf(targetTask)?.type === kind) {
    return targetTask;
  }
  if (preferredTaskId) {
    const preferred = tasks.find((t) => t.id === preferredTaskId);
    if (preferred && pendingRequestOf(preferred)?.type === kind) return preferred;
  }
  if (focusedTask && pendingRequestOf(focusedTask)?.type === kind) {
    return focusedTask;
  }
  return tasks.find((t) => pendingRequestOf(t)?.type === kind);
}

/** Chooses the exact action a spoken utterance should trigger next. */
export function planVoiceTurn(input: PlanVoiceTurnInput): PlannedVoiceTurn {
  const text = stripNonSpeechAnnotations(input.transcript);
  if (!text) return { kind: 'ignore' };

  const target = input.targetTask;
  const targetPending = target ? pendingRequestOf(target) : undefined;
  const isTargetRunning = target?.runState === 'running';
  const blockedPermTask = findBlockedTask('permission', target, input.tasks, undefined, input.focusedTask);
  const blockedPermReq = blockedPermTask ? pendingRequestOf(blockedPermTask) : undefined;

  const intent = matchVoiceIntent(text, {
    hasPendingPermission: blockedPermReq?.type === 'permission',
    isTargetRunning
  });

  if (intent?.type === 'end_voice') {
    return { kind: 'end_voice' };
  }

  if (intent?.type === 'stop' && target) {
    return {
      kind: 'stop_task',
      taskId: target.id,
      taskTitle: target.title || target.id,
      spoken: 'Stopped.'
    };
  }

  if (intent?.type === 'permission' && blockedPermTask && blockedPermReq?.type === 'permission') {
    const optionId = pickPermissionOptionId(blockedPermReq, intent.approve, intent.always);
    if (optionId) {
      return {
        kind: 'answer_permission',
        taskId: blockedPermTask.id,
        taskTitle: blockedPermTask.title || blockedPermTask.id,
        requestId: blockedPermReq.requestId,
        optionId,
        spoken: intent.approve ? 'Allowed.' : 'Denied.'
      };
    }
  }

  // Filter pure coughs, fillers, and STT noise hallucinations before touching any
  // open question prompt or forwarding to the agent.
  if (isNonCommandUtterance(text, { awaitingDirectReply: true, isTargetRunning })) {
    return { kind: 'ignore' };
  }

  // If the active target itself is suspended on an ACP question tool call,
  // sending a follow-up prompt would queue behind it forever — resolve directly.
  if (target && targetPending?.type === 'question') {
    const draft = input.questionDrafts.get(targetPending.requestId);
    return {
      kind: 'answer_question',
      taskId: target.id,
      taskTitle: target.title || target.id,
      requestId: targetPending.requestId,
      outcome: resolveSpokenQuestionAnswer(text, targetPending, draft)
    };
  }

  // In Manager scope, allow quick direct replies to a recently-announced worker
  // question while letting multi-clause conversational prompts reach Manager (which
  // can inspect context and call `answer_question` directly).
  const blockedQuestionTask = findBlockedTask('question', target, input.tasks, input.lastQuestionTaskId, input.focusedTask);
  const blockedQuestionReq = blockedQuestionTask ? pendingRequestOf(blockedQuestionTask) : undefined;
  if (blockedQuestionTask && blockedQuestionReq?.type === 'question') {
    const justAsked =
      input.lastQuestionTaskId === blockedQuestionTask.id &&
      input.lastQuestionAt !== undefined &&
      input.now - input.lastQuestionAt <= QUESTION_RECENCY_MS;
    if (looksLikeDirectQuestionReply(text, blockedQuestionReq, { justAsked })) {
      const draft = input.questionDrafts.get(blockedQuestionReq.requestId);
      const outcome = resolveSpokenQuestionAnswer(text, blockedQuestionReq, draft);
      if (outcome.kind !== 'unclear') {
        return {
          kind: 'answer_question',
          taskId: blockedQuestionTask.id,
          taskTitle: blockedQuestionTask.title || blockedQuestionTask.id,
          requestId: blockedQuestionReq.requestId,
          outcome
        };
      }
    }
  }

  // Drop idle cough-mishears, single-letter fragments, and casual backchannels
  // (`"you"`, `"sorry"`, `"okay"`) when nothing is asking for a direct answer.
  if (isNonCommandUtterance(text, { awaitingDirectReply: false, isTargetRunning })) {
    return { kind: 'ignore' };
  }

  if (
    input.recentSpoken &&
    input.recentSpoken.length > 0 &&
    isLikelyTtsEcho(text, input.recentSpoken, input.now, {
      bargedIn: input.bargedIn,
      nearTts: input.nearTts
    })
  ) {
    return { kind: 'ignore' };
  }

  if (!target) {
    return {
      kind: 'send_prompt',
      prompt: text,
      interruptFirst: false,
      createManager: true
    };
  }

  // When talking with Manager and the user barges in mid-monologue, replace the
  // interrupted turn right away instead of queuing behind it.
  const interruptFirst =
    input.scope === 'manager' &&
    input.bargedIn &&
    isTargetRunning &&
    !targetPending;

  return {
    kind: 'send_prompt',
    taskId: target.id,
    prompt: text,
    interruptFirst,
    createManager: false
  };
}
