/**
 * Whether the VR call is up. Opening it starts the voice inside the click, so
 * the browser asks for the microphone while there is still a page to ask on.
 */
import { useCallback, useRef, useState } from 'react';
import { VoiceScope } from '../../shared/voice/voiceIntents';
import { BoardTask } from '../../shared/types';
import { VoiceConversation } from '../voice/useVoiceConversation';
import { OpenTasks } from './useOpenTasks';

export function useVrMode(voice: VoiceConversation, selection: OpenTasks) {
  const [opened, setOpened] = useState(false);
  /** The scope the user had chosen for the board, which VR must not change for good. */
  const scopeBefore = useRef<VoiceScope>('task');
  const { active, scope, setScope, toggle, stop } = voice;
  const { closeAll, select } = selection;

  const showAll = useCallback(() => {
    closeAll();
    setScope('manager');
  }, [closeAll, setScope]);

  const open = useCallback(() => {
    scopeBefore.current = scope;
    showAll();
    if (!active) toggle();
    setOpened(true);
  }, [active, scope, showAll, toggle]);

  const openTask = useCallback(
    (task: BoardTask) => {
      select(task);
      setScope('task');
    },
    [select, setScope]
  );

  const close = useCallback(() => {
    stop();
    setScope(scopeBefore.current);
    setOpened(false);
  }, [setScope, stop]);

  return { opened, open, openTask, showAll, close };
}
