import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SpeechStatus, downsample, encodeWav, speechLevel } from '../../shared/composer/dictation';
import { MANAGER_TASK_ID, findManager } from '../../shared/manager/identity';
import { BoardTask, WebSocketMessage } from '../../shared/types';
import { TtsStatus, clampSpeechSpeed, normalizeVoiceId } from '../../shared/voice/tts';
import { VadState, createVadState, flushVadUtterance, stepVad } from '../../shared/voice/vad';
import { VoiceScope } from '../../shared/voice/voiceIntents';
import { SpokenUtterance, recordSpokenText } from '../../shared/voice/voiceEcho';
import { resolveOpenWorkerTaskIds } from '../../shared/voice/voicePrompt';
import { QuestionDraft } from '../../shared/voice/voiceQuestion';
import {
  VoiceStreamState,
  createVoiceStreamState,
  flushVoiceTail,
  processVoiceSocketMessage
} from '../../shared/voice/voiceStream';
import { planVoiceTurn } from '../../shared/voice/voiceTurnPlan';
import { api } from '../api';
import { StreamingSpeechPlayer } from './audioPlayer';
import { MicCaptureSession, openMicCapture } from './micCapture';
import { useVoicePreview } from './useVoicePreview';
import { StoredVoicePrefs, loadVoicePrefs, micFailureMessage, saveVoicePrefs } from './voicePrefs';

/**
 * Full-duplex local conversational voice controller.
 *
 * Uses ref-subscribed level telemetry (zero React re-renders during mic capture),
 * leaky adaptive VAD with trailing-silence trimming, serialized utterance turns,
 * race-free WebSocket sentence streaming (`shared/voice/voiceStream`), and direct
 * spoken resolution of permission and `question` (`elicitation`) prompts.
 */

export type VoicePhase =
  | 'off'
  | 'starting'
  | 'listening'
  | 'hearing'
  | 'transcribing'
  | 'thinking'
  | 'speaking';

export interface VoiceControl {
  active: boolean;
  phase: VoicePhase;
  onToggle: () => void;
}

export interface VoiceEntry {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  taskId?: string;
  at: number;
}

export interface VoiceConversation {
  active: boolean;
  phase: VoicePhase;
  muted: boolean;
  scope: VoiceScope;
  targetTask?: BoardTask;
  /** Worker task currently open/focused on screen, even when scope is `manager`. */
  openTask?: BoardTask;
  activity: string | null;
  lastTranscript: string | null;
  voiceId: string;
  speed: number;
  autoAnnounce: boolean;
  sttStatus?: SpeechStatus;
  ttsStatus?: TtsStatus;
  lastEngine?: string;
  error: string | null;
  entries: VoiceEntry[];
  previewingVoiceId: string | null;
  loadingPreviewVoiceId: string | null;
  previewError: string | null;
  previewVoice: (voiceId: string) => void;
  stopPreview: () => void;
  subscribeLevel: (listener: (level: number) => void) => () => void;
  commitNow: () => void;
  toggle: () => void;
  stop: () => void;
  toggleMute: () => void;
  interrupt: () => void;
  setScope: (scope: VoiceScope) => void;
  setVoiceId: (voiceId: string) => void;
  setSpeed: (speed: number) => void;
  setAutoAnnounce: (enabled: boolean) => void;
}

interface UseVoiceConversationOptions {
  tasks: BoardTask[];
  focusedTaskId?: string;
  openTaskIds?: string[];
  subscribeSocket: (listener: (msg: WebSocketMessage) => void) => () => void;
  applySnapshot: (task: BoardTask) => void;
}

const MAX_ENTRIES = 40;
const LEVEL_EMIT_INTERVAL_MS = 50;

export function useVoiceConversation(opts: UseVoiceConversationOptions): VoiceConversation {
  const { subscribeSocket, applySnapshot } = opts;
  const [initialPrefs] = useState<StoredVoicePrefs>(() => loadVoicePrefs());

  const [active, setActive] = useState(false);
  const [phase, setPhase] = useState<VoicePhase>('off');
  const [muted, setMuted] = useState(false);
  const [scope, setScopeState] = useState<VoiceScope>(initialPrefs.scope);
  const [activity, setActivity] = useState<string | null>(null);
  const [lastTranscript, setLastTranscript] = useState<string | null>(null);
  const [voiceId, setVoiceIdState] = useState<string>(initialPrefs.voiceId);
  const [speed, setSpeedState] = useState<number>(initialPrefs.speed);
  const [autoAnnounce, setAutoAnnounceState] = useState<boolean>(initialPrefs.autoAnnounce);
  const [sttStatus, setSttStatus] = useState<SpeechStatus | undefined>(undefined);
  const [ttsStatus, setTtsStatus] = useState<TtsStatus | undefined>(undefined);
  const [lastEngine, setLastEngine] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [entries, setEntries] = useState<VoiceEntry[]>([]);

  const { focusedId: openWorkerId, otherIds: otherOpenWorkerIds } = useMemo(
    () => resolveOpenWorkerTaskIds(opts.openTaskIds || [], opts.focusedTaskId),
    [opts.openTaskIds, opts.focusedTaskId]
  );
  const openWorkerIds = useMemo(
    () => (openWorkerId ? [openWorkerId, ...otherOpenWorkerIds] : otherOpenWorkerIds),
    [openWorkerId, otherOpenWorkerIds]
  );
  const openTask = useMemo(
    () => (openWorkerId ? opts.tasks.find((t) => t.id === openWorkerId) : undefined),
    [opts.tasks, openWorkerId]
  );
  const managerTask = useMemo(() => findManager(opts.tasks), [opts.tasks]);
  const targetTask = scope === 'task' && openTask ? openTask : managerTask;

  const activeRef = useRef(active);
  const isActive = useCallback(() => activeRef.current, []);
  const mutedRef = useRef(muted);
  const playingRef = useRef(false);
  const tasksRef = useRef(opts.tasks);
  const targetTaskRef = useRef(targetTask);
  const openTaskRef = useRef(openTask);
  const openWorkerIdsRef = useRef(openWorkerIds);
  const activeTargetIdRef = useRef<string | undefined>(targetTask?.id);
  const scopeRef = useRef(scope);
  const voiceIdRef = useRef(voiceId);
  const speedRef = useRef(speed);
  const autoAnnounceRef = useRef(autoAnnounce);
  const vadRef = useRef<VadState>(createVadState());
  const sampleRateRef = useRef(48_000);
  const captureRef = useRef<MicCaptureSession | null>(null);
  const streamStateRef = useRef<VoiceStreamState>(createVoiceStreamState());
  const tailFlushTimerRef = useRef<number | null>(null);
  const levelListenersRef = useRef(new Set<(level: number) => void>());
  const lastLevelEmitRef = useRef(0);
  const questionDraftsRef = useRef(new Map<string, QuestionDraft>());
  const lastQuestionRef = useRef<{ taskId: string; at: number } | undefined>(undefined);
  const bargeInPendingRef = useRef(false);
  const recentSpokenRef = useRef<SpokenUtterance[]>([]);
  const lastTtsEndedAtRef = useRef(0);
  const nearTtsPendingRef = useRef(false);
  const pendingUserEntryRef = useRef<{ id: string; text: string } | null>(null);
  const utteranceChainRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    activeRef.current = active;
    mutedRef.current = muted;
    tasksRef.current = opts.tasks;
    targetTaskRef.current = targetTask;
    openTaskRef.current = openTask;
    openWorkerIdsRef.current = openWorkerIds;
    if (targetTask?.id) activeTargetIdRef.current = targetTask.id;
    scopeRef.current = scope;
    voiceIdRef.current = voiceId;
    speedRef.current = speed;
    autoAnnounceRef.current = autoAnnounce;
  });

  const emitLevel = useCallback((lvl: number) => {
    for (const listener of levelListenersRef.current) {
      listener(lvl);
    }
  }, []);

  const subscribeLevel = useCallback((listener: (level: number) => void) => {
    levelListenersRef.current.add(listener);
    return () => {
      levelListenersRef.current.delete(listener);
    };
  }, []);

  const clearTailTimer = useCallback(() => {
    if (tailFlushTimerRef.current !== null) {
      window.clearTimeout(tailFlushTimerRef.current);
      tailFlushTimerRef.current = null;
    }
  }, []);

  const pushEntry = useCallback((entry: VoiceEntry) => {
    setEntries((prev) => {
      const idx = prev.findIndex((item) => item.id === entry.id);
      const next = idx >= 0 ? prev.map((item, i) => (i === idx ? entry : item)) : [...prev, entry];
      return next.length > MAX_ENTRIES ? next.slice(next.length - MAX_ENTRIES) : next;
    });
  }, []);

  const dropEntry = useCallback((id: string) => {
    setEntries((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const playerRef = useRef<StreamingSpeechPlayer | null>(null);
  const previewStopRef = useRef<() => void>(() => undefined);
  const getPlayer = useCallback(() => {
    if (!playerRef.current) {
      playerRef.current = new StreamingSpeechPlayer({
        onPlayingChange: (playing) => {
          playingRef.current = playing;
          if (!playing) {
            lastTtsEndedAtRef.current = Date.now();
          }
          if (!activeRef.current) return;
          setPhase((prev) => {
            if (playing) return 'speaking';
            if (prev === 'speaking') return vadRef.current.speaking ? 'hearing' : 'listening';
            return prev;
          });
        },
        onSpeakStart: (text) => {
          recentSpokenRef.current = recordSpokenText(recentSpokenRef.current, text, Date.now());
        },
        onEngine: (engine) => setLastEngine(engine),
        onError: (msg) => setError(msg)
      });
    }
    return playerRef.current;
  }, []);

  const preview = useVoicePreview({
    onPlayingChange: (playing) => {
      playingRef.current = playing;
      if (!playing) {
        lastTtsEndedAtRef.current = Date.now();
      }
      if (!activeRef.current) return;
      setPhase((prev) => {
        if (playing) return 'speaking';
        if (prev === 'speaking') return vadRef.current.speaking ? 'hearing' : 'listening';
        return prev;
      });
    },
    onPreviewText: (text) => {
      recentSpokenRef.current = recordSpokenText(recentSpokenRef.current, text, Date.now());
    },
    onEngine: (engine) => setLastEngine(engine)
  });
  useEffect(() => {
    previewStopRef.current = preview.stopPreview;
  }, [preview.stopPreview]);

  const speakText = useCallback(
    (text: string) => {
      if (!activeRef.current) return;
      previewStopRef.current();
      recentSpokenRef.current = recordSpokenText(recentSpokenRef.current, text, Date.now());
      getPlayer().enqueue(text, { voice: voiceIdRef.current, speed: speedRef.current });
    },
    [getPlayer]
  );

  const teardownCapture = useCallback(() => {
    clearTailTimer();
    captureRef.current?.stop();
    captureRef.current = null;
    vadRef.current = createVadState();
    bargeInPendingRef.current = false;
    nearTtsPendingRef.current = false;
    emitLevel(0);
  }, [clearTailTimer, emitLevel]);

  const stop = useCallback(() => {
    activeRef.current = false;
    setActive(false);
    setPhase('off');
    setMuted(false);
    setActivity(null);
    activeTargetIdRef.current = undefined;
    lastQuestionRef.current = undefined;
    pendingUserEntryRef.current = null;
    recentSpokenRef.current = [];
    lastTtsEndedAtRef.current = 0;
    nearTtsPendingRef.current = false;
    questionDraftsRef.current.clear();
    previewStopRef.current();
    playerRef.current?.interrupt();
    teardownCapture();
  }, [teardownCapture]);

  useEffect(() => {
    return () => {
      teardownCapture();
      playerRef.current?.dispose();
    };
  }, [teardownCapture]);

  const restoreIdleOrBusyPhase = useCallback((target: BoardTask | undefined) => {
    if (playingRef.current) {
      setPhase('speaking');
    } else if (target?.runState === 'running') {
      setPhase('thinking');
    } else {
      setPhase('listening');
    }
  }, []);

  const executeUtterance = useCallback(
    async (samples: Float32Array, sampleRate: number, bargedIn: boolean, nearTts: boolean) => {
      if (!isActive()) return;
      clearTailTimer();
      setPhase('transcribing');
      setError(null);

      let text = '';
      try {
        const wav = encodeWav(downsample(samples, sampleRate));
        const res = await api.transcribe(new Blob([wav.buffer as ArrayBuffer], { type: 'audio/wav' }));
        text = res.text.trim();
      } catch (err) {
        if (!isActive()) return;
        setError(err instanceof Error ? err.message : 'Transcription failed');
        restoreIdleOrBusyPhase(targetTaskRef.current);
        return;
      }

      if (!isActive()) return;

      const target = targetTaskRef.current;
      const plan = planVoiceTurn({
        transcript: text,
        scope: scopeRef.current,
        targetTask: target,
        focusedTask: openTaskRef.current,
        tasks: tasksRef.current,
        lastQuestionTaskId: lastQuestionRef.current?.taskId,
        lastQuestionAt: lastQuestionRef.current?.at,
        questionDrafts: questionDraftsRef.current,
        recentSpoken: recentSpokenRef.current,
        nearTts,
        bargedIn,
        now: Date.now()
      });

      if (plan.kind === 'ignore') {
        restoreIdleOrBusyPhase(target);
        return;
      }

      const userEntryId = `u-${Date.now()}`;
      setLastTranscript(text);
      pushEntry({ id: userEntryId, role: 'user', text, taskId: target?.id, at: Date.now() });

      if (plan.kind === 'end_voice') {
        stop();
        return;
      }

      if (plan.kind === 'stop_task') {
        try {
          applySnapshot(await api.stopTask(plan.taskId));
          pushEntry({
            id: `sys-${Date.now()}`,
            role: 'system',
            text: `Stopped ${plan.taskTitle}.`,
            taskId: plan.taskId,
            at: Date.now()
          });
          speakText(plan.spoken);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not stop task');
          setPhase('listening');
        }
        return;
      }

      if (plan.kind === 'answer_permission') {
        try {
          applySnapshot(
            await api.respond(plan.taskId, {
              kind: 'permission',
              requestId: plan.requestId,
              optionId: plan.optionId
            })
          );
          pushEntry({
            id: `sys-${Date.now()}`,
            role: 'system',
            text: `${plan.spoken} (${plan.taskTitle})`,
            taskId: plan.taskId,
            at: Date.now()
          });
          speakText(plan.spoken);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not answer permission request');
          setPhase('listening');
        }
        return;
      }

      if (plan.kind === 'answer_question') {
        const outcome = plan.outcome;
        if (outcome.kind === 'unclear') {
          pushEntry({
            id: `sys-${Date.now()}`,
            role: 'system',
            text: outcome.clarifyPrompt,
            taskId: plan.taskId,
            at: Date.now()
          });
          speakText(outcome.clarifyPrompt);
          restoreIdleOrBusyPhase(target);
          return;
        }
        if (outcome.kind === 'partial') {
          questionDraftsRef.current.set(plan.requestId, outcome.draft);
          pushEntry({
            id: `sys-${Date.now()}`,
            role: 'system',
            text: outcome.followUpPrompt,
            taskId: plan.taskId,
            at: Date.now()
          });
          speakText(outcome.followUpPrompt);
          setPhase('listening');
          return;
        }

        questionDraftsRef.current.delete(plan.requestId);
        lastQuestionRef.current = undefined;
        setPhase('thinking');
        setActivity('Sending answer…');
        try {
          applySnapshot(await api.respond(plan.taskId, outcome.answer));
          pushEntry({
            id: `sys-${Date.now()}`,
            role: 'system',
            text: `${outcome.spoken} (${plan.taskTitle})`,
            taskId: plan.taskId,
            at: Date.now()
          });
          speakText(outcome.spoken);
        } catch (err) {
          if (!isActive()) return;
          setActivity(null);
          setError(err instanceof Error ? err.message : 'Could not answer question prompt');
          setPhase('listening');
        }
        return;
      }

      setPhase('thinking');
      setActivity(plan.interruptFirst ? 'Switching topic…' : 'Thinking…');
      pendingUserEntryRef.current = { id: userEntryId, text };
      const voiceCtx = {
        voice: true as const,
        focusedTaskId: openTaskRef.current?.id,
        openTaskIds: openWorkerIdsRef.current
      };
      try {
        if (plan.interruptFirst && plan.taskId) {
          applySnapshot(await api.stopTask(plan.taskId));
        }
        if (plan.createManager) {
          // Bind MANAGER id immediately so streamed logs arriving before POST returns are spoken.
          activeTargetIdRef.current = MANAGER_TASK_ID;
          const created = await api.openManager(plan.prompt, voiceCtx);
          activeTargetIdRef.current = created.id;
          applySnapshot(created);
        } else if (plan.taskId) {
          activeTargetIdRef.current = plan.taskId;
          applySnapshot(await api.promptTask(plan.taskId, plan.prompt, undefined, voiceCtx));
        }
      } catch (err) {
        if (!isActive()) return;
        setActivity(null);
        setError(err instanceof Error ? err.message : 'Could not send prompt');
        restoreIdleOrBusyPhase(targetTaskRef.current);
      }
    },
    [applySnapshot, clearTailTimer, isActive, pushEntry, restoreIdleOrBusyPhase, speakText, stop]
  );

  // Serialize spoken turns so rapid pauses never interleave STT or race Manager creation.
  const handleUtterance = useCallback(
    (samples: Float32Array, sampleRate: number, bargedIn: boolean, nearTts: boolean) => {
      utteranceChainRef.current = utteranceChainRef.current
        .then(() => executeUtterance(samples, sampleRate, bargedIn, nearTts))
        .catch(() => undefined);
    },
    [executeUtterance]
  );

  const commitNow = useCallback(() => {
    if (!isActive() || mutedRef.current) return;
    const bargedIn = bargeInPendingRef.current;
    const nearTts = nearTtsPendingRef.current;
    bargeInPendingRef.current = false;
    nearTtsPendingRef.current = false;
    const flushed = flushVadUtterance(vadRef.current);
    vadRef.current = flushed.state;
    emitLevel(0);
    if (flushed.samples && flushed.samples.length > 0) {
      handleUtterance(flushed.samples, sampleRateRef.current, bargedIn, nearTts);
    } else {
      restoreIdleOrBusyPhase(targetTaskRef.current);
    }
  }, [emitLevel, handleUtterance, isActive, restoreIdleOrBusyPhase]);

  const start = useCallback(async () => {
    if (isActive()) return;
    getPlayer().unlock();
    activeRef.current = true;
    setActive(true);
    setPhase('starting');
    setMuted(false);
    setError(null);
    setActivity(null);
    bargeInPendingRef.current = false;
    nearTtsPendingRef.current = false;
    recentSpokenRef.current = [];
    lastTtsEndedAtRef.current = 0;
    lastQuestionRef.current = undefined;
    questionDraftsRef.current.clear();
    streamStateRef.current = createVoiceStreamState(tasksRef.current);
    activeTargetIdRef.current = targetTaskRef.current?.id;

    void api.warmSpeech().then(setSttStatus).catch(() => undefined);
    void api.warmTts().then(setTtsStatus).catch(() => undefined);

    try {
      captureRef.current = await openMicCapture(
        (chunk, sampleRate) => {
          if (!isActive() || mutedRef.current) return;
          sampleRateRef.current = sampleRate;
          const { state, actions } = stepVad(vadRef.current, chunk, sampleRate, {
            ttsPlaying: playingRef.current
          });
          vadRef.current = state;

          const now = performance.now();
          if (now - lastLevelEmitRef.current >= LEVEL_EMIT_INTERVAL_MS) {
            lastLevelEmitRef.current = now;
            emitLevel(speechLevel(chunk));
          }

          for (const action of actions) {
            if (action.type === 'barge_in') {
              clearTailTimer();
              bargeInPendingRef.current = true;
              nearTtsPendingRef.current = true;
              previewStopRef.current();
              getPlayer().interrupt();
              setPhase('hearing');
            } else if (action.type === 'speech_start') {
              clearTailTimer();
              nearTtsPendingRef.current =
                nearTtsPendingRef.current ||
                playingRef.current ||
                Date.now() - lastTtsEndedAtRef.current <= 2_500;
              setPhase('hearing');
            } else if (action.type === 'discard') {
              bargeInPendingRef.current = false;
              nearTtsPendingRef.current = false;
              restoreIdleOrBusyPhase(targetTaskRef.current);
            } else if (action.type === 'utterance') {
              const bargedIn = bargeInPendingRef.current;
              const nearTts = nearTtsPendingRef.current;
              bargeInPendingRef.current = false;
              nearTtsPendingRef.current = false;
              handleUtterance(action.samples, sampleRate, bargedIn, nearTts);
            }
          }
        },
        () => !isActive()
      );
      setPhase('listening');
    } catch (err) {
      if (isActive()) {
        setError(micFailureMessage(err));
        stop();
      }
    }
  }, [clearTailTimer, emitLevel, getPlayer, handleUtterance, isActive, restoreIdleOrBusyPhase, stop]);

  const toggle = useCallback(() => {
    if (isActive()) stop();
    else void start();
  }, [isActive, start, stop]);

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      mutedRef.current = next;
      vadRef.current = createVadState();
      bargeInPendingRef.current = false;
      nearTtsPendingRef.current = false;
      if (next) {
        emitLevel(0);
        setPhase((p) => (p === 'hearing' ? 'listening' : p));
      }
      return next;
    });
  }, [emitLevel]);

  const interrupt = useCallback(() => {
    clearTailTimer();
    previewStopRef.current();
    playerRef.current?.interrupt();
    setPhase(isActive() ? 'listening' : 'off');
  }, [clearTailTimer, isActive]);

  const needsWarmPoll =
    active &&
    (sttStatus?.state === 'downloading' ||
      sttStatus?.state === 'starting' ||
      ttsStatus?.state === 'downloading' ||
      ttsStatus?.state === 'starting');

  useEffect(() => {
    if (!needsWarmPoll) return;
    let cancelled = false;
    const poll = () => {
      void api.speechStatus().then((s) => !cancelled && setSttStatus(s)).catch(() => undefined);
      void api.ttsStatus().then((s) => !cancelled && setTtsStatus(s)).catch(() => undefined);
    };
    const timer = window.setInterval(poll, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [needsWarmPoll]);

  useEffect(() => {
    if (!active) return;

    return subscribeSocket((msg) => {
      if (!activeRef.current) return;

      // Keep tasksRef fresh ahead of React commit so quick spoken replies to a newly
      // pushed `TASK_AWAITING_INPUT` immediately see its pending question/permission.
      if ('task' in msg) {
        const idx = tasksRef.current.findIndex((t) => t.id === msg.task.id);
        tasksRef.current =
          idx >= 0
            ? tasksRef.current.map((t, i) => (i === idx ? msg.task : t))
            : [...tasksRef.current, msg.task];
        if (targetTaskRef.current?.id === msg.task.id) {
          targetTaskRef.current = msg.task;
        }
      }

      const targetId = targetTaskRef.current?.id ?? activeTargetIdRef.current;
      const effect = processVoiceSocketMessage(streamStateRef.current, msg, {
        targetTaskId: targetId,
        autoAnnounce: autoAnnounceRef.current,
        userSpeaking: vadRef.current.speaking
      });

      if (effect.askedQuestionTaskId) {
        lastQuestionRef.current = { taskId: effect.askedQuestionTaskId, at: Date.now() };
      }

      if (effect.ignoredReply) {
        const dropped = pendingUserEntryRef.current;
        pendingUserEntryRef.current = null;
        if (dropped) {
          dropEntry(dropped.id);
          setLastTranscript((prev) => (prev === dropped.text ? null : prev));
        }
        setActivity(null);
        restoreIdleOrBusyPhase(targetTaskRef.current);
        return;
      }

      if (effect.activity !== undefined) setActivity(effect.activity);

      if (effect.speak.length > 0) {
        pendingUserEntryRef.current = null;
        clearTailTimer();
        if (!vadRef.current.speaking) {
          for (const line of effect.speak) speakText(line);
        }
      }

      for (const entry of effect.entries) {
        pushEntry({ ...entry, at: Date.now() });
        if (entry.role === 'assistant') setLastTranscript(entry.text);
      }

      if (effect.scheduleTailFlushMs && targetId) {
        clearTailTimer();
        tailFlushTimerRef.current = window.setTimeout(() => {
          tailFlushTimerRef.current = null;
          if (!activeRef.current || vadRef.current.speaking) return;
          for (const tail of flushVoiceTail(streamStateRef.current, targetId)) {
            speakText(tail);
          }
        }, effect.scheduleTailFlushMs);
      }

      if (effect.turnIdle) {
        clearTailTimer();
        if (!playingRef.current) {
          setPhase((p) => (p === 'thinking' ? 'listening' : p));
        }
      }
    });
  }, [active, clearTailTimer, dropEntry, pushEntry, restoreIdleOrBusyPhase, speakText, subscribeSocket]);

  const updatePrefs = useCallback((patch: Partial<StoredVoicePrefs>) => {
    saveVoicePrefs({
      voiceId: patch.voiceId ?? voiceIdRef.current,
      speed: patch.speed ?? speedRef.current,
      autoAnnounce: patch.autoAnnounce ?? autoAnnounceRef.current,
      scope: patch.scope ?? scopeRef.current
    });
  }, []);

  const setScope = useCallback((next: VoiceScope) => {
    scopeRef.current = next;
    setScopeState(next);
    activeTargetIdRef.current = undefined;
    updatePrefs({ scope: next });
  }, [updatePrefs]);

  const setVoiceId = useCallback((next: string) => {
    const clean = normalizeVoiceId(next);
    voiceIdRef.current = clean;
    setVoiceIdState(clean);
    updatePrefs({ voiceId: clean });
  }, [updatePrefs]);

  const setSpeed = useCallback((next: number) => {
    const clamped = clampSpeechSpeed(next);
    speedRef.current = clamped;
    setSpeedState(clamped);
    updatePrefs({ speed: clamped });
  }, [updatePrefs]);

  const setAutoAnnounce = useCallback((next: boolean) => {
    autoAnnounceRef.current = next;
    setAutoAnnounceState(next);
    updatePrefs({ autoAnnounce: next });
  }, [updatePrefs]);

  const previewVoice = useCallback((targetVoiceId: string) => {
    const clean = normalizeVoiceId(targetVoiceId);
    playerRef.current?.interrupt();
    preview.previewVoice(clean, speedRef.current);
  }, [preview]);

  return {
    active,
    phase,
    muted,
    scope,
    targetTask,
    openTask,
    activity,
    lastTranscript,
    voiceId,
    speed,
    autoAnnounce,
    sttStatus,
    ttsStatus,
    lastEngine,
    error,
    entries,
    previewingVoiceId: preview.previewingVoiceId,
    loadingPreviewVoiceId: preview.loadingVoiceId,
    previewError: preview.previewError,
    previewVoice,
    stopPreview: preview.stopPreview,
    subscribeLevel,
    commitNow,
    toggle,
    stop,
    toggleMute,
    interrupt,
    setScope,
    setVoiceId,
    setSpeed,
    setAutoAnnounce
  };
}
