// The drawing of each sign an AI account, a browser profile or a project can have instead of its
// letters (`MARK_GLYPHS`, lib/identity.ts; `PROJECT_GLYPHS`, lib/projects/look.ts), and how it is
// drawn in a mark of each size: its box, its line and where it stands.

import { glyphOf, type MarkGlyph } from '$lib/identity';
import { projectGlyphOf, type ProjectGlyph } from '$lib/projects/look';
import {
  Book,
  Box,
  Briefcase,
  Building2,
  Code,
  Coffee,
  Cpu,
  Database,
  Feather,
  Flame,
  FlaskConical,
  Gem,
  Globe,
  GraduationCap,
  Hammer,
  Heart,
  House,
  Layers,
  Leaf,
  MapIcon,
  Moon,
  Mountain,
  Palette,
  Puzzle,
  Rocket,
  Server,
  Star,
  Terminal,
  TreePine,
  User,
  Wrench,
  Zap,
} from './icons';
import type { IconComponent } from './types';

export const GLYPH_ICONS: Readonly<Record<Exclude<MarkGlyph, 'initial'>, IconComponent>> = {
  user: User,
  house: House,
  briefcase: Briefcase,
  building: Building2,
  graduation: GraduationCap,
  code: Code,
  flask: FlaskConical,
  rocket: Rocket,
  globe: Globe,
  leaf: Leaf,
  mountain: Mountain,
  moon: Moon,
  star: Star,
  heart: Heart,
  coffee: Coffee,
};

/** The drawing of each sign a project can have instead of its letters (`PROJECT_GLYPHS`). */
export const PROJECT_GLYPH_ICONS: Readonly<Record<Exclude<ProjectGlyph, 'initial'>, IconComponent>> = {
  map: MapIcon,
  box: Box,
  layers: Layers,
  database: Database,
  server: Server,
  globe: Globe,
  terminal: Terminal,
  code: Code,
  rocket: Rocket,
  leaf: Leaf,
  flask: FlaskConical,
  cpu: Cpu,
  puzzle: Puzzle,
  book: Book,
  wrench: Wrench,
  palette: Palette,
  mountain: Mountain,
  tree: TreePine,
  gem: Gem,
  hammer: Hammer,
  building: Building2,
  feather: Feather,
  flame: Flame,
  zap: Zap,
};

/** The drawing of a project's stored sign; null for its letters, and for anything that is no sign. */
export function projectGlyphIcon(stored: string | null | undefined): IconComponent | null {
  const glyph = projectGlyphOf(stored);
  return glyph === 'initial' ? null : PROJECT_GLYPH_ICONS[glyph];
}

/** The drawing of a stored sign; null for the letter, and for anything that is no sign. */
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
