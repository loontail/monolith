// A checkout's Find: what its graph is filtered by (`find.ts`) and the branches in Solo or hidden,
// kept for the checkout until they are cleared; the commits the conditions keep, read again when
// they or the tips change; each author's and each recent day's commits; and the look into what
// commits changed, which runs on Enter, says how far it got and stops on Stop. Whether the window
// is open, a chip, or closed is kept too: a filter that stays shows.

import { untrack } from 'svelte';
import {
  gitApi,
  gitChannel,
  type AuthorCount,
  type ChangeHit,
  type ChangesChunk,
  type FilterChunk,
  type GitApi,
  type GitError,
} from './api';
import { errorOf } from './errors';
import {
  authorKey,
  dayOf,
  daysAfter,
  filterOf,
  filters,
  NO_CONDITIONS,
  readConditions,
  type Conditions,
} from './find';
import type { Focus } from './solo';
import type { GitStorage } from './storage';

/** Days the When strip shows, today the last. */
export const STRIP_DAYS = 30;
/** How long typing may pause before the commits are read again, ms. */
export const WAIT_MS = 200;

/** The look into what commits changed, as far as it got. */
export interface ChangesSearch {
  /** What was looked for. */
  readonly text: string;
  readonly running: boolean;
  readonly done: number;
  readonly total: number;
  readonly hits: readonly ChangeHit[];
  readonly stopped: boolean;
  /** The history has more commits than are looked into. */
  readonly more: boolean;
  readonly error: GitError | null;
}

/** The window: open, folded into its chip, or closed. */
export type FindShown = 'open' | 'chip' | 'closed';

export interface FindDeps {
  api: GitApi;
  storage: GitStorage;
  channel: <T>() => ReturnType<typeof gitChannel<T>>;
}

const EMPTY: ReadonlySet<string> = new Set();

export class FindState {
  #conditions = $state.raw<Conditions>(NO_CONDITIONS);
  #focus = $state.raw<Focus | null>(null);
  #shown = $state<FindShown>('closed');
  #hide = $state(false);
  /** The commits the conditions keep, newest first; null until read, or when nothing filters. */
  matched = $state.raw<ReadonlySet<string> | null>(null);
  /** The same in their order. */
  order = $state.raw<readonly string[]>([]);
  count = $state(0);
  total = $state(0);
  /** More commits are kept than were sent. */
  more = $state(false);
  /** Each author's commits the other conditions keep. */
  authors = $state.raw<readonly AuthorCount[]>([]);
  /** The commits of each of the strip's days the conditions other than time keep. */
  days = $state.raw<readonly number[]>([]);
  /** The strip's first day. */
  daysFrom = $state(0);
  busy = $state(false);
  error = $state.raw<GitError | null>(null);
  search = $state.raw<ChangesSearch | null>(null);
  /** Counts up when the text field is asked to take the focus (Ctrl+F). */
  focusAsked = $state(0);
  /** The graph's way to the previous or the next commit that is kept; set while it shows. */
  stepper: ((by: 1 | -1) => void) | null = null;

  readonly #repo: string;
  readonly #deps: FindDeps;
  #key: string;
  #asked = '';
  #read = 0;
  #searchRead = 0;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #tips: readonly string[] = [];

  constructor(repo: string, key: string, deps: Pick<FindDeps, 'storage'> & Partial<FindDeps>) {
    this.#repo = repo;
    this.#key = key;
    this.#deps = { api: deps.api ?? gitApi, storage: deps.storage, channel: deps.channel ?? gitChannel };
    this.#load();
  }

  // ---- What is kept ----

  get conditions(): Conditions {
    return this.#conditions;
  }

  set conditions(next: Conditions) {
    if (next === this.#conditions) return;
    const before = this.#conditions;
    this.#conditions = next;
    // Found in the changes under other conditions is not what these find.
    if (
      this.search &&
      (before.text !== next.text || before.changes !== next.changes || !sameStructure(before, next))
    )
      this.#dropSearch();
    this.#save();
  }

  /** The conditions with some others. */
  set(more: Partial<Conditions>): void {
    this.conditions = { ...this.#conditions, ...more };
  }

  /** The branches in Solo, or hidden. */
  get focus(): Focus | null {
    return this.#focus;
  }

  set focus(next: Focus | null) {
    this.#focus = next;
    this.#save();
  }

  get shown(): FindShown {
    return this.#shown;
  }

  set shown(next: FindShown) {
    this.#shown = next;
    this.#save();
  }

  /** What is not kept is hidden, with a row for each run of it, instead of faint. */
  get hide(): boolean {
    return this.#hide;
  }

  set hide(on: boolean) {
    this.#hide = on;
    this.#save();
  }

  /** Some condition filters the graph, or a look into the changes was made. */
  get active(): boolean {
    return filters(this.#conditions) || this.search !== null;
  }

  /** The commits that are lit; null: no filter of Find (Solo aside). */
  readonly lit: ReadonlySet<string> | null = $derived.by(() => {
    const { search } = this;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- made again with what it is of
    if (search) return new Set(search.hits.map((h) => h.id));
    if (!filters(this.#conditions)) return null;
    return this.matched ?? EMPTY;
  });

  /** Opens the window; `text`: its field takes the focus. */
  open(text = true): void {
    this.shown = 'open';
    if (text) this.focusAsked++;
  }

  /** Folds the window: into its chip while something filters, else away. */
  fold(): void {
    this.shown = this.active || this.#focus !== null ? 'chip' : 'closed';
  }

  /** Every condition and the branches' focus go; the window stays as it is. */
  clear(): void {
    this.stopChanges();
    this.#dropSearch();
    this.conditions = { ...NO_CONDITIONS, look: this.#conditions.look };
    this.focus = null;
    if (this.#shown === 'chip') this.shown = 'closed';
  }

  // ---- What the menus add ----

  /** A menu's Filter by <author>: with the authors there are, and the window open. */
  byAuthor(name: string, email: string): void {
    const key = authorKey(name, email);
    const { authors } = this.#conditions;
    if (!authors.some((a) => a.key === key))
      this.set({ authors: [...authors, { key, name: name || email }] });
    this.open(false);
  }

  /** Filter to <day>: that day alone. */
  toDay(at: number): void {
    const day = dayOf(at);
    this.set({ when: { kind: 'range', from: day, to: day } });
    this.open(false);
  }

  /** Filter by this file, or its folder (`dir/`). */
  byPath(path: string): void {
    const { paths } = this.#conditions;
    if (!paths.includes(path)) this.set({ paths: [...paths, path] });
    this.open(false);
  }

  /** Search commits for what was typed elsewhere: the text, in the messages, hashes and authors. */
  searchText(text: string): void {
    this.set({ text, changes: false });
    this.open();
  }

  /** To the previous or the next commit that is kept. */
  step(by: 1 | -1): void {
    this.stepper?.(by);
  }

  // ---- Reading ----

  /**
   * The commits the conditions keep from `tips`, read again when they or the tips are others, a
   * moment after the last change. Call it in an effect while the graph shows: it reads the
   * conditions and whether the window is open.
   */
  follow(tips: readonly string[]): void {
    const conditions = this.#conditions;
    const open = this.#shown === 'open';
    untrack(() => {
      this.#tips = tips;
      const wanted = filters(conditions);
      if (!wanted && !open) {
        if (this.#timer !== null) clearTimeout(this.#timer);
        this.#read++;
        this.#asked = '';
        this.matched = null;
        this.order = [];
        this.busy = false;
        return;
      }
      const now = Date.now();
      const from = daysAfter(now, 1 - STRIP_DAYS);
      const filter = filterOf(conditions, now);
      const asked = JSON.stringify([[...tips].sort(), filter, from]);
      if (asked === this.#asked) return;
      const quick = this.#asked === '';
      this.#asked = asked;
      if (this.#timer !== null) clearTimeout(this.#timer);
      const run = () => {
        this.#timer = null;
        void this.#run(tips, filter, from, wanted);
      };
      if (quick) run();
      else this.#timer = setTimeout(run, WAIT_MS);
    });
  }

  async #run(
    tips: readonly string[],
    filter: ReturnType<typeof filterOf>,
    from: number,
    wanted: boolean,
  ): Promise<void> {
    const read = ++this.#read;
    this.busy = true;
    const ids: string[] = [];
    const channel = this.#deps.channel<FilterChunk>();
    channel.onmessage = (chunk) => {
      if (read === this.#read) ids.push(...chunk.ids);
    };
    try {
      const r = await this.#deps.api.gitFilter(
        this.#repo,
        [...tips],
        filter,
        { from, count: STRIP_DAYS },
        channel,
      );
      if (read !== this.#read) return;
      if (r.status === 'ok') {
        // eslint-disable-next-line svelte/prefer-svelte-reactivity -- replaced whole, never changed
        this.matched = wanted ? new Set(ids) : null;
        this.order = wanted ? ids : [];
        this.count = r.data.matched;
        this.total = r.data.total;
        this.more = r.data.more;
        this.authors = r.data.authors;
        this.days = r.data.days;
        this.daysFrom = from;
        this.error = null;
      } else if (r.error.code !== 'cancelled') {
        this.error = r.error;
        this.#asked = '';
      } else this.#asked = '';
    } catch (e) {
      if (read === this.#read) {
        this.error = errorOf(e);
        this.#asked = '';
      }
    } finally {
      if (read === this.#read) this.busy = false;
    }
  }

  // ---- The look into changes ----

  /** Looks into what the commits the other conditions keep changed, for the text (Enter). */
  async searchChanges(): Promise<void> {
    const c = this.#conditions;
    const text = c.text.trim();
    if (!c.changes || text === '') return;
    const read = ++this.#searchRead;
    this.search = {
      text,
      running: true,
      done: 0,
      total: 0,
      hits: [],
      stopped: false,
      more: false,
      error: null,
    };
    this.#save();
    const channel = this.#deps.channel<ChangesChunk>();
    channel.onmessage = (chunk) => {
      const now = this.search;
      if (read !== this.#searchRead || !now) return;
      this.search = { ...now, done: chunk.done, total: chunk.total, hits: [...now.hits, ...chunk.hits] };
    };
    try {
      const r = await this.#deps.api.gitSearchChanges(
        this.#repo,
        [...this.#tips],
        filterOf(c, Date.now()),
        { text, case: c.cased, regex: c.regex },
        channel,
      );
      const now = this.search;
      if (read !== this.#searchRead || !now) return;
      if (r.status === 'ok')
        this.search = {
          ...now,
          running: false,
          done: r.data.done,
          total: r.data.total,
          stopped: r.data.stopped,
          more: r.data.more,
        };
      else
        this.search = {
          ...now,
          running: false,
          stopped: true,
          error: r.error.code === 'cancelled' ? null : r.error,
        };
    } catch (e) {
      const now = this.search;
      if (read === this.#searchRead && now) this.search = { ...now, running: false, error: errorOf(e) };
    }
  }

  /** Stop: what was found so far stays. */
  stopChanges(): void {
    if (this.search?.running) void this.#deps.api.gitSearchStop(this.#repo).catch(() => undefined);
  }

  #dropSearch(): void {
    if (!this.search) return;
    this.stopChanges();
    this.#searchRead++;
    this.search = null;
  }

  // ---- Kept ----

  /** The same checkout under another key (another list has it). */
  rekey(key: string): void {
    if (key === this.#key) return;
    this.#key = key;
    this.#load();
  }

  /** The checkout is not listed any more. */
  stop(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    this.#read++;
    this.stopChanges();
  }

  #load(): void {
    const kept = this.#deps.storage.find(this.#key);
    const v = (typeof kept === 'object' && kept !== null ? kept : {}) as Record<string, unknown>;
    this.#conditions = readConditions(v.conditions) ?? NO_CONDITIONS;
    this.#focus = focusOf(v.focus);
    this.#hide = v.hide === true;
    // A filter that stays shows; the window opens when it is asked for.
    this.#shown = filters(this.#conditions) || this.#focus !== null ? 'chip' : 'closed';
    this.matched = null;
    this.order = [];
    this.#asked = '';
  }

  #save(): void {
    const c = this.#conditions;
    const any = filters(c) || this.#focus !== null || this.#hide || c.text !== '' || c.changes;
    this.#deps.storage.setFind(
      this.#key,
      any ? { conditions: c, focus: this.#focus, hide: this.#hide } : null,
    );
  }
}

function sameStructure(a: Conditions, b: Conditions): boolean {
  return (
    a.cased === b.cased &&
    a.regex === b.regex &&
    a.merges === b.merges &&
    JSON.stringify([a.when, a.authors, a.paths]) === JSON.stringify([b.when, b.authors, b.paths])
  );
}

function focusOf(value: unknown): Focus | null {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const names = Array.isArray(v.names) ? v.names.filter((n): n is string => typeof n === 'string') : [];
  return (v.mode === 'solo' || v.mode === 'hide') && names.length > 0 ? { mode: v.mode, names } : null;
}
