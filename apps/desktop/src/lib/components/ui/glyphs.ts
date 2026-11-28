// The drawing of each sign an AI account or a browser profile can have instead of its letter
// (`MARK_GLYPHS`, lib/identity.ts), and the size it is drawn at in a mark.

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

/** A sign in a mark of `size` px: a little over half of it, never under 10. */
export const glyphSize = (size: number): number => Math.max(10, Math.round(size * 0.58));
