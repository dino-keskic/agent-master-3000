/**
 * What the VR call looks like from the voice conversation's state: the colour
 * of the agent's line, the words under it, and when it is polite to interrupt.
 */
import { plainInline, splitReply } from './content';

/** What the agent's line is doing, which is all its colour has to say. */
export type LineMood = 'listening' | 'hearing' | 'working' | 'speaking' | 'muted' | 'off';

export interface CallState {
  active: boolean;
  phase: 'off' | 'starting' | 'listening' | 'hearing' | 'transcribing' | 'thinking' | 'speaking';
  muted: boolean;
  error?: string | null;
  /** Title of the task on the line; none means the whole board. */
  taskTitle?: string;
  lastEntry?: { role: 'user' | 'assistant' | 'system'; text: string };
  /** Something the view itself has to report, such as an answer that was not sent. */
  notice?: string;
}

export interface Caption {
  /** Whose turn it is and who the call is with. */
  status: string;
  text: string;
  fromUser: boolean;
  bad: boolean;
}

export function lineMood({ active, phase, muted }: CallState): LineMood {
  if (!active || phase === 'off' || phase === 'starting') return 'off';
  // Muting the user does not silence the agent, so its turns still show.
  if (phase === 'speaking') return 'speaking';
  if (phase === 'transcribing' || phase === 'thinking') return 'working';
  return muted ? 'muted' : phase;
}

/** Nobody is mid-sentence and nothing is being worked out. */
export function isPaused({ active, phase }: CallState): boolean {
  return !active || phase === 'off' || phase === 'listening';
}

const TURN: Record<LineMood, string> = {
  listening: 'Listening',
  hearing: 'Hearing you',
  working: 'Working on it',
  speaking: 'Speaking',
  muted: 'You are muted',
  off: 'Voice is off'
};

export function captionOf(call: CallState): Caption {
  const starting = call.active && call.phase === 'starting';
  const turn = starting ? 'Starting voice' : TURN[lineMood(call)];
  const status = `${turn}. ${call.taskTitle ? `Talking to: ${call.taskTitle}` : 'Talking about: all tasks'}`;
  const problem = call.notice || call.error;
  if (problem) return { status, text: problem, fromUser: false, bad: true };
  const entry = call.lastEntry;
  if (!entry) {
    const hint = call.active ? 'Ask what is running, or point at a task to open it.' : 'Press Start voice to talk, or point at a task to open it.';
    return { status, text: hint, fromUser: true, bad: false };
  }
  const spoken = splitReply(entry.text).spoken || entry.text;
  return { status, text: plainInline(spoken.replace(/\s+/g, ' ')).trim(), fromUser: entry.role !== 'assistant', bad: false };
}
