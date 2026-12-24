/** The two lights VR can be in. Colours only; sizes live with what they size. */
import { LineMood } from '../../../../shared/vr/call';
import { Tone } from '../../../../shared/vr/content';

export type Daylight = 'day' | 'night';

export interface VrTheme {
  /** Overhead, half way down, and at the horizon. */
  sky: [string, string, string];
  hills: [string, string];
  ground: string;
  ring: string;
  paper: string;
  ink: string;
  soft: string;
  rule: string;
  well: string;
  edge: string;
  main: string;
  onMain: string;
  tones: Record<Tone, string>;
  line: Record<LineMood, string>;
  news: string;
  add: [string, string];
  del: [string, string];
}

export const THEMES: Record<Daylight, VrTheme> = {
  day: {
    sky: ['#6fa8d6', '#b9d5e4', '#f8e6cb'],
    hills: ['#a8bccb', '#8ba3b3'],
    ground: '#d8cfba',
    ring: '#bfb49a',
    paper: '#fffdf8',
    ink: '#14203a',
    soft: '#46536d',
    rule: '#ddd6c8',
    well: '#f1ece0',
    edge: '#cbc2ae',
    main: '#14203a',
    onMain: '#fffdf8',
    tones: { plain: '#14203a', soft: '#46536d', waiting: '#9a4a06', running: '#1d4ed8', good: '#0b7550', bad: '#b01c36' },
    line: { listening: '#047857', hearing: '#047857', working: '#b45309', speaking: '#1d4ed8', muted: '#5b6475', off: '#5b6475' },
    news: '#0d8a5f',
    add: ['#dcf3e4', '#0b6b45'],
    del: ['#fbe0e2', '#a81e38']
  },
  night: {
    sky: ['#0d1533', '#26386e', '#d69a7e'],
    hills: ['#28366a', '#19234a'],
    ground: '#101831',
    ring: '#2a3763',
    paper: '#2a3a6b',
    ink: '#f1f5f9',
    soft: '#b8c3d4',
    rule: '#4a5d94',
    well: '#1e2b54',
    edge: '#5b70ad',
    main: '#f1f5f9',
    onMain: '#19234a',
    tones: { plain: '#f1f5f9', soft: '#b8c3d4', waiting: '#fcd34d', running: '#a9ccff', good: '#5ce0ae', bad: '#ff9aa8' },
    line: { listening: '#5eead4', hearing: '#5eead4', working: '#fcd34d', speaking: '#93c5fd', muted: '#94a3b8', off: '#94a3b8' },
    news: '#34d399',
    add: ['#123f3a', '#7ff0c4'],
    del: ['#4a2036', '#ffb3c0']
  }
};
