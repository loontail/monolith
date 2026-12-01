// What was picked and typed in a conflict's merge tool and not saved yet (as merge/model.ts writes
// it): kept by checkout and path, over the version of the file it was done on, and back when the
// tool of that file opens again over the same version. The app keeps it as one of the editor's drafts
// (workspace/drafts.svelte.ts), so neither a quit nor a crash loses it; without them (the views'
// tests) it is kept for the run.

import type { FileVersion, SaveEncoding } from '$lib/ipc/bindings';

/** Whose text it is. */
export interface ConflictPlace {
  /** The project that lists the checkout; null: one only a file's tab found (kept for the run). */
  project: string | null;
  /** The checkout's folder. */
  folder: string;
  /** The file's path in the repository, with `/`. */
  path: string;
}

/** The text the view holds. */
export interface ConflictText {
  text: string;
  /** The version of the file it was typed on. */
  version: FileVersion;
  /** The file's encoding, as the view read it. */
  encoding: SaveEncoding | null;
}

export interface ConflictKeeper {
  /** What was typed into the file's conflict over `version`; null: nothing, or over another one. */
  find(place: ConflictPlace, version: FileVersion): Promise<string | null>;
  /** The view's text now; when it is the file's own (`file`), nothing is kept. */
  keep(place: ConflictPlace, typed: ConflictText, file: string): void;
  /** Marked resolved, or the file changed on disk: what was kept goes. */
  drop(place: ConflictPlace): void;
}

/** One file's conflict, as a key. */
export const conflictKey = (folder: string, path: string): string =>
  `${folder.replaceAll('\\', '/').toLowerCase()}|${path}`;

/** The same version of the file: its size, time and contents. */
export function sameVersion(a: FileVersion, b: FileVersion): boolean {
  return a.size === b.size && a.mtimeMs === b.mtimeMs && (a.sha256 ?? a.tag) === (b.sha256 ?? b.tag);
}

/** Keeps what was typed for this run only. */
export function runKeeper(): ConflictKeeper {
  const typed = new Map<string, ConflictText>();
  return {
    find: async (place, version) => {
      const kept = typed.get(conflictKey(place.folder, place.path));
      return kept && sameVersion(kept.version, version) ? kept.text : null;
    },
    keep: (place, text, file) => {
      const key = conflictKey(place.folder, place.path);
      if (text.text === file) typed.delete(key);
      else typed.set(key, text);
    },
    drop: (place) => void typed.delete(conflictKey(place.folder, place.path)),
  };
}

let keeper: ConflictKeeper = runKeeper();

/** Who keeps the conflicts' texts now. */
export function conflictKeeper(): ConflictKeeper {
  return keeper;
}

/** The app's drafts keep them from now on (workspace/files.ts). */
export function useConflictKeeper(next: ConflictKeeper): void {
  keeper = next;
}
