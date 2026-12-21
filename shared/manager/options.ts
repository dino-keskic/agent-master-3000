/**
 * Pure board configuration helpers for the Manager: summarizing available
 * projects, git checkouts, columns, and defaults, and resolving human-friendly
 * project/column/permission choices when creating or moving tasks.
 */

import { folderInCheckouts, folderInProject, normalizeFolder } from '../board/projectPaths.js';
import { GlobalSettings, PermissionMode } from '../types.js';

export interface BoardOptionProject {
  id: string;
  name: string;
  path: string;
  selected?: boolean;
  checkouts?: { path: string; branch?: string }[];
}

export interface BoardOptionColumn {
  id: string;
  title: string;
  autoRun: boolean;
  isDefault?: boolean;
}

export interface BoardOptions {
  columns: BoardOptionColumn[];
  projects: BoardOptionProject[];
  defaults: {
    projectId?: string;
    cwd?: string;
    columnId?: string;
    model?: string;
    agent?: string;
    thinkingLevel?: string;
    permissionMode?: PermissionMode;
  };
}

function folderBasename(folderPath: string): string {
  const clean = normalizeFolder(folderPath);
  const slash = clean.lastIndexOf('/');
  return slash >= 0 ? clean.slice(slash + 1) : clean;
}

function pickSingle<T>(
  matches: readonly T[],
  label: string,
  describe: (item: T) => string
): { match?: T; error?: string } {
  if (matches.length === 1) return { match: matches[0] };
  if (matches.length > 1) {
    return {
      error: `"${label}" is ambiguous (${matches.map(describe).join(', ')}). Pass a more specific name or id.`
    };
  }
  return {};
}

/** Builds a serializable snapshot of the board's columns, projects, checkouts, and defaults. */
export function buildBoardOptions(
  settings: GlobalSettings,
  checkoutsByProject?: ReadonlyMap<string, { path: string; branch?: string }[]>
): BoardOptions {
  const selectedId = settings.selectedProjectId || settings.projects[0]?.id;
  const defaultColumn = settings.columns[0];

  const columns: BoardOptionColumn[] = settings.columns.map((col, idx) => ({
    id: col.id,
    title: col.title,
    autoRun: col.autoRun === true,
    ...(idx === 0 ? { isDefault: true } : {})
  }));

  const projects: BoardOptionProject[] = settings.projects.map((proj) => {
    const checkouts = checkoutsByProject?.get(proj.id);
    return {
      id: proj.id,
      name: proj.name,
      path: proj.path,
      ...(proj.id === selectedId ? { selected: true } : {}),
      ...(checkouts && checkouts.length > 0 ? { checkouts } : {})
    };
  });

  const selectedProject = projects.find((p) => p.selected) ?? projects[0];
  return {
    columns,
    projects,
    defaults: {
      projectId: selectedProject?.id,
      cwd: selectedProject?.path || settings.defaultCwd || undefined,
      columnId: defaultColumn?.id,
      model: settings.defaultModel || undefined,
      agent: settings.defaultAgent || undefined,
      thinkingLevel: settings.defaultThinkingLevel || undefined,
      permissionMode: settings.defaultPermissionMode
    }
  };
}

/** Formats board options as plain structured text for the Manager model. */
export function renderBoardOptions(options: BoardOptions): string {
  const lines: string[] = [];

  lines.push('## Columns');
  if (options.columns.length === 0) {
    lines.push('- (none)');
  } else {
    for (const col of options.columns) {
      const tags = [col.isDefault ? 'default' : '', col.autoRun ? 'auto-starts agent' : 'idle on arrival']
        .filter(Boolean)
        .join(', ');
      lines.push(`- ${col.title} (id: ${col.id}; ${tags})`);
    }
  }

  lines.push('', '## Projects');
  if (options.projects.length === 0) {
    lines.push('- (none configured)');
  } else {
    for (const proj of options.projects) {
      const selectedTag = proj.selected ? ' [selected default]' : '';
      lines.push(`- ${proj.name} (id: ${proj.id})${selectedTag} — ${proj.path}`);
      for (const co of proj.checkouts || []) {
        lines.push(`    checkout: ${co.path}${co.branch ? ` [${co.branch}]` : ''}`);
      }
    }
  }

  const d = options.defaults;
  const defParts = [
    d.projectId ? `project ${d.projectId}` : undefined,
    d.columnId ? `column ${d.columnId}` : undefined,
    d.cwd ? `cwd ${d.cwd}` : undefined,
    d.model ? `model ${d.model}` : undefined,
    d.agent ? `agent ${d.agent}` : undefined,
    d.thinkingLevel ? `thinking ${d.thinkingLevel}` : undefined,
    d.permissionMode ? `permission ${d.permissionMode}` : undefined
  ].filter(Boolean);
  lines.push('', '## Defaults', defParts.length > 0 ? `- ${defParts.join(', ')}` : '- (none)');
  lines.push('', 'Use `create_task` with `prompt` (and optional `project`, `column`, `newWorktree`, `start`).');

  return lines.join('\n');
}

/** Resolves a project by id, folder path, name, folder basename, or unambiguous substring. */
export function resolveProjectChoice(
  projects: readonly BoardOptionProject[],
  query: string
): { project?: BoardOptionProject; error?: string } {
  const trimmed = query.trim();
  if (!trimmed) return { error: 'Project name, id, or path cannot be empty.' };
  if (projects.length === 0) return { error: 'No projects are configured on the board yet.' };

  const exactId = projects.find((p) => p.id === trimmed);
  if (exactId) return { project: exactId };

  const normQuery = normalizeFolder(trimmed);
  if (normQuery) {
    const exactPath = projects.find((p) => normalizeFolder(p.path) === normQuery);
    if (exactPath) return { project: exactPath };
  }

  const lower = trimmed.toLowerCase();
  const describe = (p: BoardOptionProject) => `${p.name} (${p.id})`;

  const byName = pickSingle(
    projects.filter((p) => p.name.trim().toLowerCase() === lower),
    trimmed,
    describe
  );
  if (byName.match) return { project: byName.match };
  if (byName.error) return { error: byName.error };

  const byBase = pickSingle(
    projects.filter((p) => folderBasename(p.path).toLowerCase() === lower),
    trimmed,
    describe
  );
  if (byBase.match) return { project: byBase.match };
  if (byBase.error) return { error: byBase.error };

  const bySub = pickSingle(
    projects.filter((p) => p.name.toLowerCase().includes(lower) || p.path.toLowerCase().includes(lower)),
    trimmed,
    describe
  );
  if (bySub.match) return { project: bySub.match };
  if (bySub.error) return { error: bySub.error };

  return {
    error: `Unknown project "${trimmed}". Available projects: ${projects.map(describe).join(', ')}.`
  };
}

/** Finds the project owning an explicit working directory or one of its git checkouts. */
export function findProjectByCwd(
  projects: readonly BoardOptionProject[],
  cwd: string
): BoardOptionProject | undefined {
  let best: BoardOptionProject | undefined;
  let bestScore = -1;

  for (const project of projects) {
    const checkoutPaths = (project.checkouts || []).map((c) => c.path);
    const inCheckout = folderInCheckouts(cwd, checkoutPaths);
    const inProject = folderInProject(cwd, project.path);
    if (!inCheckout && !inProject) continue;
    const score = normalizeFolder(project.path).length;
    if (score > bestScore) {
      best = project;
      bestScore = score;
    }
  }
  return best;
}

/** Resolves a column by id, exact title, or unambiguous title substring. */
export function resolveColumnChoice(
  columns: readonly BoardOptionColumn[],
  query: string
): { column?: BoardOptionColumn; error?: string } {
  const trimmed = query.trim();
  if (!trimmed) return { error: 'Column name or id cannot be empty.' };
  if (columns.length === 0) return { error: 'No columns are configured on the board.' };

  const lower = trimmed.toLowerCase();
  const describe = (c: BoardOptionColumn) => `${c.title} (${c.id})`;

  const exactId = columns.find((c) => c.id.toLowerCase() === lower);
  if (exactId) return { column: exactId };

  const byTitle = pickSingle(
    columns.filter((c) => c.title.trim().toLowerCase() === lower),
    trimmed,
    describe
  );
  if (byTitle.match) return { column: byTitle.match };
  if (byTitle.error) return { error: byTitle.error };

  const bySub = pickSingle(
    columns.filter((c) => c.title.toLowerCase().includes(lower)),
    trimmed,
    describe
  );
  if (bySub.match) return { column: bySub.match };
  if (bySub.error) return { error: bySub.error };

  return {
    error: `Unknown column "${trimmed}". Available columns: ${columns.map(describe).join(', ')}.`
  };
}

const PERMISSION_MODES: ReadonlySet<PermissionMode> = new Set(['auto', 'review-writes', 'manual']);

/** Validates an optional permission mode string. */
export function parsePermissionMode(raw: unknown): { mode?: PermissionMode; error?: string } {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'string') {
    return { error: 'Invalid `permissionMode`. Pass "auto", "review-writes", or "manual".' };
  }
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return {};
  if (PERMISSION_MODES.has(normalized as PermissionMode)) {
    return { mode: normalized as PermissionMode };
  }
  return { error: `Unknown permissionMode "${raw}". Valid values: auto, review-writes, manual.` };
}
