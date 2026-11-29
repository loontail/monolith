// What a file's tab can show of it, and what it opens in:
// Preview, Edit, Blame and History, decided from the name with the core's kind and size when known;
// Blame is Edit with who wrote each line beside it, and it and History are there only for a file git
// tracks. Diff is no chip: a row of the Git area or of a
// chat's changes opens it, and a file in conflict has it as Merge. The mode the user last picked by a
// chip for an extension wins over the table (a per-window convenience); an HTML file always opens as
// its source, and its tab's header offers the page in the browser.

import type { FsStat } from '$lib/ipc/bindings';
import type { FileMode } from '$lib/layout/strip';
import { extensionOf, hasSource, hasTree, isPage, LARGE_TEXT, viewerOf } from './preview';
import type { DocStatus } from './store.svelte';

type Stat = Pick<FsStat, 'kind' | 'size'> | null;

/** Every mode, in the order of the chips (Merge, a file in conflict's Diff, stands after Edit). */
const ORDER: readonly FileMode[] = ['preview', 'edit', 'diff', 'blame', 'history'];
/** Text that is read as well as written: its chips. */
const ALL: readonly FileMode[] = ['preview', 'edit', 'blame', 'history'];
const TEXT: readonly FileMode[] = ['edit', 'blame', 'history'];
/** What only a file git tracks has. */
const ofGit = (mode: FileMode): boolean => mode === 'blame' || mode === 'history';

/** A picture the window draws itself: its Diff is the old and the new one side by side. */
export function isPicture(name: string, stat: Stat): boolean {
  return viewerOf(name, stat) === 'image';
}

/** The file is text, which Edit and Blame show; else it has its preview. */
export function isText(name: string, stat: Stat): boolean {
  const viewer = viewerOf(name, stat);
  return viewer === null || (viewer !== 'cad' && hasSource(viewer, name));
}

/** The editor shows in this mode: Blame is Edit with who wrote each line. */
export const editorMode = (mode: FileMode | undefined): boolean => mode === 'edit' || mode === 'blame';

/**
 * The chips of a file, in their order; Blame and History only where git tracks it (`tracked`): one
 * that is not text has its preview, and its History beside it then.
 */
export function modesOf(name: string, stat: Stat, tracked = false): readonly FileMode[] {
  if (!isText(name, stat)) return tracked ? ['preview', 'history'] : ['preview'];
  // Read line by line, never as a whole.
  if ((stat?.size ?? 0) > LARGE_TEXT) return ['edit'];
  const modes = viewerOf(name, stat) !== null || hasTree(name, stat?.size) ? ALL : TEXT;
  return tracked ? modes : modes.filter((m) => !ofGit(m));
}

/** What a file opens in; `hasLine`: at a place in its text. */
export function defaultMode(name: string, stat: Stat, hasLine: boolean): FileMode {
  const modes = modesOf(name, stat);
  if (hasLine && modes.includes('edit')) return 'edit';
  if (isPage(name) && modes.includes('edit')) return 'edit';
  const picked = pickedMode(name);
  if (picked && modes.includes(picked)) return picked;
  // Data is written more often than looked at: its tree is a chip away.
  const data = viewerOf(name, stat) === 'json' || hasTree(name, stat?.size);
  return modes.includes('preview') && !data ? 'preview' : 'edit';
}

export interface FileView {
  mode: FileMode;
  /** The chips, in their order; Diff is among them only as Merge. */
  modes: readonly FileMode[];
}

/** What a tab shows and offers: what was asked for, as far as its file allows it. */
export function fileView(of: {
  name: string;
  stat: Stat;
  /** What reading its text came to. */
  status: DocStatus;
  asked: FileMode | undefined;
  /**
   * Git tracks the file: it has Blame and History. Null while that is not known: a mode of them that
   * was asked for stays.
   */
  tracked?: boolean | null;
  /** The file is in conflict: its Diff is a chip, Merge. */
  merge?: boolean;
}): FileView {
  // The text turned out to be bytes, or too long to edit.
  const tracked = of.tracked === true;
  if (of.status === 'binary')
    return { mode: 'preview', modes: tracked ? ['preview', 'history'] : ['preview'] };
  if (of.status === 'tooLarge') return { mode: 'edit', modes: ['edit'] };
  const modes = modesOf(of.name, of.stat, tracked);
  // A text found to be over 20 MB is read line by line in Edit alone (2.5): a preview its name chose
  // before its size was known (a pick of Search or the + menu) gives way; so does Blame or History of
  // a file git does not track.
  const large = modes.length === 1 && modes[0] === 'edit';
  const gone = (large && of.asked === 'preview') || (of.asked && ofGit(of.asked) && of.tracked === false);
  const asked = gone ? undefined : of.asked;
  const mode = asked ?? defaultMode(of.name, of.stat, false);
  const merge = of.merge === true && modes.includes('edit');
  // Text that is asked for where only a preview is offered ("Open as text"); a Diff is no chip.
  const chip = (m: FileMode) => (m === 'diff' ? merge : m === mode || modes.includes(m));
  return { mode, modes: ORDER.filter(chip) };
}

// ---- The mode picked last, by extension ----

const PICKED_KEY = 'monolith.file.mode';
/** Extensions that are remembered at most. */
const PICKED_CAP = 200;

type Picked = Record<string, 'preview' | 'edit'>;

function readPicked(): Picked {
  try {
    const value: unknown = JSON.parse(globalThis.localStorage?.getItem(PICKED_KEY) ?? '{}');
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Picked) : {};
  } catch {
    return {};
  }
}

/** Preview or Edit as last picked for files of this extension; null: never. */
export function pickedMode(name: string): 'preview' | 'edit' | null {
  const ext = extensionOf(name);
  const mode = ext === '' || isPage(name) ? undefined : readPicked()[ext];
  return mode === 'preview' || mode === 'edit' ? mode : null;
}

/** The user picked a mode by its chip. */
export function rememberMode(name: string, mode: FileMode): void {
  const ext = extensionOf(name);
  if (ext === '' || isPage(name) || (mode !== 'preview' && mode !== 'edit')) return;
  // Only where there is a choice.
  if (!modesOf(name, null).includes('preview')) return;
  try {
    const all = Object.entries(readPicked()).filter(([key]) => key !== ext);
    const next = Object.fromEntries([...all.slice(1 - PICKED_CAP), [ext, mode]]);
    globalThis.localStorage?.setItem(PICKED_KEY, JSON.stringify(next));
  } catch {
    // No storage: files open in what the table says.
  }
}
