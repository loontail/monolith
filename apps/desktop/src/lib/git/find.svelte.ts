// A checkout's Find: what its graph is filtered by (`find.ts`) and the branches in Solo or hidden,
// until they are cleared or the app starts again; the commits the conditions keep, read again when
// they or the tips change; each author's commits and the whole history's as the bars of a
// histogram; the look into what commits changed, which runs on Enter, says how far it got and stops
// on Stop; whether its strip over the graph shows: once it was opened, and while anything filters,
// so what filters is always in sight; it goes with all of that at once. Under Only matches, the
// runs of hidden commits that were shown again. Only Only matches is kept, for every checkout
// (`GitStorage`).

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
  type Bars,
  type Conditions,
} from './find';
import type { Focus } from './solo';
import type { GitStorage } from './storage';

/** Bars of the time histogram, today in the last. */
export const BARS = 30;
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

export interface FindDeps {
  api: GitApi;
  storage: GitStorage;
  channel: <T>() => ReturnType<typeof gitChannel<T>>;
}

const EMPTY: ReadonlySet<string> = new Set();
const NO_BARS: Bars = { counts: [], days: 1 };

export class FindState {
  #conditions = $state.raw<Conditions>(NO_CONDITIONS);
  #focus = $state.raw<Focus | null>(null);
  #open = $state(false);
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
  /** The whole history's commits the conditions other than time keep, as bars. */
  bars = $state.raw<Bars>(NO_BARS);
  /** Under Only matches: the hidden commits shown again, a run at a time. */
  opened = $state.raw<ReadonlySet<string>>(EMPTY);
  busy = $state(false);
  error = $state.raw<GitError | null>(null);
  search = $state.raw<ChangesSearch | null>(null);
  /** Its text field is to take the focus (Ctrl+F); the strip takes it and says so. */
  wantsFocus = $state(false);
  /** The graph's way to the previous or the next commit that is kept; set while it shows. */
  stepper: ((by: 1 | -1) => void) | null = null;

  readonly #repo: string;
  readonly #deps: FindDeps;
  #asked = '';
  #read = 0;
  #searchRead = 0;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #tips: readonly string[] = [];
  /** Every author a read counted, by key: the counts follow the text, the words typed do not. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- read when words are typed, never shown
  readonly #everyone = new Map<string, AuthorCount>();

  constructor(repo: string, deps: Pick<FindDeps, 'storage'> & Partial<FindDeps>) {
    this.#repo = repo;
    this.#deps = { api: deps.api ?? gitApi, storage: deps.storage, channel: deps.channel ?? gitChannel };
    this.#hide = deps.storage.findHide();
  }

  // ---- What filters ----

  get conditions(): Conditions {
    return this.#conditions;
  }

  set conditions(next: Conditions) {
    if (next === this.#conditions) return;
    const before = this.#conditions;
    this.#conditions = next;
    // Other conditions hide other runs.
    this.opened = EMPTY;
    // Found in the changes under other conditions is not what these find.
    if (
      this.search &&
      (before.text !== next.text || before.changes !== next.changes || !sameStructure(before, next))
    )
      this.#dropSearch();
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
    this.opened = EMPTY;
  }

  /** Its strip over the graph shows: it was opened, or something filters. */
  get shown(): boolean {
    return this.#open || this.filtering;
  }

  /** Only matches: what is not kept is hidden, a row for each run of it, instead of faint (kept). */
  get hide(): boolean {
    return this.#hide;
  }

  set hide(on: boolean) {
    this.#hide = on;
    this.opened = EMPTY;
    this.#deps.storage.setFindHide(on);
  }

  /** Some condition filters the graph, or a look into the changes was made. */
  get active(): boolean {
    return filters(this.#conditions) || this.search !== null;
  }

  /** Something filters, the branches in Solo or hidden too, or a text waits to be looked for. */
  get filtering(): boolean {
    return this.active || this.#focus !== null || this.#conditions.text.trim() !== '';
  }

  /** The commits that are lit; null: no filter of Find (Solo aside). */
  readonly lit: ReadonlySet<string> | null = $derived.by(() => {
    const { search } = this;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- made again with what it is of
    if (search) return new Set(search.hits.map((h) => h.id));
    if (!filters(this.#conditions)) return null;
    return this.matched ?? EMPTY;
  });

  /** Each lit commit's place among them, from 1, newest first. */
  readonly #places: ReadonlyMap<string, number> = $derived.by(() => {
    const ids = this.search ? this.search.hits.map((h) => h.id) : this.order;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- made again with what it is of
    return new Map(ids.map((id, i) => [id, i + 1]));
  });

  /** Every author a read of this run counted, for the words typed (`author:kim`). */
  get everyone(): readonly AuthorCount[] {
    return [...this.#everyone.values()];
  }

  /** A commit's place among those lit, from 1; 0: it is not one of them. */
  placeOf(id: string): number {
    return this.#places.get(id) ?? 0;
  }

  /** Opens the strip; `text`: its field takes the focus. */
  open(text = true): void {
    this.#open = true;
    if (text) this.wantsFocus = true;
  }

  /** The toolbar's Find: opens the strip; open with nothing in it, closes it; else to its field. */
  toggle(): void {
    if (this.shown && !this.filtering) this.#open = false;
    else this.open();
  }

  /** Every condition and the branches' focus go; the strip stays. */
  clear(): void {
    this.stopChanges();
    this.#dropSearch();
    this.conditions = NO_CONDITIONS;
    this.focus = null;
  }

  /** Its × and Esc: everything it filters by goes with it. */
  close(): void {
    this.clear();
    this.#open = false;
  }

  /** Under Only matches: a run of hidden commits shows again, faint. */
  showRun(ids: readonly string[]): void {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- replaced whole, never changed
    this.opened = new Set([...this.opened, ...ids]);
  }

  // ---- What the menus add ----

  /** A menu's Filter by <author>: with the authors there are, and the strip open. */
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
   * moment after the last change. Call it in an effect while the tab shows: it reads the
   * conditions and whether the strip shows.
   */
  follow(tips: readonly string[]): void {
    const conditions = this.#conditions;
    const open = this.shown;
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
      const end = daysAfter(now, 1);
      const filter = filterOf(conditions, now);
      const asked = JSON.stringify([[...tips].sort(), filter, end]);
      if (asked === this.#asked) return;
      const quick = this.#asked === '';
      this.#asked = asked;
      if (this.#timer !== null) clearTimeout(this.#timer);
      const run = () => {
        this.#timer = null;
        void this.#run(tips, filter, end, wanted);
      };
      if (quick) run();
      else this.#timer = setTimeout(run, WAIT_MS);
    });
  }

  async #run(
    tips: readonly string[],
    filter: ReturnType<typeof filterOf>,
    end: number,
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
      const r = await this.#deps.api.gitFilter(this.#repo, [...tips], filter, { end, count: BARS }, channel);
      if (read !== this.#read) return;
      if (r.status === 'ok') {
        // eslint-disable-next-line svelte/prefer-svelte-reactivity -- replaced whole, never changed
        this.matched = wanted ? new Set(ids) : null;
        this.order = wanted ? ids : [];
        this.count = r.data.matched;
        this.total = r.data.total;
        this.more = r.data.more;
        this.authors = r.data.authors;
        for (const author of r.data.authors) this.#everyone.set(author.key, author);
        this.bars = { counts: r.data.days, days: Math.max(1, r.data.barDays) };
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

  /** The checkout is not listed any more. */
  stop(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    this.#read++;
    this.stopChanges();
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
