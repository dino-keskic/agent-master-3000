import { TaskLogItem } from '../types.js';
import { MANAGER_BRIEFING, MANAGER_BRIEFING_OPENING } from './briefing.js';

const MANAGER_BRIEFING_END = 'Start now: give me a status update of the board.';

function isManagerBriefingLog(log: TaskLogItem, currentBriefing: string): boolean {
  if (log.type !== 'user_say') return false;
  const trimmed = log.text.trim();
  if (trimmed === currentBriefing) return true;
  return trimmed.startsWith(MANAGER_BRIEFING_OPENING) && trimmed.endsWith(MANAGER_BRIEFING_END);
}

/**
 * The manager's conversation, as the person having it sees it.
 *
 * Its briefing is sent as the first turn, so it used to open the transcript as
 * a wall of instructions under "You" — words the user never typed. It is left
 * out here; everything they did say, and everything the manager answered, stays.
 */
export function managerTranscript(logs: TaskLogItem[]): TaskLogItem[] {
  const briefing = MANAGER_BRIEFING.trim();
  const shown = logs.filter((log) => !isManagerBriefingLog(log, briefing));
  // The same array when there was nothing to drop, so a memo on it holds.
  return shown.length === logs.length ? logs : shown;
}
