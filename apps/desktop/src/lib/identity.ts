// Who is who: the colours, letters and signs of accounts, Git and browser profiles, authors and
// hosts. They are data, not theme: the same colour in Black and Fog, never the only carrier (a
// letter and a name stand beside them), and away from the colours of states. Only #rrggbb ever
// reaches a style.

import { contrast, mix, parseHex, toHex, TOKENS, type Rgb } from './palette';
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

/** Git profiles, as rings, and browser profiles, as circles. */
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

/** A soft mark in one theme: a tint of the colour, and the letter or sign in a shade of it. */
export interface SoftMark {
  ground: string;
  ink: string;
}

/**
 * How much of the colour the tint has over the theme's card, and how far the ink starts from the
 * colour towards white (Black) or black (Fog).
 */
const SOFT: Readonly<Record<Theme, { fill: number; ink: number; toward: Rgb }>> = {
  dark: { fill: 0.42, ink: 0.58, toward: [255, 255, 255] },
  light: { fill: 0.2, ink: 0.28, toward: [0, 0, 0] },
};

const softMarks = new Map<string, Readonly<Record<Theme, SoftMark>>>();

/**
 * An identity's soft mark in both themes: its colour as a quiet tint, its letter or sign in a lighter
 * shade of it in Black and a deeper one in Fog, as much further as 4.5:1 takes. Opaque, so it looks
 * the same on every ground; only #rrggbb comes out.
 */
export function softMark(color: string): Readonly<Record<Theme, SoftMark>> {
  const known = softMarks.get(color);
  if (known) return known;
  const rgb = parseHex(identityColor(color)) ?? [61, 68, 80];
  const one = (theme: Theme): SoftMark => {
    const { fill, ink, toward } = SOFT[theme];
    const ground = toHex(mix(parseHex(TOKENS[theme].card) ?? [0, 0, 0], rgb, fill));
    const on = parseHex(ground) ?? rgb;
    let shade = toHex(mix(rgb, toward, ink));
    for (let share = ink; share < 1 && contrast(parseHex(shade) ?? rgb, on) < 4.5; share += 0.02)
      shade = toHex(mix(rgb, toward, share));
    return { ground, ink: shade };
  };
  const marks = { dark: one('dark'), light: one('light') };
  softMarks.set(color, marks);
  return marks;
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
