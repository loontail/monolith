// Titles as the window shows them (docs/design/redesign/shell.md 2.3): files, pages and chats name
// themselves, so a title is text only.

import { i18n } from '$lib/i18n/index.svelte';

/** The longest title that is shown. */
export const MAX_TITLE = 200;

/** Control characters (C0, C1) and the ones that turn the reading direction around. */
// eslint-disable-next-line no-control-regex -- removing them is the point
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu;

/** The longest place (a path, an address) that is shown: longer than any real one. */
export const MAX_PLACE = 2000;

function cut(text: string, max: number): string {
  // A character is one unit or two: a text of no more units than `max` fits, and one character
  // more than `max` is all that is looked at of a longer one.
  if (text.length <= max) return text;
  const characters = [...text.slice(0, 2 * (max + 1))];
  return characters.length > max ? `${characters.slice(0, max - 1).join('')}…` : text;
}

/** A title without control and direction characters, on one line, 200 characters at most. */
export function plainTitle(title: string): string {
  return cut(title.replace(HIDDEN, ' ').replace(/\s+/gu, ' ').trim(), MAX_TITLE);
}

/** A path or an address as it is spelled, without control and direction characters. */
export function plainPlace(place: string): string {
  return cut(place.replace(HIDDEN, ' '), MAX_PLACE);
}

/** A file's tab as its name is told apart from others of that name. */
export interface NamedFile {
  readonly id: string;
  readonly title: string;
  /** The folders it is in, the outermost first. */
  readonly folders: readonly string[];
}

/**
 * The folder that tells files of one name apart, for those that need one: the nearest that no other
 * file of the name has at that distance, else as much of the end of its path as no other has.
 */
export function folderHints(files: readonly NamedFile[]): ReadonlyMap<string, string> {
  const key = (text: string) => text.toLocaleLowerCase();
  const byName = Map.groupBy(files, (file) => key(file.title));
  const hints = new Map<string, string>();
  for (const same of byName.values()) {
    if (same.length < 2) continue;
    for (const file of same) {
      const others = same.filter((other) => other !== file);
      const alone = (hint: (f: NamedFile) => string) =>
        others.every((other) => key(hint(other)) !== key(hint(file)));
      const depths = file.folders.map((_folder, i) => i + 1);
      const folder = (n: number) => (f: NamedFile) => f.folders.at(-n) ?? '';
      const path = (n: number) => (f: NamedFile) => f.folders.slice(-n).join('/');
      const n = depths.find((d) => alone(folder(d)));
      const end = depths.find((d) => alone(path(d)));
      if (n !== undefined) hints.set(file.id, folder(n)(file));
      else if (end !== undefined) hints.set(file.id, path(end)(file));
    }
  }
  return hints;
}

/** An unsaved new file's name: "Untitled", then "Untitled 2"; '' for a file that has a name. */
export function untitledName(n: number | null | undefined): string {
  if (n === undefined || n === null) return '';
  return n === 1 ? i18n.t('shell.tab.untitled') : i18n.t('shell.tab.untitledMore', { n });
}
