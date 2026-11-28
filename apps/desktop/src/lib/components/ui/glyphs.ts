// The drawing of each sign an AI account or a browser profile can have instead of its letter
// (`MARK_GLYPHS`, lib/identity.ts), and the size it is drawn at in a mark.

import { glyphOf, type MarkGlyph } from '$lib/identity';
import {
  Briefcase,
  Building2,
  Code,
  Coffee,
  FlaskConical,
  Globe,
  GraduationCap,
  Heart,
  House,
  Leaf,
  Moon,
  Mountain,
  Rocket,
  Star,
  User,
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

/** The drawing of a stored sign; null for the letter, and for anything that is no sign. */
export function glyphIcon(stored: string | null | undefined): IconComponent | null {
  const glyph = glyphOf(stored);
  return glyph === 'initial' ? null : GLYPH_ICONS[glyph];
}

/** A sign in a mark of `size` px: a little over half of it, never under 10. */
export const glyphSize = (size: number): number => Math.max(10, Math.round(size * 0.58));
