// The open files: one `FileDoc` per file tab, whatever the tab shows of it, with what the tab strip,
// the header, its popover and the strips show (dirty, saving, conflicts, the caret). The text itself
// lives in the editor chunk's buffer (`editor/buffer.ts`), loaded lazily with the first tab in Edit,
// which hangs itself on `doc.buffer`. This module stays light: it is in the main chunk because the
// tab strip reads it.
//
// Also here: one watcher per root that has open files or a tree on screen (`ws_watch`), autosave,
// the close guard for tabs with unsaved edits, the agents' writes in flight (read from the
// sessions store; nothing is sent to a chat, hard constraint 4), and what a quit leaves:
// what may save itself is saved, the rest is kept as a draft (`DraftKeeper`, drafts.svelte.ts).
//
// An unsaved new file (`file:untitled:<n>`) is a `FileDoc` too, without a root until the user
// saves it into a folder of its project.

import { untrack, type Snippet } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import type {
  FileAccess,
  FileVersion,
  FsChangeBatch,
  FsStat,
  RootInfo,
  SaveEncoding,
  TextMeta,
  WsScope,
} from '$lib/ipc/bindings';
import { pathKey, type TabRef, type TabTarget } from '$lib/layout/strip';
import { untitledName } from '$lib/layout/title';
import { workspace } from '$lib/workspace';
import { type ChatLike, joinPath, normPath, writesInFlight } from './agents';
import { Autosave, type AutosaveBlock, type AutosaveTarget } from './autosave';
import type { FindValue } from './editor/find';
import type { EolKind } from './eol';
import { DEFAULT_INDENT, type Indentation } from './indent';
import type { ViewerFact } from './fileFacts';
import type { OutlineItem } from './outline';
import { pickedRoot } from './roots';

export type DocStatus = 'loading' | 'ready' | 'failed' | 'gone' | 'refused' | 'binary' | 'tooLarge';

/** What a save reported. */
export type SaveOutcome = 'saved' | 'conflict' | 'readOnly' | 'failed' | 'skipped';

export interface SaveOptions {
  /** The user agreed to write over the read-only attribute. */
  overwriteReadOnly?: boolean;
  /**
   * The user's own save of this file (Ctrl+S, a Save they clicked): a guarded file is written
   * too, and an unsaved new file asks for its place. Autosave and a quit never pass it.
   */
  byUser?: boolean;
  /**
   * Format on save first, where it is on: the user's own Ctrl+S and Save All, and the save when the
   * focus leaves the file, never the autosave of a pause.
   */
  format?: boolean;
  /** Asked once more right before the write: a save that came too late writes nothing. */
  wanted?: () => boolean;
}

/** How every text shows: the app's settings Wrap lines and Show spaces (`followTextView`). */
export interface TextView {
  wrap: boolean;
  whitespace: boolean;
}

/** The editor chunk's half of an open file. */
export interface BufferHandle {
  save(options?: SaveOptions): Promise<SaveOutcome>;
  /** Every text shows as `view` says now. */
  show?(view: TextView): void;
  /** The watcher saw the file change: reload a clean buffer, or raise the conflict. */
  diskChanged(): Promise<void>;
  /** The file's definitions and headings; none without a grammar. */
  outline?(): OutlineItem[];
  /** Its file has another name or place; its tab had the id `oldKey`. */
  renamed?(oldKey: string): void;
  /** The text as a draft keeps it. */
  kept?(): KeptText | null;
  /** The text, `\n` between lines (find in files searches it in place of the disk's). */
  text?(): string;
  /** The disk's version the text was read at or last saved as; none for a text without a file. */
  diskVersion?(): FileVersion | null;
  /** The selection when it is one range on one line (find in files takes it as its text). */
  selection?(): string;
  /**
   * Takes `next` as the whole text in one undoable edit (a replace in files); the way back while
   * the text is still `next`, or null when nothing changed or it may not be written.
   */
  replaceText?(next: string): (() => boolean) | null;
  /** Runs a language server's command at the caret (Problems' Quick fix); false: it has none. */
  command?(name: 'quickFix'): boolean;
  dispose(): void;
}

export interface CursorInfo {
  line: number;
  col: number;
  /** Ranges in the selection. */
  ranges: number;
  /** Characters selected over all ranges. */
  selected: number;
}

/** A draft of the file's edits (drafts.svelte.ts): its id, and whether it came back from last time. */
export interface DraftMark {
  id: string;
  restored: boolean;
}

export class FileDoc implements AutosaveTarget {
  /** Its tab's id (it changes when the file is renamed). */
  key: string;
  target = $state.raw<TabTarget>({ scope: { kind: 'project', id: '' } as WsScope, base: '', path: '' });
  /** An unsaved new file's number; null for a file of a root. */
  untitled = $state<number | null>(null);
  /** An unsaved new file's tab name: the name it is suggested to get ('' for none). */
  title = $state('');
  /** The project the file belongs to (an unsaved new file is saved into it). */
  projectId = $state('');
  /** The draft that holds its edits, while one does. */
  draft = $state.raw<DraftMark | null>(null);
  root = $state.raw<RootInfo | null>(null);
  status = $state<DocStatus>('loading');
  /** What the disk says of the file, when it was asked. */
  stat = $state.raw<FsStat | null>(null);
  /** Counts the file's changes on disk: a preview on screen reads again. */
  touched = $state(0);
  /** What the preview's viewer knows of the file, for the popover. */
  facts = $state.raw<readonly ViewerFact[]>([]);
  /** The preview's own control in the header, after the folders (the table picker, an archive's Extract all). */
  header = $state.raw<Snippet | null>(null);
  /** Unsaved edits. */
  isDirty = $state(false);
  saving = $state(false);
  /** The last save's error code (`inUse`, `lossy`, `denied`, …), until the next save. */
  saveError = $state<string | null>(null);
  /**
   * The encoding of a Save with that was not written (it failed, or met the read-only attribute):
   * what its strip names and tries again. The file stays in its own encoding meanwhile.
   */
  triedEncoding = $state.raw<SaveEncoding | null>(null);
  access = $state<FileAccess>('writable');
  /** The file decoded with errors: read-only until reopened with another encoding. */
  lossy = $state(false);
  /** The disk changed, or the file went, under unsaved edits. */
  conflict = $state<null | 'changed' | 'deleted'>(null);
  /** A save met the read-only attribute: the strip offers Overwrite. */
  askOverwrite = $state(false);
  /** The file is gone from the disk (a save writes it again). */
  deleted = $state(false);
  meta = $state.raw<TextMeta | null>(null);
  eolKind = $state<EolKind | 'mixed'>('crlf');
  /** The grammar that colours the text, as the editor names it; null: plain text. */
  language = $state<string | null>(null);
  /** The one its name and first line choose: `language` while the user picked none for the tab. */
  autoLanguage = $state<string | null>(null);
  indentation = $state.raw<Indentation>(DEFAULT_INDENT);
  band = $state<'full' | 'plain'>('full');
  bytes = $state(0);
  cursor = $state.raw<CursorInfo>({ line: 1, col: 1, ranges: 1, selected: 0 });
  /** Counts the edits of the text (what follows it, and is not a transaction). */
  edits = $state(0);
  /** Compare is open (the merge view instead of the editor). */
  comparing = $state(false);
  /** Compare's right side, while it is on screen. */
  compared: (() => string) | null = null;
  /** The last request of its tab that was shown (`Reveal.n`). */
  revealed = 0;
  /** The find bar's state in this file; null before its text is loaded. */
  find = $state.raw<FindValue | null>(null);
  buffer: BufferHandle | null = null;
  /** The buffer is loading (one load at a time). */
  loading: Promise<void> | null = null;
  readonly #store: FilesStore;

  constructor(key: string, target: TabTarget, store: FilesStore) {
    this.key = key;
    this.target = target;
    this.projectId = target.scope.kind === 'project' ? target.scope.id : '';
    this.#store = store;
  }

  /** The file's absolute path, as Windows shows it ('' for an unsaved new file). */
  get path(): string {
    if (this.untitled !== null) return '';
    return joinPath(this.root?.path ?? this.target.base, this.target.path);
  }

  /**
   * A picked file is its own root: its name is the last part of that. An unsaved new file's is
   * the name it is suggested to get, else "Untitled".
   */
  get name(): string {
    if (this.untitled !== null) return this.title || untitledName(this.untitled);
    return (this.target.path || this.target.base).split(/[\\/]/u).pop() ?? this.target.path;
  }

  /** Agents read it as they start: only the user's own save writes it (2.13). */
  get guarded(): boolean {
    return this.access === 'guarded';
  }

  /** Saves write here (the read-only attribute only asks first; a guarded file, the user's save). */
  get writable(): boolean {
    if (this.untitled !== null) return this.status === 'ready';
    return (
      this.status === 'ready' &&
      !this.lossy &&
      (this.access === 'writable' || this.access === 'readOnlyAttribute' || this.access === 'guarded') &&
      !(this.root?.readOnly ?? false)
    );
  }

  dirty(): boolean {
    return this.isDirty;
  }

  blocker(): AutosaveBlock | null {
    if (this.untitled !== null) return 'untitled';
    if (!this.writable) return 'readOnly';
    if (this.conflict) return 'conflict';
    if (this.askOverwrite) return 'readOnly';
    if (this.saving) return 'saving';
    if (this.saveError) return 'failed';
    if (this.guarded) return 'guarded';
    if (this.draft?.restored) return 'restored';
    if (!this.#store.autosave.enabled) return 'off';
    if (this.#store.agentWriting(this.path)) return 'agent';
    return null;
  }

  save(left = false): Promise<SaveOutcome> {
    return this.buffer?.save({ format: left }) ?? Promise.resolve('skipped');
  }
}

/**
 * What keeps the edits no save holds (drafts.svelte.ts). The store asks it at a quit and when a
 * tab goes; the tests' stand-in keeps nothing.
 */
export interface DraftKeeper {
  /** Last time's drafts are known (a buffer that loaded before would miss its draft). */
  readonly ready: Promise<void>;
  /** Last time's draft of a doc that is being read, with its text. */
  find(doc: FileDoc): Promise<{ id: string; kept: KeptText } | null>;
  /** That draft is the doc's now (`restored`: its edits came back over the file as it is). */
  claim(doc: FileDoc, id: string, restored: boolean): void;
  /** Its file cannot take that draft's edits now: they come back as an unsaved new file. */
  rehome(doc: FileDoc, draft: { id: string; kept: KeptText }): Promise<void>;
  /** The doc's file was renamed or moved: its draft names the new place. */
  moved(doc: FileDoc): void;
  /** Writes the drafts of `docs`, and the conflict views' texts, now, and waits for them. */
  flush(docs: readonly FileDoc[]): Promise<void>;
  /** A draft holds the doc's text as it is now. */
  holds(doc: FileDoc): boolean;
  /** No draft of the doc failed: a quit would keep its text. */
  canHold(doc: FileDoc): boolean;
  /** The doc's edits are saved or discarded, or its tab closed: its draft goes. */
  drop(doc: FileDoc): void;
}

/** What a draft keeps of a text. */
export interface KeptText {
  /** The text as it is saved (each line with its own break). */
  text: string;
  encoding: string;
  bom: boolean;
  /** The version of the file the edits were made on (none for an unsaved new file). */
  baseVersion: FileVersion | null;
}

/** Keeps nothing (tests, and the store before the app wires its drafts). */
export const NO_DRAFTS: DraftKeeper = {
  ready: Promise.resolve(),
  find: async () => null,
  claim: () => undefined,
  rehome: async () => undefined,
  moved: () => undefined,
  flush: async () => undefined,
  holds: () => false,
  canHold: () => false,
  drop: () => undefined,
};

/**
 * How long a quit takes at most before the page answers the core. The core waits 3 s for that
 * (`ANSWER_WITHIN`, src-tauri/src/quit.rs) and then ends a quit it has no question for, so what is
 * not on disk by now is listed in the quit dialog instead.
 */
export const QUIT_ANSWER_MS = 2400;
/** Of that, how long a quit waits for what saves itself; the drafts of the rest have the time left. */
export const QUIT_FLUSH_MS = 1500;
/** How long "Save and quit" waits for each file; one that takes longer is not saved yet. */
export const QUIT_SAVE_MS = 8000;
/** How often a running save is looked at meanwhile. */
const LOOK_MS = 25;

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Waits for `work`, whatever comes of it, but not longer than `ms`. */
async function within(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((r) => (timer = setTimeout(r, Math.max(0, ms))));
  await Promise.race([work.catch(() => undefined), late]);
  clearTimeout(timer);
}

interface Watch {
  refs: number;
  id: Promise<number | null>;
  listeners: Set<(batch: FsChangeBatch) => void>;
}

/** What the store reads from the rest of the app (the real stores, or the tests' fakes). */
export interface FilesDeps {
  /** The live chats (the sessions store). */
  chats(): Iterable<ChatLike>;
  /** A tab's file went (its tab closed): what is held for it elsewhere goes too. */
  released?(doc: FileDoc): void;
}

export class FilesStore {
  readonly docs = new SvelteMap<string, FileDoc>();
  readonly autosave: Autosave;
  /** How every text shows; a text loaded later starts so. */
  view = $state.raw<TextView>({ wrap: false, whitespace: false });
  /** A tab close waits for the user's answer about unsaved files. */
  prompt = $state.raw<{ docs: FileDoc[]; tabs: TabRef[] } | null>(null);
  /** Closes tabs the guard held back, once their files are saved or discarded. */
  closeNow: ((ids: string[]) => void) | null = null;
  /** What keeps the edits no save holds (files.ts wires the drafts). */
  drafts: DraftKeeper = NO_DRAFTS;
  #deps: FilesDeps;
  // Bookkeeping, not state: nothing reads these reactively.
  /* eslint-disable svelte/prefer-svelte-reactivity */
  readonly #watches = new Map<string, Watch>();
  readonly #roots = new Map<string, Promise<RootInfo[]>>();
  /** The roots with open files, each watched once for them. */
  readonly #tracked = new Map<string, { docs: Set<string>; off: () => void }>();
  /* eslint-enable svelte/prefer-svelte-reactivity */

  constructor(deps: FilesDeps, autosave = new Autosave()) {
    this.#deps = deps;
    this.autosave = autosave;
  }

  /** The open file of a tab, created on first use; an unsaved new file's too. */
  open(tab: TabRef): FileDoc | null {
    if (tab.kind !== 'file') return null;
    const untitled = tab.untitled ?? null;
    if (!tab.target && (untitled === null || !tab.projectId)) return null;
    let doc = this.docs.get(tab.id);
    if (!doc) {
      const scope: WsScope = { kind: 'project', id: tab.projectId ?? '' };
      doc = new FileDoc(tab.id, tab.target ?? { scope, base: '', path: '' }, this);
      doc.untitled = untitled;
      if (tab.projectId) doc.projectId = tab.projectId;
      this.docs.set(tab.id, doc);
    }
    if (doc.untitled !== null) doc.title = tab.title;
    return doc;
  }

  get(key: string): FileDoc | undefined {
    return this.docs.get(key);
  }

  /** The open file at `target`, in whichever scope it was opened. */
  docAt(target: Pick<TabTarget, 'base' | 'path'>): FileDoc | undefined {
    const same = (doc: FileDoc) =>
      pathKey(doc.target.base) === pathKey(target.base) && pathKey(doc.target.path) === pathKey(target.path);
    return [...this.docs.values()].find(same);
  }

  isDirty(key: string): boolean {
    return this.docs.get(key)?.isDirty ?? false;
  }

  /** The tab's file is gone (its tab closed): so are its edits, and their draft. */
  release(key: string): void {
    const doc = this.docs.get(key);
    if (!doc) return;
    this.autosave.cancel(key);
    this.drafts.drop(doc);
    doc.buffer?.dispose();
    doc.buffer = null;
    this.docs.delete(key);
    this.#untrack(doc);
    this.#deps.released?.(doc);
  }

  /** The files below `base` (a root's folder) open with unsaved edits, by their paths in it. */
  dirtyIn(base: string): string[] {
    return [...this.docs.values()]
      .filter((d) => d.isDirty && pathKey(d.target.base) === pathKey(base))
      .map((d) => d.target.path);
  }

  /** A file whose root is known hears its changes (one watch per root for all open files). */
  track(doc: FileDoc): void {
    const root = doc.root;
    if (!root) return;
    let t = this.#tracked.get(root.id);
    if (!t) {
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
      t = { docs: new Set(), off: this.watch(root, (batch) => this.changed(root, batch)) };
      this.#tracked.set(root.id, t);
    }
    t.docs.add(doc.key);
  }

  #untrack(doc: FileDoc): void {
    const id = doc.root?.id;
    const t = id ? this.#tracked.get(id) : undefined;
    if (!id || !t) return;
    t.docs.delete(doc.key);
    if (t.docs.size > 0) return;
    t.off();
    this.#tracked.delete(id);
  }

  /** A renamed or moved file keeps its buffer under its new tab. */
  retarget(oldKey: string, tab: TabRef): void {
    const doc = this.docs.get(oldKey);
    if (!doc || !tab.target) return;
    const saves = this.autosave.pending(oldKey);
    this.autosave.cancel(oldKey);
    this.docs.delete(oldKey);
    const t = doc.root ? this.#tracked.get(doc.root.id) : undefined;
    t?.docs.delete(oldKey);
    t?.docs.add(tab.id);
    doc.key = tab.id;
    doc.target = tab.target;
    this.docs.set(tab.id, doc);
    // What was about to save still does, under the new name; its draft names that too.
    if (saves) this.autosave.edited(doc);
    this.drafts.moved(doc);
    doc.buffer?.renamed?.(oldKey);
  }

  // ---- Roots ----

  /** The roots of a scope, asked once per run (ids last one run). */
  async roots(scope: WsScope, fresh = false): Promise<RootInfo[]> {
    const key = `${scope.kind}:${scope.id}`;
    if (fresh || !this.#roots.has(key)) {
      const ask = workspace
        .wsRoots(scope)
        .then((r) => (r.status === 'ok' ? r.data : []))
        .catch(() => [] as RootInfo[]);
      this.#roots.set(key, ask);
      void ask.then((list) => {
        if (list.length === 0) this.#roots.delete(key);
      });
    }
    return (await this.#roots.get(key)) ?? [];
  }

  /** The root a tab target lies in (by its folder), or the picked file it is. */
  async rootOf(target: TabTarget): Promise<RootInfo | null> {
    const pick = pickedRoot(target);
    if (pick) return pick;
    const find = (list: RootInfo[]) =>
      list.find((r) => r.path.toLowerCase() === target.base.toLowerCase()) ?? null;
    return find(await this.roots(target.scope)) ?? find(await this.roots(target.scope, true));
  }

  /** Finds a file's root, as it is now, and hears the root's changes; null: there is none any more. */
  async place(doc: FileDoc): Promise<RootInfo | null> {
    const root = await this.rootOf(doc.target);
    if (!root || this.docs.get(doc.key) !== doc) return root;
    if (doc.root && doc.root.id !== root.id) this.#untrack(doc);
    doc.root = root;
    this.track(doc);
    return root;
  }

  // ---- Watching ----

  /** Hears a root's change batches until the returned function is called. */
  watch(root: RootInfo, listener: (batch: FsChangeBatch) => void): () => void {
    let w = this.#watches.get(root.id);
    if (!w) {
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
      const listeners = new Set<(batch: FsChangeBatch) => void>();
      const id = workspace
        .watchRoot(root.id, (batch) => {
          for (const l of listeners) l(batch);
        })
        .catch(() => null);
      w = { refs: 0, id, listeners };
      this.#watches.set(root.id, w);
    }
    const watch = w;
    watch.refs++;
    watch.listeners.add(listener);
    return () => {
      watch.listeners.delete(listener);
      watch.refs--;
      if (watch.refs > 0) return;
      this.#watches.delete(root.id);
      void watch.id.then((id) => {
        if (id !== null) void workspace.wsUnwatch(id).catch(() => undefined);
      });
    };
  }

  /** The open files a batch touches look at the disk. */
  changed(root: RootInfo, batch: FsChangeBatch): void {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a local lookup
    const paths = new Set(batch.changes.map((c) => c.path.toLowerCase()));
    const folders = batch.folders.map((f) => f.toLowerCase());
    for (const doc of this.docs.values()) {
      if (doc.root?.id !== root.id) continue;
      const rel = doc.target.path.toLowerCase();
      const hit =
        batch.rescan ||
        paths.has(rel) ||
        folders.some((f) => f === '' || rel === f || rel.startsWith(`${f}/`));
      if (!hit) continue;
      doc.touched++;
      void doc.buffer?.diskChanged();
    }
  }

  // ---- Agents ----

  /** An agent writes this file right now (autosave waits). */
  agentWriting(path: string): boolean {
    return writesInFlight(this.#deps.chats()).has(normPath(path));
  }

  // ---- Saving and closing ----

  dirtyDocs(): FileDoc[] {
    return [...this.docs.values()].filter((d) => d.isDirty);
  }

  /** Save All: every dirty file that can save now (a conflict waits for its strip). */
  async saveAll(): Promise<void> {
    await Promise.all(this.dirtyDocs().map((d) => (d.conflict ? null : d.buffer?.save({ format: true }))));
  }

  /** Files with edits that neither a save nor a draft would hold if the app quit now. */
  unsafeDocs(): FileDoc[] {
    return this.dirtyDocs().filter((doc) => !this.#savesItself(doc) && !this.drafts.canHold(doc));
  }

  /** How many (a quit asks nothing, and shows no window, while there are none). */
  get unsafe(): number {
    return this.unsafeDocs().length;
  }

  #savesItself(doc: FileDoc): boolean {
    return [null, 'saving'].includes(doc.blocker());
  }

  /**
   * The app is about to quit: saves what saves itself, keeps the rest as drafts, and returns what
   * neither holds. A save that runs already is waited for, and what the user types meanwhile is
   * saved too, at most `withinMs` in all; the drafts are written after that, until `answerMs` from
   * the start. A draft not written by then is returned, so the quit dialog lists it.
   */
  async flushForQuit(withinMs = QUIT_FLUSH_MS, answerMs = QUIT_ANSWER_MS): Promise<FileDoc[]> {
    const start = Date.now();
    const until = start + withinMs;
    const settle = async (doc: FileDoc): Promise<void> => {
      await this.#idle(doc, () => Date.now() < until);
      // Not late: from then on the user decides about it.
      if (doc.isDirty && Date.now() < until && doc.blocker() === null) await doc.save();
    };
    for (let pass = 0; pass < 4 && Date.now() < until; pass++) {
      const docs = this.dirtyDocs().filter((doc) => this.#savesItself(doc));
      if (docs.length === 0) break;
      await within(Promise.allSettled(docs.map(settle)), until - Date.now());
    }
    const left = this.dirtyDocs();
    // What was typed into a conflict view is written too, with or without files left.
    await within(this.drafts.flush(left), start + answerMs - Date.now());
    return left.filter((doc) => doc.isDirty && !this.drafts.holds(doc));
  }

  /**
   * "Save and quit" (the user's click): saves each file and returns those that still hold edits. A
   * save that runs already is waited for first: it may be all that is needed. One that takes longer
   * than `withinMs`, or fails in whatever way, counts as not saved.
   */
  async saveForQuit(docs: readonly FileDoc[], withinMs = QUIT_SAVE_MS): Promise<FileDoc[]> {
    const until = Date.now() + withinMs;
    // Nothing is written late: the user has been told that the file is not saved.
    const wanted = () => Date.now() < until;
    const save = async (doc: FileDoc): Promise<void> => {
      await this.#idle(doc, wanted);
      // A conflict is decided in the file, where both texts show, never by a save from here; an
      // unsaved new file needs a place that only the user can pick, in its tab.
      if (doc.isDirty && !doc.conflict && doc.untitled === null && wanted())
        await doc.buffer?.save({ format: true, byUser: true, wanted });
    };
    await Promise.all(docs.map((doc) => within(save(doc), withinMs)));
    return docs.filter((doc) => doc.isDirty);
  }

  /** Waits until none of `docs` is being saved any more, while `goes` says so. */
  async saved(docs: readonly FileDoc[], goes: () => boolean): Promise<void> {
    await Promise.all(docs.map((doc) => this.#idle(doc, goes)));
  }

  /** Waits for the save of a file that runs now, while `goes` says so. */
  async #idle(doc: FileDoc, goes: () => boolean): Promise<void> {
    while (doc.saving && goes()) await pause(LOOK_MS);
  }

  /**
   * A quit asks about unsaved files: nothing saves itself until the returned function is called
   * (the user goes on). What was edited before that then saves itself again.
   */
  holdAutosave(): () => void {
    this.autosave.hold();
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      this.autosave.release();
      for (const doc of this.dirtyDocs()) this.autosave.edited(doc);
    };
  }

  /** Settings, Wrap lines and Show spaces: every open text shows them at once. */
  shows(view: TextView): void {
    if (view.wrap === this.view.wrap && view.whitespace === this.view.whitespace) return;
    this.view = view;
    for (const doc of this.docs.values()) doc.buffer?.show?.(view);
  }

  /** Settings, Save automatically. Turned on, what was edited meanwhile saves itself too. */
  autosaves(on: boolean): void {
    this.autosave.enabled = on;
    for (const doc of this.dirtyDocs())
      if (on) this.autosave.edited(doc);
      else this.autosave.cancel(doc.key);
  }

  /** Focus left the editors (the window blurred): autosave what may save. */
  flushAll(): void {
    for (const doc of this.dirtyDocs()) this.autosave.flush(doc);
  }

  /**
   * The tab strip is closing `tabs`: returns the ids to hold back. A dirty file that may save
   * itself now is saved first and then closed; the others (autosave off or blocked, an unsaved
   * new file with text) ask the user.
   */
  hold(tabs: readonly TabRef[]): string[] {
    const dirty = tabs.flatMap((t) => {
      const doc = t.kind === 'file' ? this.docs.get(t.id) : undefined;
      return doc?.isDirty ? [{ tab: t, doc }] : [];
    });
    if (dirty.length === 0) return [];
    void this.#settle(dirty);
    return dirty.map((d) => d.tab.id);
  }

  async #settle(dirty: { tab: TabRef; doc: FileDoc }[]): Promise<void> {
    const ask: { tab: TabRef; doc: FileDoc }[] = [];
    const close: string[] = [];
    await Promise.all(
      dirty.map(async (d) => {
        // Autosave off blocks it too ('off').
        const saves = d.doc.blocker() === null;
        if (saves && (await d.doc.save(true)) === 'saved' && !d.doc.isDirty) close.push(d.tab.id);
        else ask.push(d);
      }),
    );
    if (close.length) this.closeNow?.(close);
    if (ask.length) this.prompt = { docs: ask.map((d) => d.doc), tabs: ask.map((d) => d.tab) };
  }

  /** The prompt's answer: save, discard (close without saving) or keep the tabs open. */
  async answer(choice: 'save' | 'discard' | 'cancel'): Promise<void> {
    const prompt = this.prompt;
    this.prompt = null;
    if (!prompt || choice === 'cancel') return;
    if (choice === 'discard') {
      this.closeNow?.(prompt.tabs.map((t) => t.id));
      return;
    }
    const closable: string[] = [];
    for (const [i, doc] of prompt.docs.entries()) {
      const tab = prompt.tabs[i];
      if (!tab) continue;
      if (doc.conflict) continue;
      const saved = await doc.buffer?.save({ format: true, byUser: true });
      // An unsaved new file's tab is its file's now, under the file's id.
      if (saved === 'saved' && !doc.isDirty) closable.push(doc.key);
    }
    if (closable.length) this.closeNow?.(closable);
  }

  /** The strip closed these tabs: their files go. */
  closed(tabs: readonly TabRef[]): void {
    for (const tab of tabs) if (tab.kind === 'file') this.release(tab.id);
  }
}

/** Every open text shows what `view` says, now and whenever it changes (files.ts: the settings). */
export function followTextView(files: FilesStore, view: () => TextView): () => void {
  return $effect.root(() => {
    $effect(() => {
      const now = view();
      untrack(() => files.shows(now));
    });
  });
}
