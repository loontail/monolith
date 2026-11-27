// Drafts (files-editor.md 2.13, 6.2; ADR 0035): the edits no save holds, kept by the core in its
// protected drafts folder so that neither a quit nor a crash loses them. Which edits: an unsaved
// new file's text, and a file's edits that do not save themselves (autosave off, a conflict, a
// read-only, guarded or managed file, a failed save, an agent writing the file, edits that came
// back from last time). A draft is written 500 ms after the last change, at once when the app
// quits, and deleted when the text is saved or discarded or its tab closes.
//
// At the next start every draft's tab comes back, in the background when it was not open, and
// its text with it: a file's edits over the file as it is now with strip 5, or as a conflict
// (strip 1) when the file changed in between; an unsaved new file's text silently. Edits of a file
// that cannot take them any more (its folder is gone, it is no text now) come back as an unsaved new
// file of its project. A rename or move in Files writes the draft again under the new place.
//
// The text typed into a conflict view and not marked resolved (git.md 2.10) is kept the same way
// (`conflicts`): it opens no tab, and comes back when the view of that file opens again over the
// version it was typed on; over another one it goes.
//
// Nothing of a draft goes anywhere but the core's folder: no log, no notice, no chat.

import { untrack } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';
import {
  conflictKey,
  sameVersion,
  type ConflictKeeper,
  type ConflictPlace,
  type ConflictText,
} from '$lib/git/conflict/kept';
import type { DraftInfo, DraftOf, FileVersion, ProjectId } from '$lib/ipc/bindings';
import type { SessionId } from '$lib/runtime/types';
import { type TabRef, type TabTarget, targetId, untitledId } from '$lib/layout/strip';
import { workspace } from '$lib/workspace';
import type { DraftKeeper, FileDoc, FilesStore, KeptText } from './store.svelte';

/** A draft is written this long after the last change. */
export const DRAFT_MS = 500;

/** A tab to open, as the layout takes it. */
export type DraftTab = Omit<TabRef, 'projectId'> & { projectId?: ProjectId | null };

export interface DraftsDeps {
  /** The tabs of the strip. */
  tabs(): readonly TabRef[];
  /** Opens a tab without switching to it. */
  open(tab: DraftTab): void;
  /** Opens an unsaved new file of the project, named `name`, without switching to it. */
  untitled(projectId: ProjectId, name: string): TabRef;
  /** The app knows this chat (a file opened from it is looked for in its folders). */
  knowsChat(id: SessionId): boolean;
  /** Reads a doc's file and its draft (the editor chunk's `loadDoc`). */
  load(doc: FileDoc): Promise<void>;
}

interface Track {
  /** What the doc was the last time it was looked at: edits, unsaved, why it does not save. */
  seen: string;
  timer: ReturnType<typeof setTimeout> | null;
  /** `doc.edits` when its draft was written last; null: none holds its text. */
  written: number | null;
  /** Counts the drops: a write that ends after one is undone. */
  generation: number;
  /** One write or delete at a time, in order. */
  chain: Promise<void>;
}

/** A conflict view's text and its draft. */
interface Typed extends ConflictText {
  /** Whose it is; null: no project lists the checkout, so it is kept for the run only. */
  of: DraftOf | null;
  /** The draft that holds it. */
  id: string | null;
  /** The draft holds the text as it is now. */
  written: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  /** Counts the drops: a write that ends after one is undone. */
  generation: number;
  /** One write or delete at a time, in order. */
  chain: Promise<void>;
}

/** Whose a conflict view's text is, as a draft names it. */
function typedOf(place: ConflictPlace): DraftOf | null {
  if (!place.project) return null;
  return {
    project: place.project,
    chat: null,
    untitled: null,
    name: place.path.split('/').pop() || place.path,
    base: place.folder,
    path: place.path,
    merge: true,
  };
}

/** Whose text a doc is, as a draft names it; null: it cannot be kept (no project). */
export function draftOf(doc: FileDoc): DraftOf | null {
  const scope = doc.target.scope;
  const project = doc.projectId || (scope.kind === 'project' ? scope.id : '');
  if (!project) return null;
  const untitled = doc.untitled;
  return {
    project,
    chat: scope.kind === 'chat' ? scope.id : null,
    untitled,
    name: untitled === null ? doc.name : doc.title,
    base: untitled === null ? doc.target.base : null,
    path: untitled === null ? doc.target.path : null,
    merge: false,
  };
}

/** The tab a draft belongs to; null for a conflict view's text, which opens none. */
export function tabOf(of: DraftOf, knowsChat: (id: SessionId) => boolean): DraftTab | null {
  if (of.merge) return null;
  const untitled = of.untitled ?? null;
  if (untitled !== null)
    return { id: untitledId(untitled), kind: 'file', title: of.name, projectId: of.project, untitled };
  if (!of.base || of.path === undefined || of.path === null) return null;
  const chat = of.chat ?? null;
  const target: TabTarget = {
    scope:
      chat !== null && knowsChat(chat) ? { kind: 'chat', id: chat } : { kind: 'project', id: of.project },
    base: of.base,
    path: of.path,
  };
  const title = target.path.split('/').pop() || of.name;
  return { id: targetId('file', target), kind: 'file', title, projectId: of.project, target };
}

export class Drafts implements DraftKeeper {
  readonly #files: FilesStore;
  readonly #deps: DraftsDeps;
  readonly #ms: number;
  /** Last time's drafts that no doc has taken yet, by their tab's id. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
  readonly #found = new Map<string, DraftInfo>();
  readonly #tracks = new WeakMap<FileDoc, Track>();
  /** The docs whose last draft could not be written (too large, full, the core did not answer). */
  readonly #failed = new SvelteSet<FileDoc>();
  /** The conflict views' texts, by `conflictKey` (bookkeeping, never rendered). */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
  readonly #typed = new Map<string, Typed>();
  /** Last time's conflict texts that no view has taken yet, by `conflictKey`. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
  readonly #typedFound = new Map<string, DraftInfo>();
  /** Drafts read already, for the unsaved new files they come back in (`rehome`), by tab id. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
  readonly #handed = new Map<string, { id: string; kept: KeptText }>();
  #listed: Promise<void> | null = null;
  #stop: (() => void) | null = null;

  /** Keeps what is typed into conflict views (lib/git/conflict/kept.ts). */
  readonly conflicts: ConflictKeeper = {
    find: (place, version) => this.#findTyped(place, version),
    keep: (place, typed, file) => this.#keepTyped(place, typed, file),
    drop: (place) => this.#dropTyped(conflictKey(place.folder, place.path)),
  };

  constructor(files: FilesStore, deps: DraftsDeps, ms = DRAFT_MS) {
    this.#files = files;
    this.#deps = deps;
    this.#ms = ms;
  }

  /** Last time's drafts are known: read once, the first time anything asks. */
  get ready(): Promise<void> {
    this.#listed ??= this.#list();
    return this.#listed;
  }

  async #list(): Promise<void> {
    try {
      const r = await workspace.draftList();
      if (r.status !== 'ok') return;
      for (const info of r.data) {
        const { base, path } = info.of;
        if (info.of.merge && base && path) this.#typedFound.set(conflictKey(base, path), info);
        const tab = tabOf(info.of, this.#deps.knowsChat);
        if (tab) this.#found.set(tab.id, info);
      }
    } catch {
      // The core did not answer: nothing comes back, and nothing is lost on disk.
    }
  }

  /**
   * After the start: the tab of every draft is in the strip (opened in the background when it was
   * not), and its text is read now, so the tab shows that it holds unsaved edits.
   */
  async reopen(): Promise<void> {
    await this.ready;
    const tabs = [...this.#found.keys()];
    for (const id of tabs) {
      const info = this.#found.get(id);
      const want = info ? tabOf(info.of, this.#deps.knowsChat) : null;
      if (!want) continue;
      if (!this.#deps.tabs().some((t) => t.id === id)) this.#deps.open(want);
      const tab = this.#deps.tabs().find((t) => t.id === id);
      const doc = tab ? this.#files.open(tab) : null;
      if (doc && !doc.buffer && !doc.loading)
        doc.loading = this.#deps.load(doc).finally(() => {
          doc.loading = null;
        });
    }
  }

  /** Last time's draft of a doc that is being read, with its text (it stays found until claimed). */
  async find(doc: FileDoc): Promise<{ id: string; kept: KeptText } | null> {
    const handed = this.#handed.get(doc.key);
    if (handed) {
      this.#handed.delete(doc.key);
      return handed;
    }
    await this.ready;
    const info = this.#found.get(doc.key);
    if (!info) return null;
    try {
      const r = await workspace.draftRead(info.id);
      if (r.status !== 'ok') return null;
      const kept: KeptText = {
        text: r.data.text,
        encoding: r.data.encoding,
        bom: r.data.bom,
        baseVersion: r.data.baseVersion ?? null,
      };
      return { id: info.id, kept };
    } catch {
      return null;
    }
  }

  /** The doc's text came back from the draft: it holds that text now. */
  claim(doc: FileDoc, id: string, restored: boolean): void {
    this.#found.delete(doc.key);
    doc.draft = { id, restored };
    const track = this.#track(doc);
    track.written = doc.edits;
    this.#failed.delete(doc);
  }

  /**
   * Last time's edits of a file that cannot take them now (its folder is gone; it is no text the
   * editor takes any more, or could not be read): they come back as an unsaved new file of its
   * project, named as the file, in a tab of its own in the background. There they are saved where
   * the user picks, or discarded as its tab closes; the file's tab shows the file as it is.
   */
  async rehome(doc: FileDoc, draft: { id: string; kept: KeptText }): Promise<void> {
    const info = this.#found.get(doc.key);
    if (info?.id !== draft.id) return;
    this.#found.delete(doc.key);
    const tab = this.#deps.untitled(info.of.project, doc.name);
    const next = this.#files.open(tab);
    if (!next) return;
    this.#handed.set(tab.id, draft);
    const loading = this.#deps.load(next).finally(() => {
      next.loading = null;
    });
    next.loading = loading;
    await loading;
    // The draft is the new file's now, also for the next start.
    if (next.draft?.id === draft.id) await this.#rewrite(next);
  }

  /** The doc's file was renamed or moved: its draft names the new place. */
  moved(doc: FileDoc): void {
    if (doc.draft) void this.#rewrite(doc);
  }

  /** The doc's draft is written again as the doc is now (its place changed). */
  #rewrite(doc: FileDoc): Promise<void> {
    this.#track(doc).written = null;
    return this.#put(doc);
  }

  /** Hears the open files: each change of one that needs a draft writes it a moment later. */
  follow(): () => void {
    this.#stop?.();
    const stop = $effect.root(() => {
      $effect(() => {
        for (const doc of this.#files.docs.values()) {
          // Only an edited file asks why it does not save (an agent's writes are read for that).
          const seen = doc.isDirty ? `${doc.edits}|${doc.blocker()}` : 'clean';
          untrack(() => this.#looked(doc, seen));
        }
      });
    });
    this.#stop = stop;
    return () => {
      stop();
      if (this.#stop === stop) this.#stop = null;
    };
  }

  #track(doc: FileDoc): Track {
    let track = this.#tracks.get(doc);
    if (!track) {
      track = {
        seen: '',
        timer: null,
        written: null,
        generation: 0,
        chain: Promise.resolve(),
      };
      this.#tracks.set(doc, track);
    }
    return track;
  }

  #looked(doc: FileDoc, seen: string): void {
    const track = this.#track(doc);
    if (track.seen === seen) return;
    track.seen = seen;
    this.keep(doc);
  }

  /** The doc changed: its draft is written, or deleted, a moment later. */
  keep(doc: FileDoc): void {
    const track = this.#track(doc);
    if (track.timer !== null) clearTimeout(track.timer);
    track.timer = setTimeout(() => {
      track.timer = null;
      void this.#settle(doc);
    }, this.#ms);
  }

  /** Whether the doc's edits have no safe place on disk now. */
  static needs(doc: FileDoc): boolean {
    if (!doc.isDirty) return false;
    const block = doc.blocker();
    return block !== null && block !== 'saving';
  }

  async #settle(doc: FileDoc): Promise<void> {
    if (this.#files.docs.get(doc.key) !== doc) return;
    if (!doc.isDirty) {
      if (doc.draft) this.drop(doc);
    } else if (Drafts.needs(doc) && !this.holds(doc)) await this.#put(doc);
  }

  /** Writes the doc's draft as its text is now. */
  #put(doc: FileDoc): Promise<void> {
    const track = this.#track(doc);
    const generation = track.generation;
    const run = async (): Promise<void> => {
      if (generation !== track.generation || !doc.isDirty) return;
      const kept = doc.buffer?.kept?.() ?? null;
      const of = draftOf(doc);
      if (!kept || !of) return;
      const edits = doc.edits;
      const put = (id: string | null) =>
        workspace.draftPut({
          id,
          of,
          encoding: kept.encoding,
          bom: kept.bom,
          baseVersion: kept.baseVersion,
          text: kept.text,
        });
      try {
        let r = await put(doc.draft?.id ?? null);
        // The draft went meanwhile (its age, a crash of the folder): a new one.
        if (r.status === 'error' && r.error.code === 'notFound' && doc.draft) r = await put(null);
        if (r.status !== 'ok') {
          this.#failed.add(doc);
          return;
        }
        const id = r.data.id;
        if (generation !== track.generation) {
          // Saved, discarded or closed while it was written: it goes again.
          await workspace.draftDelete([id]).catch(() => undefined);
          return;
        }
        doc.draft = { id, restored: doc.draft?.restored ?? false };
        track.written = edits;
        this.#failed.delete(doc);
      } catch {
        this.#failed.add(doc);
      }
    };
    track.chain = track.chain.then(run, run);
    return track.chain;
  }

  /** A draft holds the doc's text as it is now. */
  holds(doc: FileDoc): boolean {
    const track = this.#tracks.get(doc);
    return track !== undefined && !this.#failed.has(doc) && track.written === doc.edits && doc.draft !== null;
  }

  /** None of the doc's drafts failed: a quit would keep its text. */
  canHold(doc: FileDoc): boolean {
    return !this.#failed.has(doc) && draftOf(doc) !== null;
  }

  /** A quit: the drafts of `docs`, and of the conflict views' texts, are written now. */
  async flush(docs: readonly FileDoc[]): Promise<void> {
    const typed = [...this.#typed.values()].map((entry) => {
      if (entry.timer !== null) clearTimeout(entry.timer);
      entry.timer = null;
      return entry.written || !entry.of ? entry.chain : this.#putTyped(entry);
    });
    await Promise.all([
      ...docs.map((doc) => {
        const track = this.#track(doc);
        if (track.timer !== null) clearTimeout(track.timer);
        track.timer = null;
        return this.holds(doc) ? track.chain : this.#put(doc);
      }),
      ...typed,
    ]);
  }

  /** The doc's edits are saved or discarded, or its tab closed: its draft goes. */
  drop(doc: FileDoc): void {
    const track = this.#track(doc);
    if (track.timer !== null) clearTimeout(track.timer);
    track.timer = null;
    track.generation++;
    track.written = null;
    this.#failed.delete(doc);
    const id = doc.draft?.id ?? null;
    doc.draft = null;
    this.#found.delete(doc.key);
    if (id === null) return;
    const run = async () => {
      await workspace.draftDelete([id]).catch(() => undefined);
    };
    track.chain = track.chain.then(run, run);
  }

  /** Writes and deletes that have not ended yet (tests). */
  async settled(docs: readonly FileDoc[]): Promise<void> {
    await Promise.all([
      ...docs.map((doc) => this.#tracks.get(doc)?.chain),
      ...[...this.#typed.values()].map((entry) => entry.chain),
    ]);
  }

  // ---- The conflict views' texts ----

  async #findTyped(place: ConflictPlace, version: FileVersion): Promise<string | null> {
    const key = conflictKey(place.folder, place.path);
    const kept = this.#typed.get(key);
    if (kept) {
      if (sameVersion(kept.version, version)) return kept.text;
      // The file changed since: what was typed was over another conflict.
      this.#dropTyped(key);
      return null;
    }
    if (!place.project) return null;
    await this.ready;
    const info = this.#typedFound.get(key);
    if (!info) return null;
    this.#typedFound.delete(key);
    try {
      const r = await workspace.draftRead(info.id);
      if (r.status !== 'ok') return null;
      const base = r.data.baseVersion ?? null;
      // Typed over another version, or into a view that came meanwhile: last time's text goes.
      if (!base || !sameVersion(base, version) || this.#typed.has(key)) {
        await workspace.draftDelete([info.id]).catch(() => undefined);
        return null;
      }
      this.#typed.set(key, {
        of: typedOf(place),
        text: r.data.text,
        version: base,
        encoding: { encoding: r.data.encoding, bom: r.data.bom },
        id: info.id,
        written: true,
        timer: null,
        generation: 0,
        chain: Promise.resolve(),
      });
      return r.data.text;
    } catch {
      return null;
    }
  }

  #keepTyped(place: ConflictPlace, typed: ConflictText, file: string): void {
    const key = conflictKey(place.folder, place.path);
    if (typed.text === file) {
      this.#dropTyped(key);
      return;
    }
    let entry = this.#typed.get(key);
    if (entry) {
      entry.text = typed.text;
      entry.version = typed.version;
      entry.encoding = typed.encoding;
      entry.written = false;
    } else {
      entry = {
        ...typed,
        of: typedOf(place),
        id: null,
        written: false,
        timer: null,
        generation: 0,
        chain: Promise.resolve(),
      };
      this.#typed.set(key, entry);
    }
    if (!entry.of) return;
    const kept = entry;
    if (kept.timer !== null) clearTimeout(kept.timer);
    kept.timer = setTimeout(() => {
      kept.timer = null;
      void this.#putTyped(kept);
    }, this.#ms);
  }

  /** Writes a conflict view's draft as its text is now. */
  #putTyped(entry: Typed): Promise<void> {
    const generation = entry.generation;
    const run = async (): Promise<void> => {
      const of = entry.of;
      if (generation !== entry.generation || entry.written || !of) return;
      const { text, version } = entry;
      // The view reads the file as text; one it could not tell the encoding of is kept as UTF-8.
      const encoding = entry.encoding ?? { encoding: 'UTF-8', bom: false };
      const put = (id: string | null) =>
        workspace.draftPut({
          id,
          of,
          encoding: encoding.encoding,
          bom: encoding.bom,
          baseVersion: version,
          text,
        });
      try {
        let r = await put(entry.id);
        // The draft went meanwhile (its age): a new one.
        if (r.status === 'error' && r.error.code === 'notFound' && entry.id) r = await put(null);
        // Not written (a full folder, the core did not answer): the next change, or a quit, tries again.
        if (r.status !== 'ok') return;
        if (generation !== entry.generation) {
          await workspace.draftDelete([r.data.id]).catch(() => undefined);
          return;
        }
        entry.id = r.data.id;
        entry.written = entry.text === text;
      } catch {
        // As above: the text stays here for the run.
      }
    };
    entry.chain = entry.chain.then(run, run);
    return entry.chain;
  }

  /** Marked resolved, or the file changed: the text and its drafts go, this run's and last time's. */
  #dropTyped(key: string): void {
    const found = this.#typedFound.get(key);
    this.#typedFound.delete(key);
    const entry = this.#typed.get(key);
    this.#typed.delete(key);
    if (entry) {
      if (entry.timer !== null) clearTimeout(entry.timer);
      entry.timer = null;
      entry.generation++;
    }
    const ids = [entry?.id, found?.id].filter((id): id is string => typeof id === 'string');
    if (ids.length === 0) return;
    const run = async () => {
      await workspace.draftDelete(ids).catch(() => undefined);
    };
    if (entry) entry.chain = entry.chain.then(run, run);
    else void run();
  }
}
