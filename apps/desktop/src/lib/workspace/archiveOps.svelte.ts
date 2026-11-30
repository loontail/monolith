// The archive operation the user started (one at a time): extracting entries into a folder,
// adding files to an archive, compressing files. It runs in the core; this keeps what the
// window shows of it: the card in a corner (its progress, Stop, then how it ended, with Undo or
// Open), the folder it writes into (a spinner in its row), and the question when a name is taken
// or an entry needs a yes, with what Compare reads for a taken name. An encrypted archive's password
// is asked for first where the core needs it (archiveLocks). Everything here starts from a user's
// drop, menu item or button; the questions wait for the user's answer, nothing answers them for
// them.

import type {
  ArchiveDone,
  ArchiveEvent,
  ArchivePlan_Serialize,
  Clash,
  CreateFormat,
  RootInfo,
  UndoDone,
} from '$lib/ipc/bindings';
import { type ArchiveJob, workspace } from '$lib/workspace';
import { archiveLocks } from './archiveLocks.svelte';

/** Where a card or a question shows: the Files panel, or an archive's tab (by its key). */
export type Place = { kind: 'files'; base: string } | { kind: 'archive'; key: string };

export type What = 'extract' | 'add' | 'create';

export type Card =
  | {
      kind: 'running';
      what: What;
      /** Where it writes: a folder, or the archive. */
      target: string;
      place: Place;
      op: number | null;
      done: number;
      total: number;
      bytes: number;
      totalBytes: number;
      name: string;
      stopping: boolean;
    }
  | { kind: 'done'; what: What; target: string; place: Place; done: ArchiveDone; size: number | null }
  | { kind: 'failed'; what: What; target: string; place: Place; code: string }
  | { kind: 'undone'; what: What; place: Place; undone: UndoDone };

/** Where Compare reads the two files of a taken name: the archive, and the root of the files. */
export interface CompareSides {
  archive: { root: RootInfo; path: string };
  disk: RootInfo;
}

export interface Question {
  what: What;
  plan: ArchivePlan_Serialize;
  /** The folder it writes into, as its tree names it ("" for the top), and where that tree is. */
  folder: string;
  place: Place;
  /** The archive is written again whole (its size). */
  rewrite: number | null;
  /** What Compare reads; null where nothing is compared. */
  sides: CompareSides | null;
}

/** The user's answer: what to do with taken names, and whether the large entries come too. */
export interface Answer {
  clash: Exclude<Clash, 'ask'>;
  large: boolean;
}

/** A done card goes after this long (its Undo with it). */
export const DONE_MS = 20_000;

export class ArchiveOps {
  card = $state.raw<Card | null>(null);
  /** The folder being written into: its row shows a spinner. */
  busy = $state.raw<{ base: string; path: string } | null>(null);
  question = $state.raw<Question | null>(null);
  #answer: ((a: Answer | null) => void) | null = null;
  /** The archive's password is being asked for. */
  #locked = false;
  #timer: ReturnType<typeof setTimeout> | undefined;

  get running(): boolean {
    return this.card?.kind === 'running' || this.question !== null || this.#locked;
  }

  /** Shows `card`; a done one goes after a while. */
  #show(card: Card | null): void {
    clearTimeout(this.#timer);
    this.card = card;
    if (card && card.kind !== 'running') this.#timer = setTimeout(() => this.dismiss(), DONE_MS);
  }

  #heard(e: ArchiveEvent): void {
    const card = this.card;
    if (card?.kind !== 'running') return;
    if (e.kind === 'started') this.card = { ...card, op: e.op };
    else
      this.card = {
        ...card,
        done: e.done,
        total: e.total,
        bytes: e.bytes,
        totalBytes: e.totalBytes,
        name: e.name,
      };
  }

  /**
   * Runs `job`; with a plan back, asks (`folder` and `place` say where) and runs it again with
   * the answer; where the archive of `sides` needs its password, asks for that first. The result,
   * or null when it failed, stopped or the user said no.
   */
  async #run(
    what: What,
    target: string,
    place: Place,
    folder: string,
    busy: { base: string; path: string } | null,
    sides: CompareSides | null,
    job: (answer: Answer | null) => ArchiveJob,
  ): Promise<ArchiveDone | null> {
    if (this.running) return null;
    let answer: Answer | null = null;
    let unlocked = false;
    for (;;) {
      this.#show({
        kind: 'running',
        what,
        target,
        place,
        op: null,
        done: 0,
        total: 0,
        bytes: 0,
        totalBytes: 0,
        name: '',
        stopping: false,
      });
      this.busy = busy;
      const out = await workspace.runArchive(job(answer), (e) => this.#heard(e)).catch(() => null);
      this.busy = null;
      const archive = sides?.archive;
      if (out?.ok === false && out.code === 'encrypted' && archive && !unlocked) {
        // The password first; Cancel ends it with nothing written.
        this.#show(null);
        this.#locked = true;
        unlocked = await archiveLocks.request(archive.root, archive.path);
        this.#locked = false;
        if (!unlocked) return null;
        continue;
      }
      if (!out || !out.ok) {
        this.#show({ kind: 'failed', what, target, place, code: out?.ok === false ? out.code : 'other' });
        return null;
      }
      if (out.run.kind === 'done') {
        this.#show({ kind: 'done', what, target, place, done: out.run.done, size: null });
        return out.run.done;
      }
      if (answer) {
        // Asked again after an answer: a name was taken meanwhile. The answer stands.
        this.#show({ kind: 'failed', what, target, place, code: 'conflict' });
        return null;
      }
      this.#show(null);
      const plan = out.run.plan;
      this.question = { what, plan, folder, place, rewrite: plan.rewrite ?? null, sides };
      answer = await new Promise<Answer | null>((resolve) => (this.#answer = resolve));
      this.question = null;
      this.#answer = null;
      if (!answer) return null;
    }
  }

  /** The user's answer to the question (null: Cancel). */
  answer(a: Answer | null): void {
    this.#answer?.(a);
  }

  /** Extracts entries of an archive into a folder of a root of the same project. */
  extract(o: {
    archive: { root: RootInfo; path: string };
    entries: readonly number[];
    strip: string;
    to: RootInfo;
    /** The folder in `to` ("" for its top). */
    into: string;
    fresh?: boolean;
    /** Where the card shows. */
    place: Place;
    /** How the target is named on the card. */
    target: string;
  }): Promise<ArchiveDone | null> {
    const busy = o.into && !o.fresh ? { base: o.to.path, path: o.into } : null;
    const sides = { archive: o.archive, disk: o.to };
    return this.#run('extract', o.target, o.place, o.into, busy, sides, (a) => ({
      kind: 'extract',
      spec: {
        root: o.archive.root.id,
        path: o.archive.path,
        entries: [...o.entries],
        strip: o.strip,
        to: o.to.id,
        into: o.into,
        fresh: o.fresh ?? false,
        clash: a?.clash ?? 'ask',
        large: a?.large ?? false,
      },
    }));
  }

  /** Adds files and folders of `from` to an archive, into its folder `into`. */
  add(o: {
    archive: { root: RootInfo; path: string };
    from: RootInfo;
    sources: readonly string[];
    into: string;
    place: Place;
    target: string;
  }): Promise<ArchiveDone | null> {
    return this.#run('add', o.target, o.place, o.into, null, { archive: o.archive, disk: o.from }, (a) => ({
      kind: 'add',
      root: o.archive.root.id,
      path: o.archive.path,
      from: o.from.id,
      sources: [...o.sources],
      into: o.into,
      clash: a?.clash ?? 'ask',
    }));
  }

  /** Compresses files and folders of one folder into a new archive beside them. */
  async create(o: {
    root: RootInfo;
    paths: readonly string[];
    format: CreateFormat;
    /** The name it will most likely get. */
    target: string;
  }): Promise<ArchiveDone | null> {
    const place: Place = { kind: 'files', base: o.root.path };
    const done = await this.#run('create', o.target, place, '', null, null, () => ({
      kind: 'create',
      root: o.root.id,
      paths: [...o.paths],
      format: o.format,
    }));
    const made = done?.top[0];
    if (done && made) {
      // How large it came out.
      const r = await workspace.fsStat(o.root.id, [made]).catch(() => null);
      const size = r?.status === 'ok' ? (r.data[0]?.stat?.size ?? null) : null;
      if (this.card?.kind === 'done' && this.card.done === done)
        this.#show({ ...this.card, target: made.slice(made.lastIndexOf('/') + 1), size });
    }
    return done;
  }

  /** Stop: what the operation wrote so far is removed by the core. */
  stop(): void {
    const card = this.card;
    if (card?.kind !== 'running' || card.op === null || card.stopping) return;
    this.card = { ...card, stopping: true };
    void workspace.archiveStop(card.op).catch(() => {});
  }

  /** Takes the finished operation back. */
  async undo(): Promise<UndoDone | null> {
    const card = this.card;
    if (card?.kind !== 'done') return null;
    clearTimeout(this.#timer);
    const r = await workspace.archiveUndo(card.done.op).catch(() => null);
    if (!r || r.status !== 'ok') {
      this.#show({ kind: 'failed', what: card.what, target: card.target, place: card.place, code: 'undo' });
      return null;
    }
    this.#show({ kind: 'undone', what: card.what, place: card.place, undone: r.data });
    return r.data;
  }

  dismiss(): void {
    clearTimeout(this.#timer);
    if (this.card?.kind !== 'running') this.card = null;
  }
}

export const archiveOps = new ArchiveOps();

/** The card's place is `place`. */
export function shownAt(card: { place: Place } | null, place: Place): boolean {
  if (!card) return false;
  if (card.place.kind === 'files' && place.kind === 'files')
    return card.place.base.toLowerCase() === place.base.toLowerCase();
  return card.place.kind === 'archive' && place.kind === 'archive' && card.place.key === place.key;
}

/** An archive's key for a place: its root and path. */
export const archiveKey = (root: Pick<RootInfo, 'id'>, path: string): string => `${root.id}|${path}`;
