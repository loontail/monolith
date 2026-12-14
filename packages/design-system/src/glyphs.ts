// How what an AI account, a browser profile or a project shows on its colour is drawn in a mark of
// each size: a sign (`GLYPH_GROUPS`, lib/identity.ts; its drawing ./icons/glyphs.ts) by its box,
// its line and where it stands; one or two letters by their size; an emoji by its box
// (lib/emoji).

import { glyphOf } from './base/identity';
import { GLYPH_DRAWINGS } from './icons/glyphs';
import type { IconComponent } from './types';

/** The drawing of every sign but the letters. */
export const GLYPH_ICONS = GLYPH_DRAWINGS;

/** The drawing of a stored sign; null for the letters, and for anything that is no sign. */
export function glyphIcon(stored: string | null | undefined): IconComponent | null {
  const glyph = glyphOf(stored);
  return glyph === 'initial' ? null : GLYPH_ICONS[glyph];
}

/**
 * A mark's steps: its size, its sign's box and line, and its one letter, px. The box is even, so in
 * a mark of an even size the sign stands on whole pixels; the line grows with the mark, thinner than
 * the box's share of it, so a small sign keeps its gaps open. The line is measured on the screen,
 * as every icon's is (`.lucide-icon` in theme.css). No letter is under 12 px, the least text of the
 * app.
 */
const STEPS: readonly (readonly [mark: number, box: number, line: number, letter: number])[] = [
  [14, 10, 1.15, 12],
  [16, 12, 1.25, 12],
  [18, 12, 1.35, 12],
  [20, 14, 1.4, 12],
  [22, 14, 1.5, 12],
  [24, 16, 1.5, 13],
  [26, 18, 1.5, 14],
  [28, 18, 1.6, 15],
  [34, 22, 1.75, 17],
  [44, 28, 2, 21],
];

/** How a sign is drawn in a mark. */
export interface GlyphWeight {
  /** Its box, px: even. */
  readonly box: number;
  /** Its line on the screen, px. */
  readonly line: number;
  /** One letter in its place, px. */
  readonly letter: number;
}

const even = (n: number) => Math.max(10, 2 * Math.round(n / 2));

/**
 * How a sign is drawn in a mark of `size` px: by the steps, between two of them on the line from one
 * to the next, past the last as the last scaled.
 */
export function glyphWeight(size: number): GlyphWeight {
  const first = STEPS[0] as (typeof STEPS)[number];
  const last = STEPS[STEPS.length - 1] as (typeof STEPS)[number];
  if (size <= first[0]) return { box: first[1], line: first[2], letter: first[3] };
  if (size >= last[0]) {
    const scale = size / last[0];
    return { box: even(last[1] * scale), line: last[2], letter: Math.round(last[3] * scale) };
  }
  const at = STEPS.findIndex(([mark]) => mark >= size);
  const [m1, b1, l1, t1] = STEPS[at - 1] as (typeof STEPS)[number];
  const [m2, b2, l2, t2] = STEPS[at] as (typeof STEPS)[number];
  const share = (size - m1) / (m2 - m1);
  return {
    box: even(b1 + (b2 - b1) * share),
    line: Math.round((l1 + (l2 - l1) * share) * 20) / 20,
    letter: Math.round(t1 + (t2 - t1) * share),
  };
}

/** Under this size a mark shows one letter only. */
export const ONE_LETTER_UNDER = 26;

/** The letters a mark of `size` px shows: one under 26 px. */
export const lettersAt = (letters: string, size: number): string =>
  size < ONE_LETTER_UNDER ? ([...letters][0] ?? '?') : letters;

/** Two letters' size from a mark's size on, px; one letter is the steps'. */
const TWO: readonly (readonly [number, number])[] = [
  [44, 17],
  [40, 16],
  [34, 14],
  [32, 13],
  [28, 12],
];

/** The size of the letters `shown` in a mark of `size` px. */
export function lettersSize(shown: string, size: number): number {
  return [...shown].length > 1 ? (TWO.find(([from]) => size >= from)?.[1] ?? 12) : glyphWeight(size).letter;
}

/**
 * Signs whose weight is not at the middle of their 24-unit square, moved towards it: by how much,
 * in units of the square, across and down.
 */
const NUDGES: Readonly<Record<string, readonly [number, number]>> = {
  briefcase: [0, 0.9],
  heart: [0, -0.3],
  rocket: [-0.4, 0.4],
  mountain: [0, -0.4],
  coffee: [-0.6, 0],
  moon: [0.3, -0.3],
};

/**
 * Where a sign of a `box` px stands off the middle of its mark: the value of a CSS `translate`
 * (`--glyph-nudge` of the mark), or none.
 */
export function glyphNudge(glyph: string | null | undefined, box: number): string | undefined {
  const nudge = glyph && Object.hasOwn(NUDGES, glyph) ? NUDGES[glyph] : undefined;
  if (!nudge) return undefined;
  const px = (units: number) => `${Math.round(((units * box) / 24) * 100) / 100}px`;
  return `${px(nudge[0])} ${px(nudge[1])}`;
}
