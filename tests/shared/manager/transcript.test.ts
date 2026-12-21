import test from 'node:test';
import assert from 'node:assert/strict';
import { managerTranscript } from '../../../shared/manager/transcript.js';
import { MANAGER_BRIEFING } from '../../../shared/manager/briefing.js';
import { TaskLogItem } from '../../../shared/types.js';

function log(id: string, type: TaskLogItem['type'], text: string): TaskLogItem {
  return { id, timestamp: 1, type, title: '', text };
}

test('the briefing (current or earlier wording) is left out of the manager transcript', () => {
  const priorBriefing = 'You are the manager of my Agent Master 3000 board.\n\nStart now: give me a status update of the board.';
  const logs = [
    log('a', 'user_say', MANAGER_BRIEFING),
    log('a2', 'user_say', priorBriefing),
    log('b', 'agent_say', 'Two tasks need you.')
  ];
  assert.deepEqual(managerTranscript(logs).map((item) => item.id), ['b']);
});

test('what the user typed stays, and an untouched transcript keeps its identity', () => {
  const logs = [log('a', 'user_say', 'Status update, please'), log('b', 'agent_say', 'All quiet.')];
  assert.equal(managerTranscript(logs), logs);
});
