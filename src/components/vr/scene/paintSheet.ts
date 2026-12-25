/** Draws a `Sheet` on a canvas and reports what on it can be pressed. */
import { Caption } from '../../../../shared/vr/call';
import { Block } from '../../../../shared/vr/content';
import { clampLines, clampScroll, wrapText } from '../../../../shared/vr/placement';
import { Sheet } from '../../../../shared/vr/sheets';
import { Region } from './panel';
import { VrTheme } from './theme';

export const SHEET_WIDTH = 1600;
export const SHEET_HEIGHT = 1000;

const PAD = 72;
const SANS = 'Inter, system-ui, -apple-system, "Segoe UI", sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, Menlo, monospace';
const RADIUS = 36;
const BUTTON_H = 100;
const BUTTON_GAP = 20;
const SCROLL_W = 92;

export function sans(size: number, weight = 400): string {
  return `${weight} ${size}px ${SANS}`;
}

function box(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, fill: string, stroke?: string) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 3;
    ctx.stroke();
  }
}

/** Wraps, draws from `y` down, and returns the y below the last line. */
function write(
  ctx: CanvasRenderingContext2D,
  text: string,
  at: { x: number; y: number; width: number; size: number; leading?: number; max?: number; color: string; font: string; keepSpaces?: boolean }
): number {
  ctx.font = at.font;
  ctx.fillStyle = at.color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const all = wrapText(text, at.width, (t) => ctx.measureText(t).width, at.keepSpaces);
  const leading = at.size * (at.leading ?? 1.35);
  let y = at.y;
  for (const line of at.max ? clampLines(all, at.max) : all) {
    ctx.fillText(line, at.x, y + at.size);
    y += leading;
  }
  return y;
}

function drawBlock(ctx: CanvasRenderingContext2D, block: Block, x: number, top: number, width: number, theme: VrTheme, regions: Region[]): number {
  switch (block.type) {
    case 'heading':
      return write(ctx, block.text, { x, y: top + 14, width, size: 38, color: theme.soft, font: sans(38, 600) }) + 8;
    case 'text':
      return write(ctx, block.text, { x, y: top, width, size: 42, color: theme.tones[block.tone ?? 'plain'], font: sans(42) }) + 20;
    case 'bullet': {
      ctx.fillStyle = theme.tones[block.tone ?? 'plain'];
      ctx.beginPath();
      ctx.arc(x + 12, top + 30, 9, 0, Math.PI * 2);
      ctx.fill();
      return write(ctx, block.text, { x: x + 42, y: top, width: width - 42, size: 42, color: theme.tones[block.tone ?? 'plain'], font: sans(42) }) + 10;
    }
    case 'code':
      return drawCode(ctx, block, x, top, width, theme);
    case 'table':
      return drawTable(ctx, block.rows, x, top, width, theme);
    case 'task':
      return drawTasks(ctx, [block], x, top, width, theme, regions);
  }
}

type TaskBlock = Extract<Block, { type: 'task' }>;

/** Room for a progress bar only when some card in the run has one. */
const CARD_H = 196;
const CARD_H_PROGRESS = 240;
const CARD_GAP = 24;

/** Tasks as cards two abreast, so a glance takes in six; a lone one gets the whole width. */
function drawTasks(ctx: CanvasRenderingContext2D, tasks: TaskBlock[], x: number, top: number, width: number, theme: VrTheme, regions: Region[]): number {
  const columns = tasks.length > 1 ? 2 : 1;
  const w = (width - CARD_GAP * (columns - 1)) / columns;
  const cardH = tasks.some((task) => task.beads) ? CARD_H_PROGRESS : CARD_H;
  tasks.forEach((task, i) => {
    const left = x + (i % columns) * (w + CARD_GAP);
    const y = top + Math.floor(i / columns) * (cardH + CARD_GAP);
    const tone = theme.tones[task.tone];
    // Only a task that wants something is outlined in its colour.
    box(ctx, left + 2, y + 2, w - 4, cardH - 4, 28, theme.well, task.tone === 'waiting' || task.tone === 'bad' ? tone : undefined);
    const inner = w - 84;
    const titled = write(ctx, task.title, { x: left + 32, y: y + 22, width: inner, size: 42, leading: 1.18, max: 2, color: theme.ink, font: sans(42, 600) });
    const room = task.beads ? 1 : 2;
    write(ctx, task.detail, { x: left + 32, y: titled + 8, width: inner, size: 34, leading: 1.22, max: titled - y > 100 ? 1 : room, color: tone, font: sans(34, 500) });
    if (task.beads) drawProgress(ctx, task.beads.done, task.beads.total, left + 32, y + cardH - 38, inner, theme);
    regions.push({ x: left, y, w, h: cardH, action: { type: 'open-task', taskId: task.taskId } });
  });
  return top + Math.ceil(tasks.length / columns) * (cardH + CARD_GAP);
}

function drawProgress(ctx: CanvasRenderingContext2D, done: number, total: number, x: number, y: number, width: number, theme: VrTheme) {
  ctx.font = sans(34, 500);
  ctx.fillStyle = theme.soft;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${done} of ${total}`, x + width, y + 6);
  const bar = width - 140;
  box(ctx, x, y, bar, 12, 6, theme.rule);
  if (done > 0) box(ctx, x, y, Math.max(12, (bar * done) / total), 12, 6, theme.tones.good);
}

/** Runs of tasks are laid out together; everything else goes one under the other. */
function drawBlocks(ctx: CanvasRenderingContext2D, blocks: Block[], x: number, top: number, width: number, theme: VrTheme, regions: Region[]): number {
  let y = top;
  let run: TaskBlock[] = [];
  const flush = () => {
    if (run.length) y = drawTasks(ctx, run, x, y, width, theme, regions);
    run = [];
  };
  for (const block of blocks) {
    if (block.type === 'task') {
      run.push(block);
      continue;
    }
    flush();
    y = drawBlock(ctx, block, x, y, width, theme, regions);
  }
  flush();
  return y;
}

function drawCode(ctx: CanvasRenderingContext2D, block: Extract<Block, { type: 'code' }>, x: number, top: number, width: number, theme: VrTheme): number {
  const size = 35;
  const leading = size * 1.45;
  ctx.font = `400 ${size}px ${MONO}`;
  const rows = block.lines.flatMap((line) =>
    wrapText(line.text.replace(/\t/g, '  '), width - 48, (t) => ctx.measureText(t).width, true).map((text) => ({ text, kind: line.kind }))
  );
  const height = rows.length * leading + 36;
  box(ctx, x, top, width, height, 18, theme.well);
  ctx.textAlign = 'left';
  rows.forEach((row, i) => {
    const y = top + 18 + i * leading;
    const pair = row.kind === 'add' ? theme.add : row.kind === 'del' ? theme.del : undefined;
    if (pair) {
      ctx.fillStyle = pair[0];
      ctx.fillRect(x, y, width, leading);
    }
    ctx.fillStyle = pair ? pair[1] : row.kind === 'meta' ? theme.soft : theme.ink;
    ctx.fillText(row.text, x + 24, y + size);
  });
  return top + height + 24;
}

function drawTable(ctx: CanvasRenderingContext2D, rows: string[][], x: number, top: number, width: number, theme: VrTheme): number {
  const columns = Math.max(...rows.map((row) => row.length));
  const cell = width / columns;
  let y = top;
  rows.forEach((row, r) => {
    const font = sans(36, r === 0 ? 600 : 400);
    const color = r === 0 ? theme.soft : theme.ink;
    const bottom = Math.max(...row.map((text, c) => write(ctx, text, { x: x + c * cell, y: y + 12, width: cell - 24, size: 36, max: 3, color, font })), y + 40);
    ctx.fillStyle = theme.rule;
    ctx.fillRect(x, bottom + 10, width, 2);
    y = bottom + 12;
  });
  return y + 20;
}

export interface PaintedSheet {
  regions: Region[];
  /** Total height of the blocks and how much of it shows, for the thumbstick. */
  contentHeight: number;
  viewHeight: number;
}

/** `scroll` is in canvas pixels. */
export function paintSheet(ctx: CanvasRenderingContext2D, sheet: Sheet, theme: VrTheme, scroll: number): PaintedSheet {
  const regions: Region[] = [];
  box(ctx, 2, 2, SHEET_WIDTH - 4, SHEET_HEIGHT - 4, RADIUS, theme.paper, theme.edge);
  // The grip: anywhere that is not a button moves the sheet, this says so.
  box(ctx, SHEET_WIDTH / 2 - 90, 20, 180, 10, 5, theme.edge);

  const inner = SHEET_WIDTH - PAD * 2;
  let y = write(ctx, sheet.title, { x: PAD, y: 56, width: inner - 110, size: 62, leading: 1.15, max: 2, color: theme.ink, font: sans(62, 700) });
  if (sheet.subtitle) {
    y = write(ctx, sheet.subtitle, { x: PAD, y: y + 12, width: inner - 110, size: 38, max: 1, color: theme.tones[sheet.tone === 'plain' ? 'soft' : sheet.tone], font: sans(38, 500) });
  }
  const closeX = SHEET_WIDTH - PAD - 60;
  ctx.strokeStyle = theme.soft;
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(closeX + 16, 72);
  ctx.lineTo(closeX + 44, 100);
  ctx.moveTo(closeX + 44, 72);
  ctx.lineTo(closeX + 16, 100);
  ctx.stroke();
  regions.push({ x: closeX - 15, y: 41, w: 90, h: 90, action: { type: 'close', id: sheet.id } });

  const viewTop = y + 34;
  const footer = layoutButtons(ctx, sheet, inner);
  const viewBottom = SHEET_HEIGHT - (footer.height ? footer.height + 72 : 40);
  const viewHeight = viewBottom - viewTop;

  // Off-screen pass for the height: whether it scrolls decides how wide it is.
  const flow = (width: number, from: number, into: Region[]) =>
    drawBlocks(ctx, sheet.blocks, PAD, from, width, theme, into);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, 0, 0);
  ctx.clip();
  let contentHeight = flow(inner, 0, []);
  const scrolls = contentHeight > viewHeight;
  const width = scrolls ? inner - SCROLL_W - 20 : inner;
  if (scrolls) contentHeight = flow(width, 0, []);
  ctx.restore();

  const offset = clampScroll(scroll, contentHeight, viewHeight);
  const flowed: Region[] = [];
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, viewTop, SHEET_WIDTH, viewHeight);
  ctx.clip();
  flow(width, viewTop - offset, flowed);
  ctx.restore();
  // A row half under the edge can only be pressed where it can be seen.
  for (const region of flowed) {
    const top = Math.max(region.y, viewTop);
    const bottom = Math.min(region.y + region.h, viewBottom);
    if (bottom - top > 20) regions.push({ ...region, y: top, h: bottom - top });
  }

  if (scrolls) {
    const x = SHEET_WIDTH - PAD - SCROLL_W;
    const arrow = (top: number, up: boolean, on: boolean) => {
      box(ctx, x, top, SCROLL_W, SCROLL_W, 20, theme.well);
      ctx.strokeStyle = on ? theme.ink : theme.rule;
      ctx.lineWidth = 7;
      ctx.beginPath();
      const mid = top + SCROLL_W / 2;
      const d = up ? 9 : -9;
      ctx.moveTo(x + 24, mid + d);
      ctx.lineTo(x + SCROLL_W / 2, mid - d);
      ctx.lineTo(x + SCROLL_W - 24, mid + d);
      ctx.stroke();
      if (on) regions.push({ x, y: top, w: SCROLL_W, h: SCROLL_W, action: { type: 'scroll', by: (up ? -0.8 : 0.8) * viewHeight } });
    };
    arrow(viewTop, true, offset > 0);
    arrow(viewBottom - SCROLL_W, false, offset < contentHeight - viewHeight - 1);
  }

  if (footer.height) {
    const top = SHEET_HEIGHT - footer.height - 36;
    ctx.fillStyle = theme.rule;
    ctx.fillRect(PAD, top - 20, inner, 2);
    for (const { button, x, y: dy, w } of footer.places) {
      const main = button.look === 'main';
      const danger = button.look === 'danger';
      box(ctx, PAD + x, top + dy, w, BUTTON_H, 24, main ? theme.main : theme.well, main ? undefined : theme.edge);
      label(ctx, button.label, PAD + x + w / 2, top + dy + BUTTON_H / 2, w - 40, main ? theme.onMain : danger ? theme.tones.bad : theme.ink);
      regions.push({ x: PAD + x, y: top + dy, w, h: BUTTON_H, action: button.action });
    }
  }
  return { regions, contentHeight, viewHeight };
}

function label(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, width: number, color: string) {
  ctx.font = sans(42, 600);
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let shown = text;
  while (shown.length > 2 && ctx.measureText(shown).width > width) shown = `${shown.slice(0, -2).trimEnd()}…`;
  ctx.fillText(shown, cx, cy + 2);
}

function layoutButtons(ctx: CanvasRenderingContext2D, sheet: Sheet, inner: number) {
  ctx.font = sans(42, 600);
  let x = 0;
  let y = 0;
  const places = sheet.buttons.map((button) => {
    const w = Math.min(inner, Math.max(180, ctx.measureText(button.label).width + 88));
    if (x > 0 && x + w > inner) {
      x = 0;
      y += BUTTON_H + BUTTON_GAP;
    }
    const place = { button, x, y, w };
    x += w + BUTTON_GAP;
    return place;
  });
  return { places, height: places.length ? y + BUTTON_H : 0 };
}

export const CAPTION_WIDTH = 1500;
export const CAPTION_HEIGHT = 250;

export function paintCaption(ctx: CanvasRenderingContext2D, caption: Caption, theme: VrTheme, accent: string): Region[] {
  box(ctx, 0, 0, CAPTION_WIDTH, CAPTION_HEIGHT, 40, theme.paper);
  ctx.font = sans(40, 600);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = caption.bad ? theme.tones.bad : accent;
  ctx.fillText(caption.status, CAPTION_WIDTH / 2, 62, CAPTION_WIDTH - 80);
  const size = 50;
  ctx.font = sans(size, caption.fromUser ? 400 : 500);
  ctx.fillStyle = caption.bad ? theme.tones.bad : caption.fromUser ? theme.soft : theme.ink;
  // The newest words are the ones being said, so a long line keeps its end.
  const lines = wrapText(caption.text, CAPTION_WIDTH - 120, (t) => ctx.measureText(t).width).slice(-2);
  lines.forEach((line, i) => ctx.fillText(line, CAPTION_WIDTH / 2, (lines.length === 1 ? 156 : 134) + i * 64));
  return [];
}

export interface ControlsState {
  voiceOn: boolean;
  muted: boolean;
  night: boolean;
}

export const CONTROLS_WIDTH = 1500;
export const CONTROLS_HEIGHT = 140;

export function paintControls(ctx: CanvasRenderingContext2D, state: ControlsState, theme: VrTheme): Region[] {
  const buttons: { label: string; action: Region['action']; danger?: boolean }[] = [
    { label: 'All tasks', action: { type: 'overview' } },
    { label: !state.voiceOn ? 'Start voice' : state.muted ? 'Unmute' : 'Mute', action: { type: 'mute' } },
    { label: 'Recenter', action: { type: 'recenter' } },
    { label: state.night ? 'Day' : 'Night', action: { type: 'daylight' } },
    { label: 'End call', action: { type: 'end-call' }, danger: true }
  ];
  const gap = 18;
  const w = (CONTROLS_WIDTH - gap * (buttons.length - 1)) / buttons.length;
  return buttons.map(({ label: text, action, danger }, i) => {
    const x = i * (w + gap);
    const held = action.type === 'mute' && state.muted;
    box(ctx, x + 2, 2, w - 4, CONTROLS_HEIGHT - 4, 40, held ? theme.main : theme.paper, theme.edge);
    label(ctx, text, x + w / 2, CONTROLS_HEIGHT / 2, w - 30, held ? theme.onMain : danger ? theme.tones.bad : theme.ink);
    return { x, y: 0, w, h: CONTROLS_HEIGHT, action };
  });
}
