import { digestTask } from '../manager/digest.js';
import { isManagerTask } from '../manager/identity.js';
import { BoardColumn, BoardTask } from '../types.js';
import { clipText } from '../sessions/list.js';
import { stripDcpArtifacts } from '../transcript/dcp.js';

/**
 * Pure framing, ignore-sentinel, screen-context, and stripping helpers for voice-originated prompts.
 *
 * When a prompt comes from live Voice Mode, `wrapVoicePrompt` appends a tagged
 * instruction block on the ACP wire so the agent filters out non-sense mic
 * noise and answers genuine requests in natural spoken prose without reciting
 * PR numbers, ticket keys, task IDs, SHAs, or URLs. The board echoes the clean
 * prompt locally and `stripVoicePrompt` removes the tag on DB re-hydration.
 */

export const VOICE_PROMPT_OPEN = '<!-- am3000-voice -->';
export const VOICE_PROMPT_CLOSE = '<!-- /am3000-voice -->';
export const VOICE_IGNORE_SENTINEL = '[[AM3000_NO_REPLY]]';

export const VOICE_STYLE_INSTRUCTIONS = [
  '[Voice conversation mode]',
  'The user is speaking over a live microphone and listening via local text-to-speech.',
  'Reply upfront with a natural, concise spoken answer: 1 to 4 short conversational sentences in plain prose.',
  'Refer to tasks, pull requests, issues, tickets, and files by their human topic or plain name.',
  'Never recite PR numbers (like PR #123), issue numbers, ticket keys (like TASK-42), internal task IDs, commit hashes, raw URLs, or full file paths in your spoken answer — this overrides any prior instruction asking for task IDs or structured lists.',
  'When a task is blocked on an open question (`elicitation`), read the question and its key options aloud naturally, and once the user replies, submit their answer directly with `answer_question` (do not call `prompt_task` while it is blocked on a question).',
  'If helpful, put optional visual reference details (links, PR numbers, commands, tables, or code) below a standalone `---` line at the end; text below `---` is shown on screen and skipped by speech.',
  `Default to answering: treat every question, follow-up, greeting, request to repeat or continue, or slightly misheard speech-to-text message as a real request meant for you; if a genuine message sounds cut off or unclear, ask a brief 1-sentence clarifying question. Only if the input is unmistakably accidental mic noise or unrelated background speech clearly not addressed to you at all, respond with ONLY \`${VOICE_IGNORE_SENTINEL}\` and nothing else.`
].join('\n');

export const VOICE_MANAGER_INSTRUCTIONS =
  'Your board manager tools (`board_overview`, `task_detail`, `board_options`, `create_task`, `start_task`, `move_task`, `prompt_task`, `answer_question`, `present_visual`, `dismiss_visual`) live on the dedicated `agent-master-3000-manager` MCP server. Always call them on `agent-master-3000-manager` rather than the task-scoped `agent-master-3000` server. '
  + 'When the user asks to create, spin up, or kick off a new task, call `create_task` on `agent-master-3000-manager` (call `board_options` first if project or column is unclear, and pass `start: true` when they want it started right away). '
  + 'When the user asks to visualize, diagram, or show architecture, code, metrics, or plans, call `present_visual` on `agent-master-3000-manager` so it appears directly in their VR workspace while you explain it briefly aloud.';

const COMPLETE_BLOCK_RE = new RegExp(
  `\\s*${VOICE_PROMPT_OPEN}[\\s\\S]*?${VOICE_PROMPT_CLOSE}\\s*`,
  'g'
);
const TRAILING_UNCLOSED_RE = new RegExp(`\\s*${VOICE_PROMPT_OPEN}[\\s\\S]*$`);

/** True when the model decided an utterance was noise/nonsense and chose silence. */
export function isVoiceIgnoreReply(text: string): boolean {
  const stripped = stripDcpArtifacts(text);
  const clean = stripped.replace(/^[`"'*\s]+|[`"'.*\s]+$/g, '').toUpperCase();
  return clean === VOICE_IGNORE_SENTINEL;
}

/** True while a partial stream chunk could still complete into `VOICE_IGNORE_SENTINEL`. */
export function isVoiceIgnorePrefix(text: string): boolean {
  const stripped = stripDcpArtifacts(text);
  const clean = stripped.replace(/^[`"'\s]+/, '').toUpperCase();
  return clean.length > 0 && VOICE_IGNORE_SENTINEL.startsWith(clean);
}

/** Removes any injected voice-mode instruction block from a user prompt. */
export function stripVoicePrompt(text: string): string {
  if (!text.includes(VOICE_PROMPT_OPEN)) return text.trim();
  return text
    .replace(COMPLETE_BLOCK_RE, '\n\n')
    .replace(TRAILING_UNCLOSED_RE, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Picks the primary open non-manager task on screen plus any secondary split worker tasks. */
export function resolveOpenWorkerTaskIds(
  openTaskIds: readonly string[],
  focusedTaskId?: string | null
): { focusedId?: string; otherIds: string[] } {
  const workers = openTaskIds.filter((id) => !!id && !isManagerTask(id));
  const focused = focusedTaskId && !isManagerTask(focusedTaskId) ? focusedTaskId : workers[0];
  const otherIds = workers.filter((id) => id !== focused);
  return { focusedId: focused, otherIds };
}

/**
 * Summarizes which worker task is currently open on screen so Voice Manager
 * knows what "this task", "it", or follow-up instructions refer to and forwards
 * them directly without asking the user to repeat which task is open.
 */
export function buildVoiceScreenContext(
  tasks: readonly BoardTask[],
  columns: BoardColumn[],
  focusedTaskId?: string | null,
  openTaskIds: readonly string[] = []
): string {
  const { focusedId, otherIds } = resolveOpenWorkerTaskIds(openTaskIds, focusedTaskId);
  const liveById = new Map<string, BoardTask>();
  for (const task of tasks) {
    if (!task.archivedAt && !isManagerTask(task)) liveById.set(task.id, task);
  }

  const focused = focusedId ? liveById.get(focusedId) : undefined;
  const others = otherIds
    .map((id) => liveById.get(id))
    .filter((task): task is BoardTask => Boolean(task));

  if (!focused && others.length === 0) {
    return '[Current screen context]\nThe user is currently viewing the board overview (no specific task panel is open).';
  }

  const primary = focused ?? others[0]!;
  const rest = focused ? others : others.slice(1);
  const digest = digestTask(primary, columns);
  const latestReply = clipText(primary.turnLastMessage || primary.lastMessage, 320);

  const lines = [
    '[Current screen context]',
    `The user currently has task ${primary.id} ("${primary.title}") open and focused on screen.`,
    `State: ${digest.attention} (runState=${primary.runState}) in column "${digest.column}"${digest.project ? ` · project "${digest.project}"` : ''}.`
  ];
  if (digest.blockedOn) {
    const opts = digest.options?.length ? ` Options: ${digest.options.join(', ')}.` : '';
    lines.push(`Pending ask on ${primary.id}: ${digest.blockedOn}.${opts}`);
  }
  if (digest.error) {
    lines.push(`Last error on ${primary.id}: ${digest.error}`);
  }
  if (latestReply && !isVoiceIgnoreReply(latestReply)) {
    lines.push(`Latest agent response on ${primary.id}: ${latestReply}`);
  }
  if (rest.length > 0) {
    lines.push(
      `Also open in split view: ${rest.map((t) => `${t.id} ("${t.title}", ${t.runState})`).join('; ')}.`
    );
  }
  lines.push(
    `Routing rule: When the user refers to "this", "this task", "it", "here", "the agent", asks what the agent responded, or gives an instruction relevant to "${primary.title}", assume they mean ${primary.id} without asking which task.`,
    `Forward actionable instructions or follow-ups for ${primary.id} immediately using \`prompt_task\` on \`agent-master-3000-manager\` (or \`answer_question\` if ${primary.id} is blocked on a question) instead of asking for confirmation, then confirm briefly in 1 to 2 spoken sentences.`,
    `If asked what the agent responded on ${primary.id} or for fuller context, use the response above or call \`task_detail\` for ${primary.id} and summarize clearly.`,
    'If the user explicitly names a different task or asks about the whole board, follow their explicit target instead.'
  );
  return lines.join('\n');
}

/**
 * Wraps a spoken user prompt with hidden voice-mode style guidance (and optional
 * extra context such as an initial Manager briefing) inside sentinel tags.
 */
export function wrapVoicePrompt(
  userPrompt: string,
  extraContext?: string,
  options?: { manager?: boolean }
): string {
  const cleanUser = stripVoicePrompt(userPrompt);
  const parts = [
    extraContext?.trim(),
    VOICE_STYLE_INSTRUCTIONS,
    options?.manager ? VOICE_MANAGER_INSTRUCTIONS : undefined
  ].filter((part): part is string => !!part);
  const block = `${VOICE_PROMPT_OPEN}\n${parts.join('\n\n')}\n${VOICE_PROMPT_CLOSE}`;
  return cleanUser ? `${cleanUser}\n\n${block}` : block;
}
