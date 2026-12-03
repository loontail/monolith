// The tokens of styles/tokens.css that JavaScript needs, for Dusk and Fog: xterm.js and
// the log viewer take values, not CSS variables, and the tests check contrast on them.
// `palette.test.ts` compares this copy with the stylesheet, so neither can change alone. Also the
// arithmetic of contrast and of OKLCH.

import type { ITheme } from '@xterm/xterm';
import type { TextSize, Theme } from './theme.svelte';

/**
 * The roles of code: each is a token `--syn-<role>` and a class `syn-<role>` (styles/prose.css), handed
 * out by the editor's style (workspace/editor/theme.ts `appHighlight`) and the chat's highlighter
 * (chat/highlight.ts).
 */
export const SYNTAX_ROLES = [
  'keyword',
  'control',
  'string',
  'number',
  'constant',
  'function',
  'method',
  'type',
  'variable',
  'parameter',
  'property',
  'operator',
  'punctuation',
  'comment',
  'tag',
  'attribute',
  'regex',
  'escape',
  'heading',
  'link',
] as const;
export type SyntaxRole = (typeof SYNTAX_ROLES)[number];

/** The tokens of one theme, by the name of their CSS variable; alpha ones as `rgb(r g b / n%)`. */
export interface Tokens {
  readonly frame: string;
  readonly ground: string;
  readonly side: string;
  readonly card: string;
  readonly control: string;
  readonly 'control-edge': string;
  readonly detail: string;
  readonly 'selected-ground': string;
  readonly 'selected-side': string;
  readonly hover: string;
  readonly pressed: string;
  readonly line: string;
  readonly 'line-strong': string;
  readonly edge: string;
  readonly 'edge-focus': string;
  readonly focus: string;
  readonly fg: string;
  readonly 'fg-nav': string;
  readonly 'fg-muted': string;
  readonly 'fg-faint': string;
  readonly 'fg-disabled': string;
  readonly 'fill-disabled': string;
  readonly primary: string;
  readonly 'primary-hover': string;
  readonly 'on-primary': string;
  /** The veil of a pressed primary button, over its fill under the pointer. */
  readonly 'primary-pressed': string;
  readonly spinner: string;
  readonly 'accent-text': string;
  readonly 'attention-text': string;
  readonly 'attention-fill': string;
  readonly 'edge-attention': string;
  readonly 'attention-soft': string;
  readonly 'ok-text': string;
  readonly 'ok-fill': string;
  readonly 'edge-ok': string;
  readonly 'ok-soft': string;
  readonly 'error-text': string;
  readonly 'error-fill': string;
  readonly 'error-soft': string;
  readonly 'info-text': string;
  readonly 'info-fill': string;
  readonly 'info-soft': string;
  readonly 'change-mod': string;
  readonly 'change-add': string;
  readonly 'change-del': string;
  readonly 'diff-add': string;
  readonly 'diff-del': string;
  readonly 'diff-add-strong': string;
  readonly 'diff-del-strong': string;
  readonly thumb: string;
  readonly 'thumb-hover': string;
  readonly 'terminal-selection': string;
  readonly 'terminal-selection-inactive': string;
  readonly 'syn-keyword': string;
  readonly 'syn-control': string;
  readonly 'syn-string': string;
  readonly 'syn-number': string;
  readonly 'syn-constant': string;
  readonly 'syn-function': string;
  readonly 'syn-method': string;
  readonly 'syn-type': string;
  readonly 'syn-variable': string;
  readonly 'syn-parameter': string;
  readonly 'syn-property': string;
  readonly 'syn-operator': string;
  readonly 'syn-punctuation': string;
  readonly 'syn-comment': string;
  readonly 'syn-tag': string;
  readonly 'syn-attribute': string;
  readonly 'syn-regex': string;
  readonly 'syn-escape': string;
  readonly 'syn-heading': string;
  readonly 'syn-link': string;
  readonly 'editor-selection': string;
  readonly 'blame-heat': string;
  readonly 'lane-off': string;
  readonly 'on-lane': string;
}

export const TOKENS: Readonly<Record<Theme, Tokens>> = {
  dark: {
    frame: '#312e2b',
    ground: '#201e1b',
    side: '#1a1815',
    card: '#2b2825',
    control: '#37342f',
    'control-edge': 'transparent',
    detail: '#262320',
    'selected-ground': '#3a3734',
    'selected-side': '#2b2825',
    hover: 'rgb(231 226 218 / 6%)',
    pressed: 'rgb(231 226 218 / 10%)',
    line: '#3d3a37',
    'line-strong': '#45423e',
    edge: '#56524e',
    'edge-focus': '#6b6762',
    focus: '#a19c94',
    fg: '#e7e2da',
    'fg-nav': '#cfcbc3',
    'fg-muted': '#c2bdb5',
    'fg-faint': '#a7a39b',
    'fg-disabled': '#726e6a',
    'fill-disabled': '#34312e',
    primary: '#dcd6cd',
    'primary-hover': '#ebe6de',
    'on-primary': '#1a1815',
    'primary-pressed': 'rgb(26 24 21 / 12%)',
    spinner: '#d2ccc3',
    'accent-text': '#e7e2da',
    'attention-text': '#ffca73',
    'attention-fill': '#d5981d',
    'edge-attention': 'transparent',
    'attention-soft': '#352812',
    'ok-text': '#63c88b',
    'ok-fill': '#4bbe7c',
    'edge-ok': 'transparent',
    'ok-soft': '#193021',
    'error-text': '#ee8473',
    'error-fill': '#f67b69',
    'error-soft': '#3c221e',
    'info-text': '#6ab8e2',
    'info-fill': '#3d9fd6',
    'info-soft': '#142d3b',
    'change-mod': '#bdb35a',
    'change-add': '#62c78a',
    'change-del': '#ee8473',
    'diff-add': '#12301e',
    'diff-del': '#3e1f1a',
    'diff-add-strong': '#1c4b2e',
    'diff-del-strong': '#61302a',
    thumb: 'rgb(231 226 218 / 18%)',
    'thumb-hover': 'rgb(231 226 218 / 30%)',
    'terminal-selection': 'rgb(231 226 218 / 20%)',
    'terminal-selection-inactive': 'rgb(231 226 218 / 12%)',
    'syn-keyword': '#fe9a9a',
    'syn-control': '#ff9ec0',
    'syn-string': '#7cceb2',
    'syn-number': '#c9aaee',
    'syn-constant': '#e3a2d4',
    'syn-function': '#f0a972',
    'syn-method': '#e9b27c',
    'syn-type': '#d1ba64',
    'syn-variable': '#dcd7cf',
    'syn-parameter': '#f2bfa6',
    'syn-property': '#8fcfc4',
    'syn-operator': '#86c7cf',
    'syn-punctuation': '#bfbab2',
    'syn-comment': '#c1b9ae',
    'syn-tag': '#fe9b93',
    'syn-attribute': '#dbb46d',
    'syn-regex': '#9bd3a2',
    'syn-escape': '#e0a6e6',
    'syn-heading': '#f0a972',
    'syn-link': '#5dc2be',
    'editor-selection': 'rgb(231 226 218 / 16%)',
    'blame-heat': '#66d2ce',
    'lane-off': '#5c5a58',
    'on-lane': '#1a1815',
  },
  light: {
    frame: '#e6e1dc',
    ground: '#fcf8f3',
    side: '#f4efea',
    card: '#ffffff',
    control: '#e5e0db',
    'control-edge': 'transparent',
    detail: '#f6f1ec',
    'selected-ground': '#e3dfda',
    'selected-side': '#ddd8d3',
    hover: 'rgb(34 27 22 / 5%)',
    pressed: 'rgb(34 27 22 / 9%)',
    line: '#d9d4cf',
    'line-strong': '#c9c4bf',
    edge: '#b2ada8',
    'edge-focus': '#9b9691',
    focus: '#5d5650',
    fg: '#221b16',
    'fg-nav': '#3a332e',
    'fg-muted': '#4e4641',
    'fg-faint': '#645c56',
    'fg-disabled': '#95908c',
    'fill-disabled': '#ebe6e1',
    primary: '#2c2520',
    'primary-hover': '#3d3631',
    'on-primary': '#ffffff',
    'primary-pressed': 'rgb(34 27 22 / 9%)',
    spinner: '#2c2520',
    'accent-text': '#221b16',
    'attention-text': '#7f4f00',
    'attention-fill': '#b97500',
    'edge-attention': '#94600a',
    'attention-soft': '#ffedd9',
    'ok-text': '#006a3b',
    'ok-fill': '#1b9b5c',
    'edge-ok': '#127245',
    'ok-soft': '#dff8e6',
    'error-text': '#8d0700',
    'error-fill': '#e04c3b',
    'error-soft': '#ffebe7',
    'info-text': '#00638c',
    'info-fill': '#0a7db5',
    'info-soft': '#e1f3ff',
    'change-mod': '#605a04',
    'change-add': '#006a3b',
    'change-del': '#8d0700',
    'diff-add': '#cdf2d8',
    'diff-del': '#ffe9e5',
    'diff-add-strong': '#ade6bf',
    'diff-del-strong': '#ffc2b8',
    thumb: 'rgb(34 27 22 / 20%)',
    'thumb-hover': 'rgb(34 27 22 / 34%)',
    'terminal-selection': 'rgb(34 27 22 / 12%)',
    'terminal-selection-inactive': 'rgb(34 27 22 / 8%)',
    'syn-keyword': '#a8363f',
    'syn-control': '#a1305f',
    'syn-string': '#006c54',
    'syn-number': '#764aa2',
    'syn-constant': '#924083',
    'syn-function': '#9a4703',
    'syn-method': '#8a4d10',
    'syn-type': '#755b00',
    'syn-variable': '#2c2520',
    'syn-parameter': '#8c4430',
    'syn-property': '#00656b',
    'syn-operator': '#155f75',
    'syn-punctuation': '#59544e',
    'syn-comment': '#665d53',
    'syn-tag': '#a93735',
    'syn-attribute': '#825600',
    'syn-regex': '#2f6b2a',
    'syn-escape': '#8a3c8f',
    'syn-heading': '#9a4703',
    'syn-link': '#005a5e',
    'editor-selection': 'rgb(34 27 22 / 12%)',
    'blame-heat': '#006c6a',
    'lane-off': '#a9a7a5',
    'on-lane': '#ffffff',
  },
};

/** The 16 terminal colours: black, red, green, yellow, blue, magenta, cyan, white, then bright. */
export const ANSI: Readonly<Record<Theme, readonly string[]>> = {
  dark: [
    '#35322f',
    '#ee8473',
    '#63c88b',
    '#e3b45c',
    '#62b1dc',
    '#c9aaee',
    '#5dc2be',
    '#cfcbc3',
    '#a29d95',
    '#f7a193',
    '#8fdfb4',
    '#ffca73',
    '#8fc8ee',
    '#d9baff',
    '#8fe0dc',
    '#f1ede6',
  ],
  light: [
    '#221b16',
    '#a32a1c',
    '#106b3d',
    '#7a5000',
    '#13608f',
    '#6e4993',
    '#006c6a',
    '#554d48',
    '#6b625c',
    '#b3321f',
    '#007843',
    '#865400',
    '#00638c',
    '#7f4aa8',
    '#00706e',
    '#221b16',
  ],
};

/** The lines of the commit graph: teal, ochre, blue, rose, sky, green, pink, mint, violet, apricot. */
export const LANES: Readonly<Record<Theme, readonly string[]>> = {
  dark: [
    '#66d2ce',
    '#bda257',
    '#8ca2e4',
    '#ffb4b3',
    '#7ac8f5',
    '#96b874',
    '#dc98c5',
    '#8fdfb4',
    '#d9baff',
    '#f0ad7f',
  ],
  light: [
    '#006c6a',
    '#594500',
    '#2f4087',
    '#8f373b',
    '#00658e',
    '#345200',
    '#762e61',
    '#007048',
    '#6e4993',
    '#964d09',
  ],
};

/** The grounds of ref pills in each theme, under white text (`--on-ref`, the same in both). */
export const REFS: Readonly<Record<Theme, { head: string; local: string; worktree: string }>> = {
  dark: { head: '#007471', local: '#57524d', worktree: '#1f6a49' },
  light: { head: '#007272', local: '#5a524c', worktree: '#1e6a47' },
};
export const REF_INK = '#ffffff';

/** The marks of Git hosts in their own colours (`--host-*`): GitHub's is the text's. */
export const HOST_TONES: Readonly<Record<Theme, Readonly<Record<'gitlab', string>>>> = {
  dark: { gitlab: '#fc6d26' },
  light: { gitlab: '#e04127' },
};

// ---- The terminal ----

/** A translucent token, `rgb(r g b / n%)`, as xterm.js reads it: `rgba(r, g, b, a)`. */
export function xtermColor(token: string): string {
  const m = /^rgb\((\d+) (\d+) (\d+) \/ ([0-9.]+)%\)$/.exec(token);
  if (!m) return token;
  return `rgba(${m[1]}, ${m[2]}, ${m[3]}, ${Number(m[4]) / 100})`;
}

/**
 * xterm.js's colours for a theme: the ground of the well (side), the text colour as cursor, the
 * terminal's selection and the scroll bars' thumb.
 */
export function terminalTheme(theme: Theme): ITheme {
  const t = TOKENS[theme];
  const a = ANSI[theme] as string[];
  return {
    background: t.side,
    foreground: t.fg,
    cursor: t.fg,
    cursorAccent: t.side,
    selectionBackground: xtermColor(t['terminal-selection']),
    selectionInactiveBackground: xtermColor(t['terminal-selection-inactive']),
    scrollbarSliderBackground: xtermColor(t.thumb),
    scrollbarSliderHoverBackground: xtermColor(t['thumb-hover']),
    scrollbarSliderActiveBackground: xtermColor(t['thumb-hover']),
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

/** A channel, 0 to 255, as linear light, 0 to 1. */
function linear(v: number): number {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** Relative luminance, 0 (black) to 1 (white). */
export function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map(linear) as [number, number, number];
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

// ---- OKLCH ----

/** A colour in OKLCH: lightness 0 to 1, chroma, hue in degrees. */
export type Lch = readonly [lightness: number, chroma: number, hue: number];

/** Linear light, 0 to 1, as a channel, 0 to 255. */
const encoded = (v: number): number => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

/** A colour as it is shown: whole channels, 0 to 255. */
const whole = (rgb: Rgb): Rgb => parseHex(toHex(rgb)) ?? [0, 0, 0];

export function toOklch(rgb: Rgb): Lch {
  const [r, g, b] = rgb.map(linear) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const lab = [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ] as const;
  return [lab[0], Math.hypot(lab[1], lab[2]), ((Math.atan2(lab[2], lab[1]) * 180) / Math.PI + 360) % 360];
}

/** An OKLab colour as linear light; outside sRGB a channel leaves 0 to 1. */
function labLinear(lightness: number, a: number, b: number): Rgb {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/**
 * An OKLCH colour as it is shown, in whole channels: where sRGB has no such colour, its chroma gives
 * way, its lightness and hue stay.
 */
export function fromOklch(lightness: number, chroma: number, hue: number): Rgb {
  const channel = (v: number) => encoded(Math.min(1, Math.max(0, v)));
  const shown = ([r, g, b]: Rgb): Rgb => whole([channel(r), channel(g), channel(b)]);
  const rad = ((((hue % 360) + 360) % 360) * Math.PI) / 180;
  for (let c = chroma; c >= 0; c -= 0.002) {
    const light = labLinear(lightness, c * Math.cos(rad), c * Math.sin(rad));
    if (light.every((v) => v >= -1e-4 && v <= 1 + 1e-4)) return shown(light);
  }
  return shown(labLinear(lightness, 0, 0));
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
