/**
 * Where things stand around the user, in metres, relative to their head at the
 * last recenter: x right, y up from eye level, z behind. Pure arithmetic, so
 * "within reach and never behind you" is something a test can hold.
 */
export interface Pose {
  x: number;
  y: number;
  z: number;
  /** Radians about the vertical axis; 0 faces the user from straight ahead. */
  yaw: number;
  /** Radians about the horizontal axis; negative lays it back like a lectern. */
  tilt: number;
  scale: number;
}

const FRONT_DISTANCE = 1.45;
const SIDE_DISTANCE = 1.65;
/** Degrees off centre for each place after the front one: left first, then right. */
const SIDE_ANGLES = [-50, 50, -92, 92];

export function posAt(angleDegrees: number, distance: number, y: number, scale: number, tilt = 0): Pose {
  const angle = (angleDegrees * Math.PI) / 180;
  return { x: Math.sin(angle) * distance, y, z: -Math.cos(angle) * distance, yaw: -angle, tilt, scale };
}

/** Pose for the sheet at `index` in the stage's front-first order. */
export function sheetPose(index: number): Pose {
  if (index <= 0) return posAt(0, FRONT_DISTANCE, 0, 1);
  const angle = SIDE_ANGLES[Math.min(index, SIDE_ANGLES.length) - 1]!;
  return posAt(angle, SIDE_DISTANCE, -0.02, 0.8);
}

/** The agent's line runs under the front sheet; captions sit beneath, controls nearer still. */
export const LINE_POSE: Pose = posAt(0, 1.35, -0.5, 1);
export const CAPTION_POSE: Pose = posAt(0, 1.3, -0.62, 1, -0.3);
export const CONTROLS_POSE: Pose = posAt(0, 1.05, -0.68, 1, -0.6);

/** The scroll offset kept inside its content. */
export function clampScroll(offset: number, contentHeight: number, viewHeight: number): number {
  return Math.max(0, Math.min(offset, Math.max(0, contentHeight - viewHeight)));
}

/** Greedy wrap by measured width. A word too long for a line is broken rather than overflowing. */
export function wrapText(text: string, maxWidth: number, measure: (text: string) => number, keepSpaces = false): string[] {
  const lines: string[] = [];
  let line = '';
  const words = keepSpaces ? text.match(/\s+|\S+/g) || [''] : text.split(/\s+/).filter(Boolean);
  for (let word of words) {
    const joined = keepSpaces || !line ? line + word : `${line} ${word}`;
    if (measure(joined) <= maxWidth) {
      line = joined;
      continue;
    }
    if (line.trim()) {
      lines.push(line);
      line = '';
    }
    while (word.length > 1 && measure(word) > maxWidth) {
      let fit = word.length - 1;
      while (fit > 1 && measure(word.slice(0, fit)) > maxWidth) fit--;
      lines.push(word.slice(0, fit));
      word = word.slice(fit);
    }
    line = word;
  }
  if (line || lines.length === 0) lines.push(line);
  return lines;
}

/** The same, cut to `max` lines with an ellipsis. */
export function clampLines(lines: string[], max: number): string[] {
  if (lines.length <= max) return lines;
  return [...lines.slice(0, max - 1), `${lines[max - 1]!.trimEnd()}…`];
}
