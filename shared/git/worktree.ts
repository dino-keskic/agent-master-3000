/**
 * Naming and placing a worktree.
 *
 * Two things a checkout is judged by: whether its name says what the work is,
 * and whether the folder it lands in is one everything else can reach. A ticket
 * answers the first outright — `WEB-1234` is the name the work already has
 * everywhere else — so it wins over anything guessed from the prompt.
 */

/** Branch/folder name for a new worktree, derived from the first prompt line. */
export function worktreeSlug(source: string, fallback = 'task'): string {
  const first = source.trim().split('\n')[0] || '';
  const withoutUrls = first.replace(/https?:\/\/\S+/gi, ' ');
  const slug = withoutUrls
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return slug || fallback;
}

/**
 * The name a worktree takes when the task is against tracked work.
 *
 * `ref` is the short reference the link carries — `WEB-1234`, `acme/web#9404`
 * — and only its tail identifies the ticket: the repository is already implied
 * by the checkout the branch lives in, so `acme/web#9404` becomes `9404`, kept
 * readable as `issue-9404` rather than a bare number.
 */
export function ticketSlug(ref: string, kind?: string): string | undefined {
  const trimmed = (ref || '').trim();
  if (!trimmed) return undefined;
  const numbered = /#(\d+)$/.exec(trimmed);
  if (numbered) return `${kind === 'pr' ? 'pr' : 'issue'}-${numbered[1]}`;
  const key = /([A-Za-z][A-Za-z0-9_]*-\d+)\s*$/.exec(trimmed);
  if (key) return key[1]!.toLowerCase().replace(/_/g, '-');
  return worktreeSlug(trimmed, '') || undefined;
}

/** What to call a new worktree: the ticket when there is one, else the text. */
export function worktreeName(
  ticket: { ref?: string; kind?: string } | undefined,
  text: string,
  fallback = 'task'
): string {
  return (ticket?.ref ? ticketSlug(ticket.ref, ticket.kind) : undefined) || worktreeSlug(text, fallback);
}

/**
 * The local branch a pull request is checked out as: its own name, except a
 * fork's, which is kept under the fork owner — forks are where branches called
 * `main` come from.
 */
export function pullRequestBranchName(head: { branch: string; forkOwner?: string }): string {
  return head.forkOwner ? `${head.forkOwner}/${head.branch}` : head.branch;
}

/**
 * The folder a pull request's checkout goes in: its branch, flattened —
 * `fix/plan-editor-cap` becomes `fix-plan-editor-cap` — so the folder and the
 * branch it holds read as the same thing. Case is kept; it is the branch's.
 */
export function branchFolder(branch: string): string | undefined {
  const folder = (branch || '')
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 60)
    .replace(/[-.]+$/g, '');
  return folder || undefined;
}

/**
 * `owner/repo` a remote fetches from on GitHub, lower-cased — from any of the
 * shapes `git remote -v` shows: `git@github.com:o/r.git`,
 * `https://github.com/o/r`, `ssh://git@github.com/o/r.git`.
 */
export function githubRepoOfRemote(url: string): string | undefined {
  const match = /github\.com[:/]+([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/i.exec((url || '').trim());
  return match?.[1]?.toLowerCase();
}

/**
 * The remote a pull request on `repo` is fetched through, `origin` first when
 * more than one points there. None when the checkout is of another repository
 * — a PR pasted into the wrong project has no branch here to check out.
 */
export function remoteForRepo(remotes: { name: string; url: string }[], repo: string): string | undefined {
  const wanted = repo.toLowerCase();
  const matching = remotes.filter((remote) => githubRepoOfRemote(remote.url) === wanted).map((remote) => remote.name);
  return matching.includes('origin') ? 'origin' : matching[0];
}

/**
 * Each remote's URL, from `git config --get-regexp '^remote\..*\.url$'`. The
 * config as written rather than `git remote -v`, which shows URLs after any
 * `insteadOf` rewrite — a mirror there would hide that it is GitHub's repo.
 */
export function parseRemotes(out: string): { name: string; url: string }[] {
  const remotes: { name: string; url: string }[] = [];
  for (const line of out.split('\n')) {
    const match = /^remote\.(.+)\.url\s+(\S+)\s*$/.exec(line.trim());
    if (match) remotes.push({ name: match[1]!, url: match[2]! });
  }
  return remotes;
}

export function worktreeBranch(slug: string): string {
  return `acp/${slug}`;
}

/** Legacy in-repo/sibling directory name, still recognized for existing checkouts. */
export const WORKTREE_DIR = '.worktrees';

function stripTrailingSlashes(p: string): string {
  const trimmed = (p || '').trim();
  return trimmed.length > 1 ? trimmed.replace(/[\\/]+$/, '') : trimmed;
}

/**
 * Deterministic 6-character FNV-1a hex hash of a repo path, pure JS so
 * browser and server agree without pulling in `node:crypto`.
 */
function shortPathHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0').slice(0, 6);
}

/**
 * Per-repository subfolder name under the central worktrees directory:
 * `<repo-name>-<6-hex-hash>` so two repos with the same basename never collide.
 */
export function worktreeRepoBucket(repoRoot: string): string {
  const normalized = stripTrailingSlashes(repoRoot);
  const seg = normalized.split(/[\\/]/).filter(Boolean).pop() || 'repo';
  const clean = seg
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 40)
    .replace(/[-.]+$/g, '');
  return `${clean || 'repo'}-${shortPathHash(normalized)}`;
}

/** The folder inside `worktreesRoot` holding every checkout of `repoRoot`. */
export function worktreeRepoDir(worktreesRoot: string, repoRoot: string): string {
  return `${stripTrailingSlashes(worktreesRoot)}/${worktreeRepoBucket(repoRoot)}`;
}

/**
 * The folder a new worktree is cut into: outside the repository, under the
 * configured `worktreesRoot` (`<worktreesRoot>/<repoName>-<hash>/<slug>`).
 */
export function worktreePath(worktreesRoot: string, repoRoot: string, slug: string): string {
  return `${worktreeRepoDir(worktreesRoot, repoRoot)}/${slug}`;
}

/**
 * Extract the short worktree name from a cwd, whether it lives in the central
 * worktrees directory, a legacy `.worktrees/` checkout, or OpenCode's own dir.
 */
export function worktreeNameFromPath(
  cwd: string,
  projectRoot?: string,
  worktreesRoot?: string
): string | undefined {
  if (!cwd) return undefined;
  const normalized = stripTrailingSlashes(cwd);
  const root = projectRoot ? stripTrailingSlashes(projectRoot) : undefined;
  if (root && normalized === root) return undefined;

  if (worktreesRoot) {
    const base = stripTrailingSlashes(worktreesRoot);
    if (base && normalized.startsWith(`${base}/`)) {
      const parts = normalized.slice(base.length + 1).split('/').filter(Boolean);
      if (parts.length >= 2) return parts[1];
    }
  }

  const central = /\/agent-master-3000\/worktrees\/[^/]+\/([^/]+)(?:\/|$)/.exec(normalized);
  if (central) return central[1];

  const legacy = /\.worktrees\/([^/]+)(?:\/|$)/.exec(normalized);
  if (legacy) return legacy[1];

  const oc = /\/opencode\/worktree\/[^/]+\/([^/]+)(?:\/|$)/.exec(normalized);
  if (oc) return oc[1];

  return undefined;
}

/**
 * True when `cwd` is inside a worktree belonging to `repoRoot`, covering the
 * central worktrees directory as well as legacy `.worktrees` layouts.
 */
export function isWorktreeOfRepo(cwd: string, repoRoot: string, worktreesRoot?: string): boolean {
  const folder = stripTrailingSlashes(cwd);
  const root = stripTrailingSlashes(repoRoot);
  if (!folder || !root) return false;

  if (worktreesRoot) {
    const repoDir = worktreeRepoDir(worktreesRoot, root);
    if (folder === repoDir || folder.startsWith(`${repoDir}/`)) return true;
  }

  const bucket = worktreeRepoBucket(root);
  const escapedBucket = bucket.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (new RegExp(`/agent-master-3000/worktrees/${escapedBucket}(?:/|$)`).test(folder)) {
    return true;
  }

  return folder.startsWith(`${root}/${WORKTREE_DIR}/`) || folder.startsWith(`${root}${WORKTREE_DIR}/`);
}

export interface WorktreeEntry {
  path: string;
  head?: string;
  /** Short branch name, absent when the checkout is detached or bare. */
  branch?: string;
  detached: boolean;
  bare: boolean;
  prunable: boolean;
}

/**
 * Entries from `git worktree list --porcelain`, main worktree first.
 *
 * Records are blank-line separated and every record opens with `worktree <path>`,
 * so a `worktree` line both starts a record and flushes the previous one — that
 * tolerates the trailing newline being trimmed away by the caller.
 */
export function parseWorktreeList(out: string): WorktreeEntry[] {
  const entries: WorktreeEntry[] = [];
  let current: WorktreeEntry | null = null;

  for (const raw of out.split('\n')) {
    const line = raw.trimEnd();
    if (!line) continue;
    const sep = line.indexOf(' ');
    const key = sep === -1 ? line : line.slice(0, sep);
    const value = sep === -1 ? '' : line.slice(sep + 1).trim();

    if (key === 'worktree') {
      if (current) entries.push(current);
      current = { path: value, detached: false, bare: false, prunable: false };
      continue;
    }
    if (!current) continue;

    if (key === 'HEAD') current.head = value;
    else if (key === 'branch') current.branch = value.replace(/^refs\/heads\//, '');
    else if (key === 'detached') current.detached = true;
    else if (key === 'bare') current.bare = true;
    else if (key === 'prunable') current.prunable = true;
  }
  if (current) entries.push(current);

  return entries.filter(e => e.path);
}

/** Paths from `git status --porcelain`. Renames keep the destination. */
export function parseGitPorcelain(out: string): string[] {
  const files: string[] = [];
  for (const raw of out.split('\n')) {
    if (raw.length < 4) continue;
    let filePath = raw.slice(3).trim();
    if (filePath.startsWith('"') && filePath.endsWith('"')) {
      filePath = filePath.slice(1, -1).replace(/\\"/g, '"');
    }
    const arrow = filePath.lastIndexOf(' -> ');
    if (arrow >= 0) filePath = filePath.slice(arrow + 4);
    if (filePath) files.push(filePath);
  }
  return files;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function folderBasename(p: string): string {
  const normalized = stripTrailingSlashes(p);
  return normalized.split(/[\\/]/).filter(Boolean).pop() || normalized;
}

function matchesToken(haystack: string | undefined, slug: string): boolean {
  if (!haystack || !slug) return false;
  const pattern = new RegExp(`(?<![a-z0-9])${escapeRegExp(slug)}(?![a-z0-9])`, 'i');
  return pattern.test(haystack);
}

export interface FindMatchingWorktreeOptions {
  ticket?: { ref?: string; kind?: string };
  prBranch?: string;
  mainPath?: string;
  taskCwds?: string[];
}

/**
 * Find an existing usable checkout matching a linked ticket or GitHub PR.
 *
 * Checks in priority order: exact PR branch, PR branch folder, exact board
 * branch/folder for the ticket, token match in branch/folder name, then any
 * non-main checkout already used by a task linked to the same ticket/PR.
 */
export function findMatchingWorktree(
  checkouts: WorktreeEntry[],
  opts: FindMatchingWorktreeOptions
): WorktreeEntry | undefined {
  const usable = checkouts.filter((w) => !w.bare && !w.prunable);
  if (usable.length === 0) return undefined;

  const mainNorm = opts.mainPath ? stripTrailingSlashes(opts.mainPath) : undefined;
  const isMain = (w: WorktreeEntry) => !!mainNorm && stripTrailingSlashes(w.path) === mainNorm;
  const nonMain = usable.filter((w) => !isMain(w));

  if (opts.prBranch) {
    const exactPr = usable.find((w) => w.branch === opts.prBranch);
    if (exactPr) return exactPr;

    const folder = branchFolder(opts.prBranch);
    if (folder) {
      const byPrFolder = nonMain.find((w) => folderBasename(w.path) === folder);
      if (byPrFolder) return byPrFolder;
    }
  }

  const slug = opts.ticket?.ref ? ticketSlug(opts.ticket.ref, opts.ticket.kind) : undefined;
  if (slug) {
    const expectedBranch = worktreeBranch(slug).toLowerCase();
    const exactTicket = nonMain.find(
      (w) => w.branch?.toLowerCase() === expectedBranch || folderBasename(w.path).toLowerCase() === slug
    );
    if (exactTicket) return exactTicket;

    const branchToken =
      nonMain.find((w) => matchesToken(w.branch, slug))
      || usable.find((w) => matchesToken(w.branch, slug));
    if (branchToken) return branchToken;

    const folderToken = nonMain.find((w) => matchesToken(folderBasename(w.path), slug));
    if (folderToken) return folderToken;
  }

  if (opts.taskCwds && opts.taskCwds.length > 0) {
    const wanted = new Set(opts.taskCwds.map(stripTrailingSlashes).filter(Boolean));
    const byTask = nonMain.find((w) => wanted.has(stripTrailingSlashes(w.path)));
    if (byTask) return byTask;
  }

  return undefined;
}

export type WorktreeAutoMode = 'none' | 'new' | 'existing';

export interface ManualWorktreeChoice {
  scopeKey: string;
  createNew: boolean;
  target?: string;
}

/**
 * Identity of the current project + linked ticket/PR context so manual picker
 * overrides stick while editing that item, and reset if the user switches
 * project or links a different ticket/PR.
 */
export function worktreeScopeKey(
  projectPath?: string,
  ticket?: { ref?: string; kind?: string },
  pr?: { repo: string; number: number }
): string {
  return [
    stripTrailingSlashes(projectPath || ''),
    pr ? `pr:${pr.repo.toLowerCase()}#${pr.number}` : '',
    ticket?.ref ? `${ticket.kind || 'ticket'}:${ticket.ref.toLowerCase()}` : ''
  ].join('|');
}

export interface ResolveWorktreeSelectionInput {
  isRepo: boolean;
  mainPath?: string;
  projectPath?: string;
  checkouts: WorktreeEntry[];
  preferredPath?: string;
  ticket?: { ref?: string; kind?: string };
  pullRequest?: { repo: string; number: number };
  prBranch?: string;
  taskCwds?: string[];
  manual: ManualWorktreeChoice | null;
}

export interface ResolvedWorktreeSelection {
  target: string;
  createNew: boolean;
  autoMode: WorktreeAutoMode;
  matchedWorktree?: WorktreeEntry;
  scopeKey: string;
}

/**
 * Pure render-time derivation of which checkout (or "New worktree") should be
 * active for a composer/move picker.
 */
export function resolveWorktreeSelection(input: ResolveWorktreeSelectionInput): ResolvedWorktreeSelection {
  const scopeKey = worktreeScopeKey(input.projectPath, input.ticket, input.pullRequest);
  const usable = input.checkouts.filter((w) => !w.bare && !w.prunable);
  const defaultTarget =
    usable.find((w) => w.path === input.preferredPath)?.path
    || usable.find((w) => w.path === input.mainPath)?.path
    || input.projectPath
    || '';

  if (input.manual && input.manual.scopeKey === scopeKey) {
    if (input.manual.createNew && input.isRepo) {
      return { target: input.manual.target || defaultTarget, createNew: true, autoMode: 'none', scopeKey };
    }
    return { target: input.manual.target || defaultTarget, createNew: false, autoMode: 'none', scopeKey };
  }

  const hasTrackedWork = Boolean(input.ticket?.ref || input.pullRequest);
  if (input.isRepo && hasTrackedWork) {
    const matched = findMatchingWorktree(usable, {
      ticket: input.ticket,
      prBranch: input.prBranch,
      mainPath: input.mainPath,
      taskCwds: input.taskCwds
    });
    if (matched) {
      return {
        target: matched.path,
        createNew: false,
        autoMode: 'existing',
        matchedWorktree: matched,
        scopeKey
      };
    }
    return { target: defaultTarget, createNew: true, autoMode: 'new', scopeKey };
  }

  return { target: defaultTarget, createNew: false, autoMode: 'none', scopeKey };
}
