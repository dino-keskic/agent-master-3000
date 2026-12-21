import { clipText, lastLogText } from '../../shared/sessions/list.js';
import { isPlaceholderSessionTitle } from '../../shared/format.js';
import { AcpSessionSummary } from '../../shared/sessions/types.js';
import { BoardTask, TaskSessionLink } from '../../shared/types.js';
import { listTaskSessions, recordedRunSettings } from '../../shared/task/sessions.js';
import { billedSessionCost, totalSessionCost } from '../../shared/sessions/cost.js';
import { stripDcpArtifacts } from '../../shared/transcript/dcp.js';
import { isVoiceIgnoreReply } from '../../shared/voice/voicePrompt.js';
import { modelInfoForSession } from './models.js';
import { CwdProbe, matchProjectName, probeDirectories, worktreeLabel } from './projects.js';
import { readOffThread } from './readerThread.js';
import { getOpenCodeSessionsById } from './sessionList.js';

let lastProbes = new Map<string, CwdProbe>();
let lastSessions = new Map<string, AcpSessionSummary>();
let lastProjects: { name: string; path: string; id?: string }[] = [];

/**
 * Refresh each linked session's cost and size from OpenCode's database.
 *
 * The link records what the board knew when the session was created; a fork
 * that has been working since then would otherwise show "$0" forever.
 */
function enrichSessionLinks(
  task: BoardTask,
  sessionsById: Map<string, AcpSessionSummary>,
  probes: Map<string, CwdProbe>
): TaskSessionLink[] | undefined {
  if (!task.sessions || task.sessions.length === 0) return task.sessions;
  return task.sessions.map((link) => {
    const live = sessionsById.get(link.sessionId);
    const dirProbe = link.cwd ? probes.get(link.cwd) : undefined;
    const cwdExists = link.cwd
      ? (dirProbe ? dirProbe.exists : (live?.cwdExists ?? link.cwdExists))
      : undefined;
    if (!live) {
      return link.cwd ? { ...link, cwdExists } : link;
    }
    const billed = billedSessionCost(link, live.cost, live.inheritedCost);
    const runsOn = recordedRunSettings(task, link, live);
    // While a new turn just started locally before OpenCode flushes its rows,
    // keep the live start timestamp rather than snapping back to the previous turn.
    const livePromptLag =
      link.runState === 'running' &&
      !!link.lastPromptStartedAt &&
      (!live.lastPromptStartedAt || live.lastPromptStartedAt < link.lastPromptStartedAt);
    return {
      ...link,
      ...(link.cwd ? { cwdExists } : {}),
      title: !isPlaceholderSessionTitle(live.title) ? live.title : (link.title || live.title),
      cost: billed > 0 ? billed : undefined,
      tokenCount: live.tokenCount ?? link.tokenCount,
      model: runsOn.model,
      agent: runsOn.agent,
      contextTokens: live.contextTokens ?? link.contextTokens,
      contextLimit: live.contextLimit ?? link.contextLimit,
      durationMs: live.durationMs ?? link.durationMs,
      activeTurnStartedAt: livePromptLag ? link.activeTurnStartedAt : (live.activeTurnStartedAt ?? (link.runState === 'running' ? link.activeTurnStartedAt : undefined)),
      lastPromptStartedAt: livePromptLag ? link.lastPromptStartedAt : (live.lastPromptStartedAt ?? link.lastPromptStartedAt),
      lastTurnDurationMs: livePromptLag ? undefined : (live.lastTurnDurationMs ?? link.lastTurnDurationMs),
      updatedAt: Math.max(link.updatedAt || 0, Date.parse(live.updatedAt) || 0) || link.updatedAt
    };
  });
}

/**
 * Keep the overlay's project list current between hydrate passes: a project
 * added a moment ago is one work can be moved into a moment later, and the
 * label on that work is read off this list.
 */
export function rememberProjects(projects: { name: string; path: string; id?: string }[]): void {
  lastProjects = projects;
}

function lastVisibleAgentSay(logs: BoardTask['logs'] | undefined): string | undefined {
  if (!logs) return undefined;
  for (let i = logs.length - 1; i >= 0; i--) {
    const log = logs[i];
    if (log && log.type === 'agent_say' && log.text.trim() && !isVoiceIgnoreReply(log.text)) {
      const clean = stripDcpArtifacts(log.text);
      if (clean) return clean;
    }
  }
  return undefined;
}

export function overlayLiveStatus(
  task: BoardTask,
  probe?: CwdProbe,
  session?: AcpSessionSummary,
  projects: { name: string; path: string; id?: string }[] = lastProjects,
  sessionsById: Map<string, AcpSessionSummary> = lastSessions,
  probes: Map<string, CwdProbe> = lastProbes
): BoardTask {
  const label = worktreeLabel(task.cwd);
  const lastUser = clipText(task.lastUserMessage || lastLogText(task.logs, 'user_say') || task.prompt);
  const cachedClean = task.lastMessage ? stripDcpArtifacts(task.lastMessage) : '';
  const cachedAgent = cachedClean && !isVoiceIgnoreReply(task.lastMessage!) ? cachedClean : undefined;
  const lastAgent = clipText(cachedAgent || lastVisibleAgentSay(task.logs), 320);
  // The task's own folder answers first: moving a task to another project
  // rewrites that folder, while the OpenCode session stays filed under the
  // project it was created in and would otherwise keep the old label on screen.
  const projectName = matchProjectName(task.cwd, projects)
    || session?.projectName
    || projects.find((project) => project.id && project.id === task.projectId)?.name;
  const dirtyFiles = label && probe?.dirty ? probe.dirtyFiles : [];
  const modelInfo = modelInfoForSession(session?.model || task.model);
  const sessions = enrichSessionLinks(task, sessionsById, probes);
  const billed = sessions && sessions.length > 0
    ? totalSessionCost(sessions)
    : (session?.cost ?? task.cost);
  return {
    ...task,
    sessions,
    lastUserMessage: lastUser,
    lastMessage: lastAgent,
    tokenCount: session?.tokenCount ?? task.tokenCount,
    cost: billed && billed > 0 ? billed : undefined,
    subagentCount: session?.subagentCount ?? task.subagentCount,
    contextTokens: session?.contextTokens ?? task.contextTokens,
    contextLimit: session?.contextLimit ?? modelInfo?.contextLimit ?? task.contextLimit,
    durationMs: session?.durationMs ?? task.durationMs,
    activeTurnStartedAt: session?.activeTurnStartedAt ?? task.activeTurnStartedAt,
    lastPromptStartedAt: session?.lastPromptStartedAt ?? task.lastPromptStartedAt,
    lastTurnDurationMs: session?.lastTurnDurationMs ?? task.lastTurnDurationMs,
    changeSummary: session?.changeSummary || task.changeSummary,
    cwdExists: probe ? probe.exists : task.cwdExists,
    cwdDirty: dirtyFiles.length > 0,
    worktreeLabel: label,
    isWorktree: !!label,
    projectName
  };
}

export function withLiveStatus(task: BoardTask): BoardTask {
  return overlayLiveStatus(
    task,
    lastProbes.get(task.cwd),
    task.sessionId ? lastSessions.get(task.sessionId) : undefined
  );
}

export function cachedOpenCodeSession(sessionId: string): AcpSessionSummary | undefined {
  return lastSessions.get(sessionId);
}

/** Re-read cost/context for these sessions into the live overlay cache. */
export function refreshCachedSessions(ids: string[]): Map<string, AcpSessionSummary> {
  return remember(getOpenCodeSessionsById(ids));
}

/** The same, on the reader thread — what the poll uses, so it never stalls a request. */
export async function refreshCachedSessionsOffThread(ids: string[]): Promise<Map<string, AcpSessionSummary>> {
  return remember(await readOffThread('sessionsById', ids));
}

function remember(fresh: Map<string, AcpSessionSummary>): Map<string, AcpSessionSummary> {
  for (const [id, summary] of fresh) lastSessions.set(id, summary);
  return fresh;
}

/** Mark a folder as existing in the live probe cache after a validated move. */
export function noteDirectoryExists(cwd: string): void {
  if (!cwd) return;
  const existing = lastProbes.get(cwd);
  if (!existing || !existing.exists) {
    lastProbes.set(cwd, { exists: true, dirty: false, dirtyFiles: [] });
  }
}

/** Mark a removed worktree directory as gone in the live probe cache. */
export function noteDirectoryRemoved(cwd: string): void {
  if (!cwd) return;
  lastProbes.set(cwd, { exists: false, dirty: false, dirtyFiles: [] });
}

export async function hydrateTasks(tasks: BoardTask[], projects?: { name: string; path: string; id?: string }[]): Promise<BoardTask[]> {
  if (projects) lastProjects = projects;
  if (tasks.length === 0) return tasks;
  const dirs = tasks.flatMap((task) => [
    task.cwd,
    ...listTaskSessions(task).map((link) => link.cwd).filter((cwd): cwd is string => Boolean(cwd))
  ]);
  lastProbes = await probeDirectories(dirs);
  // Every linked session, not just the primary one — the sidebar prices forks too.
  lastSessions = await readOffThread(
    'sessionsById',
    tasks.flatMap((task) => listTaskSessions(task).map((link) => link.sessionId))
  );
  return tasks.map((task) =>
    overlayLiveStatus(
      task,
      lastProbes.get(task.cwd),
      task.sessionId ? lastSessions.get(task.sessionId) : undefined
    )
  );
}
