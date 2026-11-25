// The tokens of styles/tokens.css that JavaScript needs: xterm.js and the log viewer take
// values, not CSS variables, and the tests check contrast on them. `palette.test.ts` compares
// this copy with the stylesheet, so neither can change alone. Also the arithmetic of contrast.

import type { ISearchDecorationOptions } from '@xterm/addon-search';
import type { ITheme } from '@xterm/xterm';
import type { TextSize, Theme } from './theme.svelte';

/** The tokens of one theme, by the name of their CSS variable; alpha ones as `rgb(r g b / n%)`. */
export interface Tokens {
  readonly ground: string;
  readonly side: string;
  readonly card: string;
  readonly 'selected-base': string;
  readonly 'selected-side': string;
  readonly hover: string;
  readonly pressed: string;
  readonly line: string;
  readonly 'line-strong': string;
  readonly fg: string;
  readonly 'fg-nav': string;
  readonly 'fg-muted': string;
  readonly 'fg-faint': string;
  readonly primary: string;
  readonly 'primary-hover': string;
  readonly 'on-primary': string;
  readonly 'attention-text': string;
  readonly 'attention-fill': string;
  readonly 'edge-attention': string;
  readonly 'ok-text': string;
  readonly 'ok-fill': string;
  readonly 'edge-ok': string;
  readonly 'error-text': string;
  readonly 'error-fill': string;
  readonly thumb: string;
  readonly 'thumb-hover': string;
  readonly 'syn-keyword': string;
  readonly 'syn-string': string;
  readonly 'syn-number': string;
  readonly 'syn-comment': string;
  readonly 'editor-selection': string;
}

export const TOKENS: Readonly<Record<Theme, Tokens>> = {
  dark: {
    ground: '#000000',
    side: '#0a0a0a',
    card: '#101010',
    'selected-base': '#1c1c1c',
    'selected-side': '#1c1c1c',
    hover: 'rgb(255 255 255 / 6%)',
    pressed: 'rgb(255 255 255 / 10%)',
    line: '#232323',
    'line-strong': '#3a3a3a',
    fg: '#f5f5f5',
    'fg-nav': '#d4d4d4',
    'fg-muted': '#b0b0b0',
    'fg-faint': '#8c8c8c',
    primary: '#f5f5f5',
    'primary-hover': '#d8d8d8',
    'on-primary': '#000000',
    'attention-text': '#f0b03f',
    'attention-fill': '#f0b03f',
    'edge-attention': 'transparent',
    'ok-text': '#4cc38a',
    'ok-fill': '#4cc38a',
    'edge-ok': 'transparent',
    'error-text': '#f2776c',
    'error-fill': '#f2776c',
    thumb: 'rgb(255 255 255 / 18%)',
    'thumb-hover': 'rgb(255 255 255 / 30%)',
    'syn-keyword': '#c4a7ff',
    'syn-string': '#8fd9b0',
    'syn-number': '#f0c27a',
    'syn-comment': '#8c8c8c',
    'editor-selection': 'rgb(255 255 255 / 14%)',
  },
  light: {
    ground: '#eef0f2',
    side: '#e2e6e9',
    card: '#f8f9fa',
    'selected-base': '#dde2e6',
    'selected-side': '#d0d7dd',
    hover: 'rgb(0 0 0 / 5%)',
    pressed: 'rgb(0 0 0 / 9%)',
    line: '#d0d6db',
    'line-strong': '#adb6bf',
    fg: '#14181c',
    'fg-nav': '#2a3138',
    'fg-muted': '#48515a',
    'fg-faint': '#525c66',
    primary: '#14181c',
    'primary-hover': '#33363a',
    'on-primary': '#eef0f2',
    'attention-text': '#825200',
    'attention-fill': '#e8a51f',
    'edge-attention': '#b0770e',
    'ok-text': '#156b39',
    'ok-fill': '#2c9a5c',
    'edge-ok': '#1f8049',
    'error-text': '#b02a19',
    'error-fill': '#b02a19',
    thumb: 'rgb(0 0 0 / 20%)',
    'thumb-hover': 'rgb(0 0 0 / 34%)',
    'syn-keyword': '#6d35c9',
    'syn-string': '#036a34',
    'syn-number': '#805202',
    'syn-comment': '#525c66',
    'editor-selection': 'rgb(0 0 0 / 11%)',
  },
};

/** The 16 terminal colours: black, red, green, yellow, blue, magenta, cyan, white, then bright. */
export const ANSI: Readonly<Record<Theme, readonly string[]>> = {
  dark: [
    '#3a3a3a',
    '#f2776c',
    '#4cc38a',
    '#f0b03f',
    '#5b9dff',
    '#c58bff',
    '#3fb5ac',
    '#d4d4d4',
    '#8c8c8c',
    '#ff9c92',
    '#7fdcae',
    '#f7cb7c',
    '#93bfff',
    '#dab5ff',
    '#7bd3cb',
    '#f5f5f5',
  ],
  light: [
    '#14181c',
    '#b02a19',
    '#156b39',
    '#825200',
    '#1f5fa8',
    '#6d35c9',
    '#0f6b64',
    '#48515a',
    '#525c66',
    '#bc2e27',
    '#037439',
    '#8d5901',
    '#0c5fd1',
    '#8441c7',
    '#01716b',
    '#14181c',
  ],
};

/** The lines of the commit graph: blue, amber, green, violet, red, teal. */
export const LANES: Readonly<Record<Theme, readonly string[]>> = {
  dark: ['#5b9dff', '#e8a33d', '#4cc38a', '#c58bff', '#f2776c', '#3fb5ac'],
  light: ['#0c5fd1', '#8d5901', '#037439', '#8441c7', '#bc2e27', '#01716b'],
};

/** The grounds of ref pills, the same in both themes, under white text. */
export const REFS = { head: '#2a5ea8', local: '#7a5310', worktree: '#1d6a45', ink: '#ffffff' } as const;

// ---- The terminal ----

/** xterm.js's colours for a theme: the ground of the side surfaces, the text colour as cursor. */
export function terminalTheme(theme: Theme): ITheme {
  const t = TOKENS[theme];
  const a = ANSI[theme] as string[];
  const white = theme === 'dark';
  const veil = (percent: number) => (white ? `rgba(255, 255, 255, ${percent})` : `rgba(0, 0, 0, ${percent})`);
  return {
    background: t.side,
    foreground: t.fg,
    cursor: t.fg,
    cursorAccent: t.side,
    selectionBackground: veil(white ? 0.2 : 0.12),
    selectionInactiveBackground: veil(white ? 0.12 : 0.08),
    scrollbarSliderBackground: veil(white ? 0.18 : 0.2),
    scrollbarSliderHoverBackground: veil(white ? 0.3 : 0.34),
    scrollbarSliderActiveBackground: veil(white ? 0.3 : 0.34),
    overviewRulerBorder: t.side,
    black: a[0],
    red: a[1],
    green: a[2],
    yellow: a[3],
    blue: a[4],
    magenta: a[5],
    cyan: a[6],
    white: a[7],
    brightBlack: a[8],
    brightRed: a[9],
    brightGreen: a[10],
    brightYellow: a[11],
    brightBlue: a[12],
    brightMagenta: a[13],
    brightCyan: a[14],
    brightWhite: a[15],
  };
}

/** Find in a terminal: grounds only, xterm's minimum contrast keeps the text readable. */
export function terminalSearch(theme: Theme): ISearchDecorationOptions {
  const ruler = TOKENS[theme]['attention-fill'];
  return theme === 'dark'
    ? {
        matchBackground: '#4a3a14',
        matchOverviewRuler: ruler,
        activeMatchBackground: '#c98f22',
        activeMatchColorOverviewRuler: ruler,
      }
    : {
        matchBackground: '#f0dcae',
        matchOverviewRuler: ruler,
        activeMatchBackground: '#e3bd62',
        activeMatchColorOverviewRuler: ruler,
      };
}

/**
 * The terminal's colours while find is open. The current match is the terminal's selection, which
 * xterm draws over every match: it gets the current match's ground, and text that reads on it.
 */
export function terminalFindTheme(theme: Theme): ITheme {
  const current = terminalSearch(theme).activeMatchBackground;
  return {
    ...terminalTheme(theme),
    selectionBackground: current,
    selectionInactiveBackground: current,
    selectionForeground: theme === 'dark' ? '#000000' : TOKENS.light.fg,
  };
}

/** The size and line of code by text size, in CSS pixels (tokens `--fs-code`, `--lh-code`). */
export function codeMetrics(size: TextSize): { fontSize: number; lineHeight: number } {
  if (size === 'small') return { fontSize: 12, lineHeight: 20 };
  if (size === 'large') return { fontSize: 13.5, lineHeight: 22 };
  return { fontSize: 12.5, lineHeight: 21 };
}

// ---- Contrast (WCAG 2) ----

export type Rgb = readonly [number, number, number];

/** A #rrggbb colour as numbers, or null. */
export function parseHex(hex: string): Rgb | null {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return null;
  return [parseInt(m[1] as string, 16), parseInt(m[2] as string, 16), parseInt(m[3] as string, 16)];
}

export function toHex(rgb: Rgb): string {
  const part = (v: number) =>
    Math.min(255, Math.max(0, Math.round(v)))
      .toString(16)
      .padStart(2, '0');
  return `#${part(rgb[0])}${part(rgb[1])}${part(rgb[2])}`;
}

/** Relative luminance, 0 (black) to 1 (white). */
export function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The contrast ratio of two opaque colours, 1 to 21. */
export function contrast(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** `a` with `share` (0 to 1) of `b` mixed in: a translucent `b` over `a`, too. */
export function mix(a: Rgb, b: Rgb, share: number): Rgb {
  const at = (i: 0 | 1 | 2) => a[i] + (b[i] - a[i]) * share;
  return [at(0), at(1), at(2)];
}

/** A token over a ground: opaque ones as they are, `rgb(r g b / n%)` composited. */
export function over(token: string, ground: Rgb): Rgb {
  const solid = parseHex(token);
  if (solid) return solid;
  const m = /^rgb\((\d+) (\d+) (\d+) \/ ([0-9.]+)%\)$/.exec(token);
  if (!m) throw new Error(`not a token colour: ${token}`);
  return mix(ground, [Number(m[1]), Number(m[2]), Number(m[3])], Number(m[4]) / 100);
}

/** Black or white, whichever reads better on a ground: on any ground one of the two has 4.5:1. */
export function blackOrWhite(ground: Rgb): Rgb {
  const white: Rgb = [255, 255, 255];
  const black: Rgb = [0, 0, 0];
  return contrast(white, ground) >= contrast(black, ground) ? white : black;
}

const ANSWERS = new Map<string, string>();
/** Enough for a screenful of true-colour output; then it starts over. */
const ANSWERS_MAX = 4096;

/** Remembers an answer: output asks for the same few colours over and over. */
function remembered(key: string, answer: () => string): string {
  const known = ANSWERS.get(key);
  if (known) return known;
  const hex = answer();
  if (ANSWERS.size >= ANSWERS_MAX) ANSWERS.clear();
  ANSWERS.set(key, hex);
  return hex;
}

/** Whether a colour, as it is shown (whole numbers), has 4.5:1 on a ground. */
const reads = (hex: string, ground: Rgb): boolean => contrast(parseHex(hex) ?? ground, ground) >= 4.5;

/**
 * A colour a program asked for, made readable on a ground: mixed towards the text colour `ink`
 * until it has 4.5:1.
 */
export function readable(color: Rgb, ground: Rgb, ink: Rgb): string {
  return remembered(`${color.join()}|${ground.join()}|${ink.join()}`, () => {
    let hex = toHex(color);
    for (let step = 1; step <= 20 && !reads(hex, ground); step++) hex = toHex(mix(color, ink, step / 20));
    return hex;
  });
}

/**
 * The same for text a program asked to be dim: it steps back towards the ground, at most half the
 * way and only as far as 4.5:1 allows.
 */
export function dimmed(color: Rgb, ground: Rgb, ink: Rgb): string {
  return remembered(`dim|${color.join()}|${ground.join()}|${ink.join()}`, () => {
    for (let step = 10; step > 0; step--) {
      const hex = toHex(mix(color, ground, step / 20));
      if (reads(hex, ground)) return hex;
    }
    return readable(color, ground, ink);
  });
}
