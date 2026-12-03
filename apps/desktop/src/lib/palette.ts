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
  readonly spinner: string;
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
    ground: '#1d1f21',
    side: '#121316',
    card: '#282a2c',
    control: '#333537',
    'control-edge': 'transparent',
    detail: '#232426',
    'selected-ground': '#383a3d',
    'selected-side': '#292b2d',
    hover: 'rgb(255 255 255 / 6%)',
    pressed: 'rgb(255 255 255 / 10%)',
    line: '#333537',
    'line-strong': '#3c3e41',
    edge: '#505255',
    'edge-focus': '#686a6d',
    focus: '#68a5ff',
    fg: '#f1f4f8',
    'fg-nav': '#d2d4d8',
    'fg-muted': '#bbbec2',
    'fg-faint': '#a1a3a7',
    'fg-disabled': '#67696c',
    'fill-disabled': '#2e3032',
    primary: '#2a71d6',
    'primary-hover': '#1862c5',
    'on-primary': '#ffffff',
    spinner: '#68a5ff',
    'attention-text': '#f2af48',
    'attention-fill': '#f2a618',
    'edge-attention': 'transparent',
    'attention-soft': '#3a2a12',
    'ok-text': '#75d78d',
    'ok-fill': '#4ac06c',
    'edge-ok': 'transparent',
    'ok-soft': '#1c3421',
    'error-text': '#ffa098',
    'error-fill': '#f97770',
    'error-soft': '#412422',
    'info-text': '#80c5ff',
    'info-fill': '#3cacff',
    'info-soft': '#193042',
    'change-mod': '#80c5ff',
    'change-add': '#75d78d',
    'change-del': '#ffa098',
    'diff-add': '#17321d',
    'diff-del': '#421f20',
    'diff-add-strong': '#144f26',
    'diff-del-strong': '#6d272d',
    thumb: 'rgb(255 255 255 / 18%)',
    'thumb-hover': 'rgb(255 255 255 / 30%)',
    'terminal-selection': 'rgb(255 255 255 / 20%)',
    'terminal-selection-inactive': 'rgb(255 255 255 / 12%)',
    'syn-keyword': '#c699f8',
    'syn-control': '#f387c7',
    'syn-string': '#86d489',
    'syn-number': '#fba962',
    'syn-constant': '#fd9976',
    'syn-function': '#83c0ff',
    'syn-method': '#7bd0f9',
    'syn-type': '#edcf6f',
    'syn-variable': '#e1e5eb',
    'syn-parameter': '#f8beaf',
    'syn-property': '#86d7e0',
    'syn-operator': '#56d3da',
    'syn-punctuation': '#a1a5ab',
    'syn-comment': '#a1a6b0',
    'syn-tag': '#fa8785',
    'syn-attribute': '#f1bd73',
    'syn-regex': '#59d7b9',
    'syn-escape': '#f09be8',
    'syn-heading': '#89c3fe',
    'syn-link': '#51c7f1',
    'editor-selection': 'rgb(120 160 255 / 22%)',
    'blame-heat': '#67aaff',
    'lane-off': '#56585c',
    'on-lane': '#121316',
  },
  light: {
    ground: '#f7f9fd',
    side: '#e5e7ea',
    card: '#ffffff',
    control: '#dddfe2',
    'control-edge': 'transparent',
    detail: '#eff1f4',
    'selected-ground': '#d9dbdf',
    'selected-side': '#d1d3d7',
    hover: 'rgb(0 0 0 / 5%)',
    pressed: 'rgb(0 0 0 / 9%)',
    line: '#d3d5d8',
    'line-strong': '#c4c6ca',
    edge: '#adafb2',
    'edge-focus': '#949699',
    focus: '#0462d3',
    fg: '#141619',
    'fg-nav': '#2c2e31',
    'fg-muted': '#46484b',
    'fg-faint': '#595b5e',
    'fg-disabled': '#909296',
    'fill-disabled': '#e3e5e9',
    primary: '#025dc9',
    'primary-hover': '#0150af',
    'on-primary': '#ffffff',
    spinner: '#025dc9',
    'attention-text': '#7a5103',
    'attention-fill': '#c38406',
    'edge-attention': '#b77610',
    'attention-soft': '#fbe8ce',
    'ok-text': '#026a2e',
    'ok-fill': '#059a46',
    'edge-ok': '#21763c',
    'ok-soft': '#d9f3dd',
    'error-text': '#9e2c2c',
    'error-fill': '#d24c49',
    'error-soft': '#ffe4e1',
    'info-text': '#015f98',
    'info-fill': '#0486d3',
    'info-soft': '#dbeefe',
    'change-mod': '#015f98',
    'change-add': '#026a2e',
    'change-del': '#9e2c2c',
    'diff-add': '#d2f6d8',
    'diff-del': '#fedada',
    'diff-add-strong': '#a2e5af',
    'diff-del-strong': '#ffb7b8',
    thumb: 'rgb(0 0 0 / 20%)',
    'thumb-hover': 'rgb(0 0 0 / 34%)',
    'terminal-selection': 'rgb(0 0 0 / 12%)',
    'terminal-selection-inactive': 'rgb(0 0 0 / 8%)',
    'syn-keyword': '#7638c0',
    'syn-control': '#a91a71',
    'syn-string': '#06691b',
    'syn-number': '#8f4802',
    'syn-constant': '#a23519',
    'syn-function': '#015ab1',
    'syn-method': '#026188',
    'syn-type': '#735601',
    'syn-variable': '#1f2227',
    'syn-parameter': '#8a4338',
    'syn-property': '#026572',
    'syn-operator': '#016569',
    'syn-punctuation': '#52555b',
    'syn-comment': '#565b63',
    'syn-tag': '#ac262a',
    'syn-attribute': '#805002',
    'syn-regex': '#036755',
    'syn-escape': '#962e91',
    'syn-heading': '#0053a4',
    'syn-link': '#026283',
    'editor-selection': 'rgb(40 90 220 / 16%)',
    'blame-heat': '#1570d1',
    'lane-off': '#96989c',
    'on-lane': '#ffffff',
  },
};

/** The 16 terminal colours: black, red, green, yellow, blue, magenta, cyan, white, then bright. */
export const ANSI: Readonly<Record<Theme, readonly string[]>> = {
  dark: [
    '#383a3d',
    '#f2776c',
    '#4cc38a',
    '#f0b03f',
    '#5b9dff',
    '#c58bff',
    '#3fb5ac',
    '#d2d4d8',
    '#97999d',
    '#ff9c92',
    '#7fdcae',
    '#f7cb7c',
    '#93bfff',
    '#dab5ff',
    '#7bd3cb',
    '#f3f5f9',
  ],
  light: [
    '#16181a',
    '#b02a19',
    '#156b39',
    '#825200',
    '#1f5fa8',
    '#6d35c9',
    '#0f6b64',
    '#4e5053',
    '#595b5e',
    '#bc2e27',
    '#037439',
    '#8d5901',
    '#0c5fd1',
    '#8441c7',
    '#01716b',
    '#16181a',
  ],
};

/** The lines of the commit graph: blue, orange, teal, red, violet, green, yellow, pink, cyan, lime. */
export const LANES: Readonly<Record<Theme, readonly string[]>> = {
  dark: [
    '#67aaff',
    '#f28832',
    '#06c1b2',
    '#fc7a73',
    '#b88efc',
    '#6cbf5a',
    '#daaa09',
    '#ec7abf',
    '#09bbda',
    '#afbc2a',
  ],
  light: [
    '#1570d1',
    '#ac5701',
    '#058379',
    '#c13c3b',
    '#8254c4',
    '#2d8810',
    '#8d6d01',
    '#b23e88',
    '#067f94',
    '#707902',
  ],
};

/** The grounds of ref pills in each theme, under white text (`--on-ref`, the same in both). */
export const REFS: Readonly<Record<Theme, { head: string; local: string; worktree: string }>> = {
  dark: { head: '#145ec1', local: '#45484d', worktree: '#036f4f' },
  light: { head: '#025dc9', local: '#4a4d53', worktree: '#036c4d' },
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
 * xterm.js's colours for a theme: the ground of the side surfaces, the text colour as cursor, the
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
