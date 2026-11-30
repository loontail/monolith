// How a project looks: a rounded square of its colour with a sign, an emoji or one or two letters
// (an AI account is a circle; the shape tells them apart). The user picks the sign, the emoji, the
// letters and the colour (`project.meta.<id>`, app/project_meta.rs; the signs and colours are
// those of every mark, lib/identity.ts); without that the letters come from the project's name and
// the colour from its folder, so a project looks the same on every start. Pure.

import { emojiShaped } from '$lib/emoji';
import { glyphOf, paletteColor, type MarkGlyph, type MarkLook } from '$lib/identity';
import type { ProjectItem } from '$lib/ipc/client';

/** The colours a folder gives a project, by a hash of its path (all of the palette). */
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

/** What the core keeps of a project's look. */
export interface StoredLook {
  glyph: string;
  letters: string | null;
  color: string | null;
  emoji?: string | null;
}

/** How a project is drawn. */
export interface ProjectLook {
  /** `initial`: its letters, or its emoji. */
  glyph: MarkGlyph;
  /** One or two letters, upper case: the user's, or those of its name. */
  letters: string;
  /** #rrggbb; null: no colour. */
  color: string | null;
  /** The emoji the user picked; null: none. */
  emoji: string | null;
}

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
  return {
    glyph: 'initial',
    letters: projectLetters(project.name),
    color: projectColor(project.path),
    emoji: null,
  };
}

/** Letters as the user may type them: one or two letters or digits. */
export function validLetters(text: string): boolean {
  const chars = [...text.trim()];
  return chars.length > 0 && chars.length <= MAX_LETTERS && chars.every((ch) => /[\p{L}\p{N}]/u.test(ch));
}

/**
 * A project's look as the icon editor takes it: the letters its user typed only (those of its name
 * are the editor's `made`).
 */
export function editorLook(
  project: Pick<ProjectItem, 'name' | 'path'>,
  stored: StoredLook | null | undefined,
): MarkLook {
  const look = projectLook(project, stored);
  const own = look.glyph === 'initial' && !look.emoji && stored?.letters && validLetters(stored.letters);
  return {
    glyph: look.glyph,
    emoji: look.emoji,
    letters: own ? (stored?.letters ?? '').trim().toLocaleUpperCase() : null,
    color: look.color,
  };
}

/** What the core keeps of a look the editor made; null: the one made from the name and folder. */
export function lookToStore(project: Pick<ProjectItem, 'name' | 'path'>, look: MarkLook): StoredLook | null {
  const made = madeLook(project);
  if (look.glyph === 'initial' && !look.emoji && !look.letters && look.color === made.color) return null;
  return { glyph: look.glyph, letters: look.letters, color: look.color, emoji: look.emoji };
}

/** How a project is drawn: what the user picked over what is made, each part on its own. */
export function projectLook(
  project: Pick<ProjectItem, 'name' | 'path'>,
  stored: StoredLook | null | undefined,
): ProjectLook {
  const made = madeLook(project);
  if (!stored) return made;
  const color = stored.color === null ? null : paletteColor(stored.color);
  const letters = stored.letters && validLetters(stored.letters) ? stored.letters.trim() : made.letters;
  const emoji = emojiShaped(stored.emoji) ? stored.emoji : null;
  return {
    glyph: emoji ? 'initial' : glyphOf(stored.glyph),
    letters: letters.toLocaleUpperCase(),
    // A colour there is not (any more): the made one.
    color: color === undefined ? made.color : color,
    emoji,
  };
}
