/**
 * Pure models, input normalization, and bounded eviction for VR spatial visuals.
 *
 * Agents and the Voice Manager push interactive 3D visuals (graphs, code/diffs,
 * charts, checklists, cards) through `POST /api/vr/visuals` or the `present_visual`
 * MCP tool. Kept pure and clock-injected here so routes and unit tests share one
 * validation path.
 */

export type VrVisualKind = 'graph' | 'code' | 'chart' | 'checklist' | 'card';
export type VrVisualSlot = 'center' | 'left' | 'right' | 'float';
export type VrGraphNodeStatus = 'idle' | 'running' | 'done' | 'warn' | 'error';
export type VrCodeLineKind = 'ctx' | 'add' | 'del';
export type VrChecklistStatus = 'pending' | 'in_progress' | 'done' | 'failed';

export interface VrGraphNode {
  id: string;
  label: string;
  group?: string;
  status?: VrGraphNodeStatus;
  detail?: string;
}

export interface VrGraphEdge {
  from: string;
  to: string;
  label?: string;
}

export interface VrCodeLine {
  kind: VrCodeLineKind;
  text: string;
  lineNumber?: number;
}

export interface VrChartItem {
  label: string;
  value: number;
  max?: number;
  unit?: string;
  color?: string;
}

export interface VrChecklistItem {
  label: string;
  status: VrChecklistStatus;
  detail?: string;
}

export interface VrMetricItem {
  label: string;
  value: string;
}

export interface VrVisual {
  id: string;
  kind: VrVisualKind;
  title: string;
  summary?: string;
  taskId?: string;
  slot?: VrVisualSlot;
  updatedAt: number;
  graph?: {
    nodes: VrGraphNode[];
    edges: VrGraphEdge[];
  };
  code?: {
    language?: string;
    filePath?: string;
    lines: VrCodeLine[];
  };
  chart?: {
    series: VrChartItem[];
  };
  checklist?: {
    items: VrChecklistItem[];
  };
  card?: {
    subtitle?: string;
    body: string;
    metrics?: VrMetricItem[];
    highlights?: string[];
  };
}

export const MAX_VR_VISUALS = 12;
export const MAX_GRAPH_NODES = 32;
export const MAX_GRAPH_EDGES = 64;
export const MAX_CODE_LINES = 120;
export const MAX_CHART_ITEMS = 12;
export const MAX_CHECKLIST_ITEMS = 24;
const MAX_CARD_METRICS = 8;
const MAX_CARD_HIGHLIGHTS = 10;

const VISUAL_KINDS = new Set<VrVisualKind>(['graph', 'code', 'chart', 'checklist', 'card']);
const VISUAL_SLOTS = new Set<VrVisualSlot>(['center', 'left', 'right', 'float']);
const GRAPH_STATUSES = new Set<VrGraphNodeStatus>(['idle', 'running', 'done', 'warn', 'error']);
const CHECKLIST_STATUSES = new Set<VrChecklistStatus>(['pending', 'in_progress', 'done', 'failed']);
const CODE_KINDS = new Set<VrCodeLineKind>(['ctx', 'add', 'del']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function trimmed(value: unknown, maxLen?: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const clean = value.trim();
  if (!clean) return undefined;
  return maxLen && clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

export function isVrVisualKind(value: unknown): value is VrVisualKind {
  return typeof value === 'string' && VISUAL_KINDS.has(value as VrVisualKind);
}

export function isVrVisualSlot(value: unknown): value is VrVisualSlot {
  return typeof value === 'string' && VISUAL_SLOTS.has(value as VrVisualSlot);
}

/** Parses raw source text or unified diff hunks into classified VR code lines. */
export function parseCodeLines(rawText: string, max = MAX_CODE_LINES): VrCodeLine[] {
  const split = rawText.replace(/\r\n/g, '\n').split('\n');
  // Drop a single trailing empty line left by final newline.
  if (split.length > 1 && split[split.length - 1] === '') split.pop();
  const lines: VrCodeLine[] = [];
  for (let i = 0; i < split.length && lines.length < max; i += 1) {
    const rawLine = split[i] ?? '';
    let kind: VrCodeLineKind = 'ctx';
    if (rawLine.startsWith('+') && !rawLine.startsWith('+++')) {
      kind = 'add';
    } else if (rawLine.startsWith('-') && !rawLine.startsWith('---')) {
      kind = 'del';
    }
    lines.push({
      kind,
      text: rawLine.length > 220 ? `${rawLine.slice(0, 219)}…` : rawLine,
      lineNumber: i + 1
    });
  }
  return lines;
}

function normalizeGraph(raw: unknown): { ok: true; graph: NonNullable<VrVisual['graph']> } | { ok: false; error: string } {
  if (!isRecord(raw) || !Array.isArray(raw.nodes)) {
    return { ok: false, error: 'A graph visual requires `graph.nodes`.' };
  }
  const nodes: VrGraphNode[] = [];
  const seen = new Set<string>();
  for (const item of raw.nodes) {
    if (nodes.length >= MAX_GRAPH_NODES) break;
    if (!isRecord(item)) continue;
    const id = trimmed(item.id, 64);
    const label = trimmed(item.label, 80) ?? id;
    if (!id || !label || seen.has(id)) continue;
    seen.add(id);
    const status = typeof item.status === 'string' && GRAPH_STATUSES.has(item.status as VrGraphNodeStatus)
      ? (item.status as VrGraphNodeStatus)
      : undefined;
    nodes.push({
      id,
      label,
      ...(trimmed(item.group, 40) ? { group: trimmed(item.group, 40) } : {}),
      ...(status ? { status } : {}),
      ...(trimmed(item.detail, 280) ? { detail: trimmed(item.detail, 280) } : {})
    });
  }
  if (nodes.length === 0) {
    return { ok: false, error: 'A graph visual requires at least one valid node with an `id`.' };
  }

  const edges: VrGraphEdge[] = [];
  if (Array.isArray(raw.edges)) {
    for (const item of raw.edges) {
      if (edges.length >= MAX_GRAPH_EDGES) break;
      if (!isRecord(item)) continue;
      const from = trimmed(item.from, 64);
      const to = trimmed(item.to, 64);
      if (!from || !to || !seen.has(from) || !seen.has(to)) continue;
      const label = trimmed(item.label, 48);
      edges.push({ from, to, ...(label ? { label } : {}) });
    }
  }
  return { ok: true, graph: { nodes, edges } };
}

function normalizeCode(raw: unknown): { ok: true; code: NonNullable<VrVisual['code']> } | { ok: false; error: string } {
  if (typeof raw === 'string') {
    const lines = parseCodeLines(raw, MAX_CODE_LINES);
    if (lines.length === 0) return { ok: false, error: 'A code visual requires non-empty code lines.' };
    return { ok: true, code: { lines } };
  }
  if (!isRecord(raw)) {
    return { ok: false, error: 'A code visual requires `code.lines` or `code.content`.' };
  }
  const language = trimmed(raw.language, 32);
  const filePath = trimmed(raw.filePath, 180);

  let lines: VrCodeLine[] = [];
  if (Array.isArray(raw.lines)) {
    for (let i = 0; i < raw.lines.length && lines.length < MAX_CODE_LINES; i += 1) {
      const entry = raw.lines[i];
      if (typeof entry === 'string') {
        lines.push({ kind: 'ctx', text: entry.slice(0, 220), lineNumber: i + 1 });
        continue;
      }
      if (!isRecord(entry) || typeof entry.text !== 'string') continue;
      const kind = typeof entry.kind === 'string' && CODE_KINDS.has(entry.kind as VrCodeLineKind)
        ? (entry.kind as VrCodeLineKind)
        : 'ctx';
      const lineNumber = typeof entry.lineNumber === 'number' && Number.isFinite(entry.lineNumber)
        ? Math.trunc(entry.lineNumber)
        : undefined;
      lines.push({
        kind,
        text: entry.text.length > 220 ? `${entry.text.slice(0, 219)}…` : entry.text,
        ...(lineNumber !== undefined ? { lineNumber } : {})
      });
    }
  } else if (typeof raw.content === 'string') {
    lines = parseCodeLines(raw.content, MAX_CODE_LINES);
  }

  if (lines.length === 0) {
    return { ok: false, error: 'A code visual requires at least one line in `code.lines` or `code.content`.' };
  }
  return {
    ok: true,
    code: {
      ...(language ? { language } : {}),
      ...(filePath ? { filePath } : {}),
      lines
    }
  };
}

function normalizeChart(raw: unknown): { ok: true; chart: NonNullable<VrVisual['chart']> } | { ok: false; error: string } {
  if (!isRecord(raw) || !Array.isArray(raw.series)) {
    return { ok: false, error: 'A chart visual requires `chart.series`.' };
  }
  const series: VrChartItem[] = [];
  for (const entry of raw.series) {
    if (series.length >= MAX_CHART_ITEMS) break;
    if (!isRecord(entry)) continue;
    const label = trimmed(entry.label, 48);
    if (!label || typeof entry.value !== 'number' || !Number.isFinite(entry.value)) continue;
    const max = typeof entry.max === 'number' && Number.isFinite(entry.max) && entry.max > 0 ? entry.max : undefined;
    const unit = trimmed(entry.unit, 16);
    const color = trimmed(entry.color, 24);
    series.push({
      label,
      value: entry.value,
      ...(max !== undefined ? { max } : {}),
      ...(unit ? { unit } : {}),
      ...(color ? { color } : {})
    });
  }
  if (series.length === 0) {
    return { ok: false, error: 'A chart visual requires at least one finite series item.' };
  }
  return { ok: true, chart: { series } };
}

function normalizeChecklist(raw: unknown): { ok: true; checklist: NonNullable<VrVisual['checklist']> } | { ok: false; error: string } {
  if (!isRecord(raw) || !Array.isArray(raw.items)) {
    return { ok: false, error: 'A checklist visual requires `checklist.items`.' };
  }
  const items: VrChecklistItem[] = [];
  for (const entry of raw.items) {
    if (items.length >= MAX_CHECKLIST_ITEMS) break;
    if (typeof entry === 'string') {
      const label = trimmed(entry, 120);
      if (label) items.push({ label, status: 'pending' });
      continue;
    }
    if (!isRecord(entry)) continue;
    const label = trimmed(entry.label, 120);
    if (!label) continue;
    const status = typeof entry.status === 'string' && CHECKLIST_STATUSES.has(entry.status as VrChecklistStatus)
      ? (entry.status as VrChecklistStatus)
      : 'pending';
    const detail = trimmed(entry.detail, 180);
    items.push({ label, status, ...(detail ? { detail } : {}) });
  }
  if (items.length === 0) {
    return { ok: false, error: 'A checklist visual requires at least one item.' };
  }
  return { ok: true, checklist: { items } };
}

function normalizeCard(raw: unknown, fallbackSummary?: string): { ok: true; card: NonNullable<VrVisual['card']> } | { ok: false; error: string } {
  const rec = isRecord(raw) ? raw : {};
  const body = trimmed(rec.body, 1600) ?? fallbackSummary;
  if (!body) {
    return { ok: false, error: 'A card visual requires `card.body` or `summary`.' };
  }
  const subtitle = trimmed(rec.subtitle, 120);
  const metrics: VrMetricItem[] = [];
  if (Array.isArray(rec.metrics)) {
    for (const entry of rec.metrics) {
      if (metrics.length >= MAX_CARD_METRICS) break;
      if (!isRecord(entry)) continue;
      const label = trimmed(entry.label, 40);
      const value = typeof entry.value === 'number' && Number.isFinite(entry.value)
        ? String(entry.value)
        : trimmed(entry.value, 48);
      if (label && value) metrics.push({ label, value });
    }
  }
  const highlights: string[] = [];
  if (Array.isArray(rec.highlights)) {
    for (const entry of rec.highlights) {
      if (highlights.length >= MAX_CARD_HIGHLIGHTS) break;
      const text = trimmed(entry, 140);
      if (text) highlights.push(text);
    }
  }
  return {
    ok: true,
    card: {
      ...(subtitle ? { subtitle } : {}),
      body,
      ...(metrics.length ? { metrics } : {}),
      ...(highlights.length ? { highlights } : {})
    }
  };
}

/**
 * Validates and normalizes an untrusted visual payload from HTTP or MCP into a
 * bounded `VrVisual` snapshot.
 */
export function normalizeVisualInput(
  raw: unknown,
  now: number,
  fallbackId: string,
  fallbackTaskId?: string
): { ok: true; visual: VrVisual } | { ok: false; error: string } {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Visual payload must be a JSON object.' };
  }
  if (!isVrVisualKind(raw.kind)) {
    return { ok: false, error: 'Visual `kind` must be one of: graph, code, chart, checklist, card.' };
  }
  const title = trimmed(raw.title, 100);
  if (!title) {
    return { ok: false, error: 'Visual `title` must be a non-empty string.' };
  }

  const id = trimmed(raw.id, 80) ?? fallbackId;
  const summary = trimmed(raw.summary, 280);
  const taskId = trimmed(raw.taskId, 64) ?? trimmed(fallbackTaskId, 64);
  const slot = isVrVisualSlot(raw.slot) ? raw.slot : undefined;

  const base: VrVisual = {
    id,
    kind: raw.kind,
    title,
    updatedAt: now,
    ...(summary ? { summary } : {}),
    ...(taskId ? { taskId } : {}),
    ...(slot ? { slot } : {})
  };

  if (raw.kind === 'graph') {
    const res = normalizeGraph(raw.graph);
    return res.ok ? { ok: true, visual: { ...base, graph: res.graph } } : res;
  }
  if (raw.kind === 'code') {
    const res = normalizeCode(raw.code);
    return res.ok ? { ok: true, visual: { ...base, code: res.code } } : res;
  }
  if (raw.kind === 'chart') {
    const res = normalizeChart(raw.chart);
    return res.ok ? { ok: true, visual: { ...base, chart: res.chart } } : res;
  }
  if (raw.kind === 'checklist') {
    const res = normalizeChecklist(raw.checklist);
    return res.ok ? { ok: true, visual: { ...base, checklist: res.checklist } } : res;
  }
  const res = normalizeCard(raw.card, summary);
  return res.ok ? { ok: true, visual: { ...base, card: res.card } } : res;
}

/** Inserts or updates a visual by id, evicting oldest entries past `max`. */
export function upsertVisual(list: readonly VrVisual[], visual: VrVisual, max = MAX_VR_VISUALS): VrVisual[] {
  const cap = Math.max(1, max);
  const idx = list.findIndex((item) => item.id === visual.id);
  const next = idx >= 0
    ? list.map((item, i) => (i === idx ? visual : item))
    : [...list, visual];

  if (next.length <= cap) return next;

  // Evict oldest updatedAt entries while preserving relative order of kept visuals.
  const keepCount = cap;
  const byRecency = [...next]
    .map((item, index) => ({ item, index }))
    .sort((a, b) => (b.item.updatedAt - a.item.updatedAt) || (b.index - a.index))
    .slice(0, keepCount);
  const keptIndices = new Set(byRecency.map((entry) => entry.index));
  return next.filter((_, index) => keptIndices.has(index));
}

/** Removes a visual by id and reports whether an entry was dropped. */
export function removeVisual(list: readonly VrVisual[], id: string): { visuals: VrVisual[]; removed: boolean } {
  const next = list.filter((item) => item.id !== id);
  return { visuals: next, removed: next.length !== list.length };
}
