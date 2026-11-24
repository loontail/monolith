// The review queue (W4-03): the user's word on each change a chat made, and Revert. The model
// and the text work are in `review.ts`.
//
// - **Nothing happens by itself** (C4): Keep and Revert run from clicks only. Keep writes no
//   file. Nothing is sent to a chat.
// - **Revert** reads the file, puts the change's old lines back and writes it with
//   `review_write` over exactly the version it read. The core refuses a file the chat's own
//   finished edits do not name, a path outside the chat's folders, protected and view-only
//   names, and a file that changed meanwhile. A file Claude created goes to the Recycle Bin.
// - **Refused before any write**: a file with unsaved edits in a tab (save them first), one an
//   agent writes right now (L11), and a change that is not in the file any more.
// - **Comments** on lines wait here (this run only) until a click puts them all into the chat's
//   composer draft; nothing is sent (C4).
// - **Decisions** live in the webview's storage per chat: a convenience like the tab sets, so
//   losing them only brings changes back into the queue.

import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type { LineComment } from '$lib/chat/ranges';
import type { WsScope } from '$lib/ipc/bindings';
import { parseOpenedText, workspace } from '$lib/workspace';
import { normPath } from './agents';
import {
  buildTurns,
  type Decision,
  type EditLike,
  type RevertError,
  revertChanges,
  type ReviewChange,
  type ReviewFile,
  type ReviewTurn,
  sameCreated,
} from './review';

/** Why a revert did not happen (`review.error.*`). */
export type ReviewError =
  | RevertError
  | 'dirty'
  | 'agent'
  | 'busy'
  | 'conflict'
  | 'lossy'
  | 'gone'
  | 'refused'
  | 'inUse'
  | 'readOnly'
  | 'failed';

/** A live chat as the queue reads it. */
export interface ReviewChat {
  readonly id: string;
  readonly title: string;
  readonly edits: readonly EditLike[];
}

/** An open file tab of a path. */
export interface OpenDoc {
  readonly isDirty: boolean;
  readonly buffer: { diskChanged(): Promise<void> } | null;
}

/** A comment that waits, on a row of a change. */
export interface PendingComment extends LineComment {
  readonly changeId: string;
  readonly row: number;
}

export interface ReviewDeps {
  chat(id: string): ReviewChat | null;
  /** The open tabs of a file (`normPath`). */
  openDocs(key: string): Iterable<OpenDoc>;
  /** An agent writes this file right now. */
  agentWriting(path: string): boolean;
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
}

/** A change that waits for the user, with its chat (the editor's marks). */
export interface PendingChange {
  readonly chatId: string;
  readonly title: string;
  readonly path: string;
  readonly change: ReviewChange;
}

const PREFIX = 'monolith.review.';
const CHATS = 'monolith.review.chats';
const MAX_CHATS = 40;
const MAX_DECISIONS = 1000;
/** The editor's own limit: larger files are not read here. */
const MAX_BYTES = 20 * 1024 * 1024;

type Decisions = Map<string, Decision>;

export class ReviewQueue {
  /** Files being reverted (`<chat>|<path key>`). */
  readonly busy = new SvelteSet<string>();
  /** The last refused revert per change, until the next try. */
  readonly errors = new SvelteMap<string, ReviewError>();
  /** The comments that wait, per chat. */
  readonly comments = new SvelteMap<string, readonly PendingComment[]>();
  readonly #deps: ReviewDeps;
  // Plain caches behind `#version`: a read inside a template may load a chat's decisions,
  // which must not count as a state change.
  /* eslint-disable svelte/prefer-svelte-reactivity */
  readonly #decisions = new Map<string, Decisions>();
  /* eslint-enable svelte/prefer-svelte-reactivity */
  readonly #turns = new WeakMap<readonly EditLike[], ReviewTurn[]>();
  readonly #keys = new WeakMap<readonly EditLike[], { version: number; keys: Set<string> }>();
  #version = $state(0);

  constructor(deps: ReviewDeps) {
    this.#deps = deps;
  }

  // ---- Reading ----

  /** The chat's edits by turn, newest first. */
  turns(chatId: string): ReviewTurn[] {
    const chat = this.#deps.chat(chatId);
    return chat ? this.#turnsOf(chat) : [];
  }

  #turnsOf(chat: ReviewChat): ReviewTurn[] {
    let turns = this.#turns.get(chat.edits);
    if (!turns) {
      turns = buildTurns(chat.edits);
      this.#turns.set(chat.edits, turns);
    }
    return turns;
  }

  /** The user's word on a change, or null while it waits. */
  decision(chatId: string, id: string): Decision | null {
    void this.#version;
    return this.#of(chatId).get(id) ?? null;
  }

  /** The changes of a file or a turn that wait for the user. */
  pendingOf(chatId: string, changes: readonly ReviewChange[]): ReviewChange[] {
    void this.#version;
    const known = this.#of(chatId);
    return changes.filter((c) => !known.has(c.id));
  }

  /** How many of the chat's changes wait, all of them or one file's (`normPath`). */
  count(chatId: string, key?: string): number {
    let n = 0;
    for (const turn of this.turns(chatId))
      for (const file of turn.files)
        if (key === undefined || file.key === key) n += this.pendingOf(chatId, file.changes).length;
    return n;
  }

  /** Whether the chat's edits of a file wait for the user (the "edited by Claude" marks). */
  hasPending(chatId: string, key: string): boolean {
    const chat = this.#deps.chat(chatId);
    if (!chat) return false;
    const version = this.#version;
    let cached = this.#keys.get(chat.edits);
    if (cached?.version !== version) {
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a cache behind #version
      const keys = new Set<string>();
      for (const turn of this.#turnsOf(chat))
        for (const file of turn.files)
          if (this.pendingOf(chatId, file.changes).length > 0) keys.add(file.key);
      cached = { version, keys };
      this.#keys.set(chat.edits, cached);
    }
    return cached.keys.has(key);
  }

  /** The changes of a file that wait, oldest first, over some chats (the editor's marks). */
  pendingIn(chats: Iterable<ReviewChat>, key: string): PendingChange[] {
    const out: PendingChange[] = [];
    for (const chat of chats)
      for (const turn of [...this.#turnsOf(chat)].reverse())
        for (const file of turn.files)
          if (file.key === key)
            for (const change of this.pendingOf(chat.id, file.changes))
              out.push({ chatId: chat.id, title: chat.title, path: file.path, change });
    return out;
  }

  // ---- Deciding ----

  /** Keep: the changes are reviewed; no file is touched. */
  keep(chatId: string, changes: readonly ReviewChange[]): void {
    const waiting = this.pendingOf(chatId, changes);
    for (const c of waiting) this.errors.delete(c.id);
    this.#decide(chatId, waiting, 'kept');
  }

  /** Keeps everything of the chat that waits. */
  keepAll(chatId: string): void {
    this.keep(
      chatId,
      this.turns(chatId).flatMap((t) => t.files.flatMap((f) => f.changes)),
    );
  }

  /**
   * Reverts changes of one file (a click only): all of them in one version-checked write, or
   * none. Only changes of this chat that still wait count, whatever `ids` says.
   */
  async revert(chatId: string, path: string, ids: readonly string[]): Promise<ReviewError | null> {
    const key = normPath(path);
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a local lookup
    const wanted = new Set(ids);
    const files = [...this.turns(chatId)].reverse().flatMap((t) => t.files.filter((f) => f.key === key));
    const changes = this.pendingOf(
      chatId,
      files.flatMap((f) => f.changes.filter((c) => wanted.has(c.id) && c.kind !== 'opaque')),
    );
    const file = files[0];
    if (!file || changes.length === 0) return 'notRevertable';
    const lock = `${chatId}|${key}`;
    if (this.busy.has(lock)) return 'busy';
    for (const c of changes) this.errors.delete(c.id);
    this.busy.add(lock);
    let error: ReviewError | null;
    try {
      error = await this.#revert(chatId, file, changes);
    } catch {
      error = 'failed';
    } finally {
      this.busy.delete(lock);
    }
    if (error) for (const c of changes) this.errors.set(c.id, error);
    else {
      this.#decide(chatId, changes, 'reverted');
      // Open tabs of the file are clean (checked above): they reload and keep the cursor.
      for (const doc of this.#deps.openDocs(key)) void doc.buffer?.diskChanged();
    }
    return error;
  }

  async #revert(chatId: string, file: ReviewFile, changes: ReviewChange[]): Promise<ReviewError | null> {
    for (const doc of this.#deps.openDocs(file.key)) if (doc.isDirty) return 'dirty';
    if (this.#deps.agentWriting(file.path)) return 'agent';
    const scope = { kind: 'chat', id: chatId } as WsScope;
    const found = await workspace.fsResolve(scope, [file.path]);
    if (found.status !== 'ok') return 'refused';
    const at = found.data[0];
    if (!at || at.isDir) return 'gone';
    const opened = await workspace.fsOpenText(at.root, at.path, null, MAX_BYTES);
    if (opened.status !== 'ok') return opened.error.code === 'notFound' ? 'gone' : 'refused';
    const disk = parseOpenedText(opened.data);
    if (disk.meta.lossy) return 'lossy';
    const created = changes.find((c) => c.kind === 'created');
    const text = revertChanges(
      disk.text,
      changes.filter((c) => c.kind === 'hunk'),
    );
    if (typeof text === 'string') return text;
    // Typing or an agent's write may have started while the file was read.
    for (const doc of this.#deps.openDocs(file.key)) if (doc.isDirty) return 'dirty';
    if (this.#deps.agentWriting(file.path)) return 'agent';
    const done = created
      ? // Only while it holds what Claude wrote: anything else in it is not Claude's.
        sameCreated(text.text, created)
        ? await workspace.reviewTrash(chatId, file.path, disk.version)
        : 'stale'
      : await workspace.reviewWrite(
          chatId,
          file.path,
          text.text,
          { encoding: disk.meta.encoding, bom: disk.meta.bom },
          disk.version,
        );
    if (done === 'stale') return 'stale';
    if (done.status === 'ok') return null;
    switch (done.error.code) {
      case 'conflict':
      case 'lossy':
      case 'inUse':
      case 'readOnly':
        return done.error.code;
      case 'notFound':
        return 'gone';
      case 'notEdited':
      case 'notCreated':
      case 'outside':
      case 'denied':
        return 'refused';
      default:
        return 'failed';
    }
  }

  // ---- Comments ----

  /** Sets the comment on a row; an empty one removes it. */
  comment(chatId: string, c: PendingComment): void {
    const others = (this.comments.get(chatId) ?? []).filter(
      (x) => x.changeId !== c.changeId || x.row !== c.row,
    );
    this.comments.set(chatId, c.comment.trim() ? [...others, c] : others);
  }

  /** The comments that wait, in the order written; they are gone from the queue. */
  takeComments(chatId: string): readonly PendingComment[] {
    const list = this.comments.get(chatId) ?? [];
    this.comments.delete(chatId);
    return list;
  }

  // ---- Storage ----

  #of(chatId: string): Decisions {
    let known = this.#decisions.get(chatId);
    if (!known) {
      known = this.#load(chatId);
      this.#decisions.set(chatId, known);
    }
    return known;
  }

  #load(chatId: string): Decisions {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- behind #version
    const out: Decisions = new Map();
    try {
      const raw: unknown = JSON.parse(this.#deps.storage?.getItem(PREFIX + chatId) ?? 'null');
      if (Array.isArray(raw))
        for (const e of raw.slice(-MAX_DECISIONS))
          if (Array.isArray(e) && typeof e[0] === 'string') out.set(e[0], e[1] === 'r' ? 'reverted' : 'kept');
    } catch {
      // Unreadable storage: every change waits again.
    }
    return out;
  }

  #decide(chatId: string, changes: readonly ReviewChange[], decision: Decision): void {
    if (changes.length === 0) return;
    const known = this.#of(chatId);
    for (const c of changes) known.set(c.id, decision);
    this.#version += 1;
    const storage = this.#deps.storage;
    if (!storage) return;
    try {
      const list = [...known].slice(-MAX_DECISIONS).map(([id, d]) => [id, d === 'reverted' ? 'r' : 'k']);
      storage.setItem(PREFIX + chatId, JSON.stringify(list));
      const raw: unknown = JSON.parse(storage.getItem(CHATS) ?? '[]');
      const chats = [chatId, ...(Array.isArray(raw) ? raw : []).filter((c) => c !== chatId)];
      for (const gone of chats.slice(MAX_CHATS)) storage.removeItem(`${PREFIX}${String(gone)}`);
      storage.setItem(CHATS, JSON.stringify(chats.slice(0, MAX_CHATS)));
    } catch {
      // A full or blocked storage: the decisions last for this run.
    }
  }
}
