// Titles as the window shows them (docs/design/redesign/shell.md 2.3): files, pages and chats name
// themselves, so a title is text only.

/** The longest title that is shown. */
export const MAX_TITLE = 200;

/** Control characters (C0, C1) and the ones that turn the reading direction around. */
// eslint-disable-next-line no-control-regex -- removing them is the point
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu;

/** A title without control and direction characters, on one line, 200 characters at most. */
export function plainTitle(title: string): string {
  const text = title.replace(HIDDEN, ' ').replace(/\s+/gu, ' ').trim();
  const characters = [...text];
  return characters.length > MAX_TITLE ? `${characters.slice(0, MAX_TITLE - 1).join('')}…` : text;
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
 * file of the name has at that distance.
 */
export function folderHints(files: readonly NamedFile[]): ReadonlyMap<string, string> {
  const key = (text: string) => text.toLocaleLowerCase();
  const byName = Map.groupBy(files, (file) => key(file.title));
  const hints = new Map<string, string>();
  for (const same of byName.values()) {
    if (same.length < 2) continue;
    for (const file of same) {
      const others = same.filter((other) => other !== file);
      const up = (f: NamedFile, distance: number) => f.folders.at(-1 - distance);
      for (let distance = 0; distance < file.folders.length; distance++) {
        const folder = up(file, distance) ?? '';
        if (others.some((other) => key(up(other, distance) ?? '') === key(folder))) continue;
        hints.set(file.id, folder);
        break;
      }
    }
  }
  return hints;
}
