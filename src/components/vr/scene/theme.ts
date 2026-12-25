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
    sky: ['#4f93c4', '#a9cfe2', '#e3eff0'],
    hills: ['#9dbcc6', '#6f98a3'],
    ground: '#a9c2c1',
    ring: '#86a6a8',
    paper: '#fbfdfd',
    ink: '#0d2530',
    soft: '#3f5a66',
    rule: '#cddadd',
    well: '#e9f1f2',
    edge: '#b4c8cd',
    main: '#0f4c5c',
    onMain: '#ffffff',
    tones: { plain: '#0d2530', soft: '#3f5a66', waiting: '#8a4b00', running: '#0b57b8', good: '#0a6b48', bad: '#a81d33' },
    line: { listening: '#04684b', hearing: '#04684b', working: '#9a4d00', speaking: '#0b57b8', muted: '#4c5f69', off: '#4c5f69' },
    news: '#0a7d55',
    add: ['#d6f0e1', '#075c3d'],
    del: ['#f9dcdf', '#971a30']
  },
  night: {
    sky: ['#050d18', '#0e2a3d', '#3d7480'],
    hills: ['#1d4552', '#0f2b38'],
    ground: '#17333f',
    ring: '#2f5a67',
    paper: '#0c1d29',
    ink: '#f3f9fa',
    soft: '#adc3cc',
    rule: '#2a4554',
    well: '#162f3e',
    edge: '#35586a',
    main: '#d9f2f0',
    onMain: '#0a2530',
    tones: { plain: '#f3f9fa', soft: '#adc3cc', waiting: '#ffc861', running: '#8ecbff', good: '#74e3ab', bad: '#ff9d96' },
    line: { listening: '#74e3ab', hearing: '#74e3ab', working: '#ffc861', speaking: '#8ecbff', muted: '#8ba2ad', off: '#8ba2ad' },
    news: '#74e3ab',
    add: ['#123c35', '#8ff0c0'],
    del: ['#44232f', '#ffb9b4']
  }
};
