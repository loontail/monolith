// Who is who: the colours and letters of accounts, Git and browser profiles, authors and hosts
// (docs/design/redesign/design-system.md 2.3, "Identity colours"). They are data, not theme:
// the same in Black and Fog, never the only carrier (a letter and a name stand beside them),
// and away from the colours of states. Only #rrggbb ever reaches a style.

import { contrast, parseHex, type Rgb } from './palette';

/** AI accounts, in the order new ones take them. White letters read on every one. */
export const ACCOUNT_COLORS: readonly string[] = [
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

/** Colours come from the database: only #rrggbb reaches a style property. */
export function safeColor(value: string, fallback = 'var(--fg-faint)'): string {
  return /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
}

/** The colour of a stored account, slate for anything unusable. */
export const identityColor = (stored: string): string => safeColor(stored, '#3d4450');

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
