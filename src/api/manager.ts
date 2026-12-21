/** The manager: the one conversation about the whole board. */

import { BoardTask } from '../../shared/types';
import { post } from './http';

export interface VoiceRouteContextOptions {
  voice?: boolean;
  focusedTaskId?: string;
  openTaskIds?: string[];
}

export const managerApi = {
  /** The manager task — made, and sent its briefing (or immediate voice prompt), the first time it is asked for. */
  openManager: (prompt?: string, options?: VoiceRouteContextOptions) => {
    const body =
      prompt !== undefined
        ? options?.voice
          ? { prompt, voice: true, focusedTaskId: options.focusedTaskId, openTaskIds: options.openTaskIds }
          : { prompt }
        : options?.voice
          ? { voice: true, focusedTaskId: options.focusedTaskId, openTaskIds: options.openTaskIds }
          : undefined;
    return post<BoardTask>('/api/manager', body);
  }
};
