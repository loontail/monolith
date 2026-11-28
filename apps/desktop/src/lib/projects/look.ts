// How a project looks: a rounded square of a tint of its colour with a sign or one or two letters in
// a shade of it (an AI account is a circle; the shape tells them apart). The user picks the sign,
// the letters and the colour (`project.meta.<id>`, app/project_meta.rs); without that the letters
// come from the project's name and the colour from its folder, so a project looks the same on every
// start. Pure.

import type { ProjectItem } from '$lib/ipc/client';

/**
 * The signs a project can show instead of its letters, in the order the choice offers them; the
 * first is the letters. Plain things, never a product's mark. The core keeps the same names
 * (`project_meta::GLYPHS`).
 */
export const PROJECT_GLYPHS = [
  'initial',
  'map',
  'box',
  'layers',
  'database',
  'server',
  'globe',
  'terminal',
  'code',
  'rocket',
  'leaf',
  'flask',
  'cpu',
  'puzzle',
  'book',
  'wrench',
  'palette',
  'mountain',
  'tree',
  'gem',
  'hammer',
  'building',
  'feather',
  'flame',
  'zap',
] as const;
export type ProjectGlyph = (typeof PROJECT_GLYPHS)[number];

/** The colours of projects, in the order the choice offers them (the core's `COLORS`). */
export const PROJECT_COLORS: readonly string[] = [
  '#3d4450', // slate
  '#4a7193', // steel
  '#2f6fd0', // blue
  '#5a5fd0', // indigo
  '#9c3f6f', // plum
  '#b4552d', // rust
  '#6b7230', // olive
  '#3f7f3a', // green
  '#2f7d6b', // sea
];

/** The most letters a project shows. */
export const MAX_LETTERS = 2;
/** Under this size a tile shows one letter only. */
export const ONE_LETTER_UNDER = 26;

/** What the core keeps of a project's look. */
export interface StoredLook {
  glyph: string;
  letters: string | null;
  color: string | null;
}

/** How a project is drawn. */
export interface ProjectLook {
  /** `initial`: its letters. */
  glyph: ProjectGlyph;
  /** One or two letters, upper case. */
  letters: string;
  /** #rrggbb; null: no colour. */
  color: string | null;
}

/** A stored sign as one there is; anything else is the letters. */
export const projectGlyphOf = (stored: string | null | undefined): ProjectGlyph =>
  (PROJECT_GLYPHS as readonly string[]).includes(stored ?? '') ? (stored as ProjectGlyph) : 'initial';

/** The words of a name: split at dashes, underscores, dots, spaces and a small letter before a capital. */
function words(name: string): string[] {
  return name
    .trim()
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .split(/[\s._\-–—/\\]+/u)
    .filter((w) => /[\p{L}\p{N}]/u.test(w));
}

/** The first letter or digit of a word. */
const first = (word: string): string => [...word].find((ch) => /[\p{L}\p{N}]/u.test(ch)) ?? '';

/**
 * The letters a name gives: the first of each of its first two words ("billing-api": BA,
 * "designTokens": DT), one for a name of one word ("atlas": A); "?" for a name without letters.
 */
export function projectLetters(name: string): string {
  const letters = words(name).slice(0, MAX_LETTERS).map(first).join('').toLocaleUpperCase();
  return letters === '' ? '?' : letters;
}

/** A stable number from a text (FNV-1a). */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (const ch of text) {
    h ^= ch.codePointAt(0) ?? 0;
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** The colour a folder gives a project: the same folder always the same, whatever its case or slashes. */
export function projectColor(path: string): string {
  const key = path.trim().replaceAll('/', '\\').replace(/\\+$/u, '').toLowerCase();
  return PROJECT_COLORS[hash(key) % PROJECT_COLORS.length] as string;
}

/** The look made from the name and the folder: what a project has until the user picks one. */
export function madeLook(project: Pick<ProjectItem, 'name' | 'path'>): ProjectLook {
  return { glyph: 'initial', letters: projectLetters(project.name), color: projectColor(project.path) };
}

/** Letters as the user may type them: one or two letters or digits. */
export function validLetters(text: string): boolean {
  const chars = [...text.trim()];
  return chars.length > 0 && chars.length <= MAX_LETTERS && chars.every((ch) => /[\p{L}\p{N}]/u.test(ch));
}

/** How a project is drawn: what the user picked over what is made, each part on its own. */
export function projectLook(
  project: Pick<ProjectItem, 'name' | 'path'>,
  stored: StoredLook | null | undefined,
): ProjectLook {
  const made = madeLook(project);
  if (!stored) return made;
  const color = stored.color === null ? null : PROJECT_COLORS.find((c) => c === stored.color?.toLowerCase());
  const letters = stored.letters && validLetters(stored.letters) ? stored.letters.trim() : made.letters;
  return {
    glyph: projectGlyphOf(stored.glyph),
    letters: letters.toLocaleUpperCase(),
    // A colour there is not (any more): the made one.
    color: color === undefined ? made.color : color,
  };
}

/** The letters a tile of `size` px shows: one under 26 px. */
export const lettersAt = (letters: string, size: number): string =>
  size < ONE_LETTER_UNDER ? ([...letters][0] ?? '?') : letters;
