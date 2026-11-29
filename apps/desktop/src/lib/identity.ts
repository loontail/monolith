// Who is who: the colours, letters and signs of accounts, Git and browser profiles, authors and
// hosts. They are data, not theme: the same colour in Black and Fog, never the only carrier (a
// letter and a name stand beside them), and away from the colours of states. Only #rrggbb ever
// reaches a style.

import { contrast, fromOklch, mix, parseHex, toHex, toOklch, TOKENS, type Rgb } from './palette';
import type { Theme } from './theme.svelte';

/** AI accounts, in the order new ones take them, or as the user chose. */
export const AVATAR_COLORS: readonly string[] = [
  '#8457c9', // violet
  '#2f6fd0', // blue
  '#108178', // teal
  '#3d4450', // slate
  '#b03f8e', // magenta
  '#5a5fd0', // indigo
  '#4a7193', // steel
  '#9c3f6f', // plum
];

/** Git profiles, as rings, and browser profiles, as rounded squares. */
export const RING_COLORS: readonly string[] = [
  '#8457c9', // violet
  '#2f6fd0', // blue
  '#12877d', // teal
  '#b03f8e', // magenta
  '#5a5fd0', // indigo
  '#4a7193', // steel
  '#b4552d', // rust
  '#6b7230', // olive
];

/** Authors who are none of the user's profiles, by hash of their e-mail. */
export const AUTHOR_RINGS: readonly string[] = [
  '#b4552d',
  '#2f7d6b',
  '#6b7230',
  '#5a6bd0',
  '#b03f8e',
  '#3f7f3a',
  '#6d5db3',
  '#4a7193',
];

/** The colour a new account takes: the first none of `used` has, else they start over (the core's
 * `next_color`). */
export function nextAccountColor(used: readonly string[]): string {
  const taken = new Set(used.map((c) => c.toLowerCase()));
  const free = AVATAR_COLORS.find((c) => !taken.has(c));
  return free ?? (AVATAR_COLORS[used.length % AVATAR_COLORS.length] as string);
}

/** Colours come from the database: only #rrggbb reaches a style property. */
export function safeColor(value: string, fallback = 'var(--fg-faint)'): string {
  return /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
}

/** The colour of a stored account, slate for anything unusable. */
export const identityColor = (stored: string): string => safeColor(stored, '#3d4450');

/**
 * What an AI account or a browser profile shows on its colour: its first letter (`initial`), or a
 * sign the user chose for it, in the order the choice offers them. Plain things, never a product's
 * mark. The core keeps the same names (`monolith_core::mark::GLYPHS`).
 */
export const MARK_GLYPHS = [
  'initial',
  'user',
  'house',
  'briefcase',
  'building',
  'graduation',
  'code',
  'flask',
  'rocket',
  'globe',
  'leaf',
  'mountain',
  'moon',
  'star',
  'heart',
  'coffee',
] as const;
export type MarkGlyph = (typeof MARK_GLYPHS)[number];

/** A stored sign as one there is; anything else is the letter. */
export const glyphOf = (stored: string | null | undefined): MarkGlyph =>
  (MARK_GLYPHS as readonly string[]).includes(stored ?? '') ? (stored as MarkGlyph) : 'initial';

/** How an identity's colour is drawn; every value #rrggbb. */
export interface IdentityMark {
  /**
   * An AI account's or a browser profile's fill, from the top left to the bottom right: a neighbour
   * hue a little lighter, the colour, a deeper shade of it. White reads on each, so on every point
   * between them too (mixed in sRGB, none is lighter than the lighter of its ends). The same in both
   * themes.
   */
  readonly fill: readonly [string, string, string];
  /** A Git profile's or an author's ring, from the top left to the bottom right. */
  readonly ring: readonly [string, string];
  /** Inside the ring, by theme: a tint of the colour, and the initials in a shade of it. */
  readonly inside: Readonly<Record<Theme, { readonly ground: string; readonly ink: string }>>;
}

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];

/** A colour as it is shown: whole channels. */
const shown = (rgb: Rgb): Rgb => parseHex(toHex(rgb)) ?? BLACK;

/** White letters read on a ground. */
const whiteReads = (ground: Rgb): boolean => contrast(WHITE, ground) >= 4.5;

/** As much darker, all channels scaled down alike, as white letters on it take. */
function deepened(rgb: Rgb): Rgb {
  for (let part = 1; part > 0; part -= 0.01) {
    const darker = shown([rgb[0] * part, rgb[1] * part, rgb[2] * part]);
    if (whiteReads(darker)) return darker;
  }
  return BLACK;
}

/**
 * The colour `shift` off `lightness` in OKLCH, or as much darker, in steps of 0.005, as white letters
 * on it take.
 */
function underWhite(lightness: number, shift: number, chroma: number, hue: number): Rgb {
  for (let step = shift; lightness + step > 0; step -= 0.005) {
    const color = fromOklch(lightness + step, chroma, hue);
    if (whiteReads(color)) return color;
  }
  return BLACK;
}

/**
 * A shade of `rgb` from `start` of the way to `to`, and further in steps of 0.02 until it has 4.5:1
 * on `ground`.
 */
function inkOver(rgb: Rgb, to: Rgb, start: number, ground: Rgb): Rgb {
  for (let share = start; share <= 1.0001; share += 0.02) {
    const shade = shown(mix(rgb, to, share));
    if (contrast(shade, ground) >= 4.5) return shade;
  }
  return to;
}

/**
 * Inside a ring: how much of the colour its tint has over the theme's card, and where its initials
 * start on their way from the colour, and towards what.
 */
const INSIDE: Readonly<Record<Theme, { tint: number; ink: number; toward: Rgb }>> = {
  dark: { tint: 0.22, ink: 0.8, toward: WHITE },
  light: { tint: 0.14, ink: 0.3, toward: BLACK },
};

const identityMarks = new Map<string, IdentityMark>();

/**
 * How an identity of a colour is drawn. Its fill: at the top left the hue 25° on in OKLCH and 0.06
 * lighter, or less where white would not read; the colour itself, deepened where white does not read
 * on it (the rings' teal); at the bottom right 6° back and 0.08 darker. Its ring: 25° on and 0.08
 * lighter to 6° back and 0.04 darker, around a tint of the colour over the theme's card with the
 * initials in a shade of it at 4.5:1. Opaque, so the same on every ground; whatever is stored that is
 * not #rrggbb draws as slate.
 */
export function identityMark(color: string): IdentityMark {
  const known = identityMarks.get(color);
  if (known) return known;
  const rgb = parseHex(identityColor(color)) ?? [61, 68, 80];
  const [lightness, chroma, hue] = toOklch(rgb);
  const fill = [
    underWhite(lightness, 0.06, chroma, hue + 25),
    whiteReads(rgb) ? rgb : deepened(rgb),
    underWhite(lightness, -0.08, chroma * 0.92, hue - 6),
  ];
  const ring = [fromOklch(lightness + 0.08, chroma, hue + 25), fromOklch(lightness - 0.04, chroma, hue - 6)];
  const inside = (theme: Theme) => {
    const { tint, ink, toward } = INSIDE[theme];
    const ground = shown(mix(parseHex(TOKENS[theme].card) ?? BLACK, rgb, tint));
    return { ground: toHex(ground), ink: toHex(inkOver(rgb, toward, ink, ground)) };
  };
  const [from, mid, to] = fill.map(toHex) as [string, string, string];
  const [start, end] = ring.map(toHex) as [string, string];
  const mark: IdentityMark = {
    fill: [from, mid, to],
    ring: [start, end],
    inside: { dark: inside('dark'), light: inside('light') },
  };
  identityMarks.set(color, mark);
  return mark;
}

/** A stable number from a text (FNV-1a): the same author always gets the same ring. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (const ch of text) {
    h ^= ch.codePointAt(0) ?? 0;
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** An author's ring: by e-mail, case aside (or by name, where Git gave no address). */
export function ringColor(email: string): string {
  return AUTHOR_RINGS[hash(email.trim().toLowerCase()) % AUTHOR_RINGS.length] as string;
}

/** White or near-black letters, whichever reads better on a #rrggbb ground. */
export function inkOn(color: string): '#ffffff' | '#14181c' {
  const ground = parseHex(color);
  if (!ground) return '#ffffff';
  return contrast([255, 255, 255], ground) >= contrast([20, 24, 28], ground) ? '#ffffff' : '#14181c';
}

/**
 * A colour as the ground of letters: where none read on it (the rings' teal), as much darker as it
 * takes for white ones.
 */
export function letterGround(color: string): string {
  const rgb = parseHex(color);
  const ink = parseHex(inkOn(color));
  if (!rgb || !ink || contrast(ink, rgb) >= 4.5) return color;
  for (let part = 0.99; part > 0; part -= 0.01) {
    const darker: Rgb = [Math.round(rgb[0] * part), Math.round(rgb[1] * part), Math.round(rgb[2] * part)];
    if (contrast([255, 255, 255], darker) >= 4.5)
      return `#${darker.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  }
  return color;
}

/** One or two letters for a mark: the first letters of the first two words. */
export function initials(label: string): string {
  const words = label
    .trim()
    .split(/[\s._-]+/u)
    .filter(Boolean);
  const letters = words.slice(0, 2).map((w) => [...w][0] ?? '');
  const text = letters.join('').toLocaleUpperCase();
  return text === '' ? '?' : text;
}

/** The kinds of Git hosts; Gitea stands for Forgejo too, `ssh` for any other server. */
export type HostKind = 'github' | 'gitlab' | 'bitbucket' | 'gitea' | 'azureDevops' | 'ssh';

const HOST_LETTERS: Readonly<Record<HostKind, string>> = {
  github: 'G',
  gitlab: 'L',
  bitbucket: 'B',
  gitea: 'F',
  azureDevops: 'A',
  ssh: 'S',
};

/** The letter that stands for a Git host (there are no host logos). */
export const hostLetter = (kind: HostKind): string => HOST_LETTERS[kind];
