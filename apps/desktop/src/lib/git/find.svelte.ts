// A checkout's Find: what its graph is filtered by (`find.ts`) and the branches in Solo or hidden,
// until they are cleared or the app starts again; the commits the conditions keep, read again when
// they or the tips change; each author's commits and each day's of the whole history; whether its
// window over the graph shows: once it was opened, and while anything filters, so what filters is
// always in sight; it goes with all of that at once. Under Only matches, the runs of hidden commits
// that were shown again. Only Only matches is kept, for every checkout (`GitStorage`); a time stays
// for the run as it was chosen, a rolling one moving with today. What the graph shows lit stays as
// it was while the commits of other conditions are read: the rows never go off the band, or out of
// Only matches, to come back a moment later.

import { untrack } from 'svelte';
import { Held } from '@monolith/design-system/hold.svelte';
import {
  gitApi,
  gitChannel,
  type AuthorCount,
  type FilterChunk,
  type FilterEnd,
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
  keepsAll,
  NO_CONDITIONS,
  NO_DAYS,
  type Conditions,
  type Days,
} from './find';
import type { Focus } from './solo';
import type { GitStorage } from './storage';

/** How long typing may pause before the commits are read again, ms. */
export const WAIT_MS = 200;

export interface FindDeps {
  api: GitApi;
  storage: GitStorage;
  channel: <T>() => ReturnType<typeof gitChannel<T>>;
}

const EMPTY: ReadonlySet<string> = new Set();

/**
 * The conditions as a key of what the core is asked (`filterOf`): a space after the text, or an
 * author by another name, is the same search, and what was found for it stands.
 */
const keyOf = (c: Conditions): string =>
  JSON.stringify({ ...c, text: c.text.trim(), authors: c.authors.map((a) => a.key) });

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
  /** Each day's commits of the whole history the conditions other than time keep. */
  days = $state.raw<Days>(NO_DAYS);
  /** Under Only matches: the hidden commits shown again, a run at a time. */
  opened = $state.raw<ReadonlySet<string>>(EMPTY);
  busy = $state(false);
  error = $state.raw<GitError | null>(null);
  /** Counts the answers to other conditions than the last: the graph goes to the first commit kept. */
  searched = $state(0);
  /** Its text field is to take the focus (Ctrl+F); the window takes it and says so. */
  wantsFocus = $state(false);
  /** The graph's way to the previous or the next commit that is kept; set while it shows. */
  stepper: ((by: 1 | -1) => void) | null = null;

  readonly #repo: string;
  readonly #deps: FindDeps;
  #asked = '';
  /** The conditions of the last answer that kept some commits; null: nothing filtered. */
  #answered: string | null = null;
  /** The conditions `matched` is the answer of, as a key; null: of none. */
  #matchedFor = $state<string | null>(null);
  #read = 0;
  #timer: ReturnType<typeof setTimeout> | null = null;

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
    this.#conditions = next;
    // Other conditions hide other runs.
    this.opened = EMPTY;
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

  /** Its window over the graph shows: it was opened, or something filters. */
  get shown(): boolean {
    return this.#open || this.filtering;
  }

  /** Only matches: what is not kept is hidden, a row for each run of it, instead of grey beside what is kept. */
  get hide(): boolean {
    return this.#hide;
  }

  set hide(on: boolean) {
    this.#hide = on;
    this.opened = EMPTY;
    this.#deps.storage.setFindHide(on);
  }

  /** Some condition filters the graph. */
  get active(): boolean {
    return filters(this.#conditions);
  }

  /** Something filters, the branches in Solo or hidden too. */
  get filtering(): boolean {
    return this.active || this.#focus !== null;
  }

  /** What is lit, once the conditions' commits are read; until then what was lit before. */
  readonly #lit = new Held<{ lit: ReadonlySet<string> | null }>(() => {
    if (!filters(this.#conditions)) return { lit: null };
    if (this.#matchedFor !== keyOf(this.#conditions)) return null;
    return { lit: this.matched ?? EMPTY };
  });

  /** The commits that are lit; null: no filter of Find (Solo aside). */
  get lit(): ReadonlySet<string> | null {
    return this.#lit.value?.lit ?? null;
  }

  /** Each lit commit's place among them, from 1, newest first. */
  readonly #places: ReadonlyMap<string, number> = $derived.by(() => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- made again with what it is of
    return new Map(this.order.map((id, i) => [id, i + 1]));
  });

  /** A commit's place among those lit, from 1; 0: it is not one of them. */
  placeOf(id: string): number {
    return this.#places.get(id) ?? 0;
  }

  /** Opens the window; `text`: its field takes the focus. */
  open(text = true): void {
    this.#open = true;
    if (text) this.wantsFocus = true;
  }

  /** The toolbar's Find: opens the window; open with nothing in it, closes it; else to its field. */
  toggle(): void {
    if (this.shown && !this.filtering) this.#open = false;
    else this.open();
  }

  /** Every condition and the branches' focus go; the window stays. The same ones set again are a new search. */
  clear(): void {
    this.conditions = NO_CONDITIONS;
    this.focus = null;
    this.#answered = null;
  }

  /** Its × and Esc: everything it filters by goes with it. */
  close(): void {
    this.clear();
    this.#open = false;
  }

  /** Under Only matches: a run of hidden commits shows again, grey. */
  showRun(ids: readonly string[]): void {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- replaced whole, never changed
    this.opened = new Set([...this.opened, ...ids]);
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

  /** Search commits for what was typed elsewhere: the text, in the messages, hashes and authors. */
  searchText(text: string): void {
    this.set({ text });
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
   * conditions and whether the window shows. The day it is called on counts too: called again on
   * the next, a rolling time holds that day's days.
   */
  follow(tips: readonly string[]): void {
    const conditions = this.#conditions;
    const open = this.shown;
    untrack(() => {
      const wanted = filters(conditions);
      if (!wanted && !open) {
        if (this.#timer !== null) clearTimeout(this.#timer);
        this.#read++;
        this.#asked = '';
        this.matched = null;
        this.#matchedFor = null;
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
        void this.#run(tips, filter, end, wanted ? keyOf(conditions) : null);
      };
      if (quick) run();
      else this.#timer = setTimeout(run, WAIT_MS);
    });
  }

  async #run(
    tips: readonly string[],
    filter: ReturnType<typeof filterOf>,
    end: number,
    /** The conditions, as a key; null: nothing filters (the window is only open). */
    search: string | null,
  ): Promise<void> {
    const wanted = search !== null;
    const read = ++this.#read;
    this.busy = true;
    const ids: string[] = [];
    // The core sends every id before it answers, but the webview fetches a large chunk after it is
    // told of it, and that may come after the answer: what the answer counts is taken once its ids
    // are all here (past the most the core sends, as they come).
    let answer: FilterEnd | null = null;
    let waits = 0;
    const take = (data: FilterEnd) => {
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- replaced whole, never changed
      this.matched = wanted ? new Set(ids) : null;
      this.#matchedFor = search;
      this.order = wanted ? [...ids] : [];
      this.count = data.matched;
      this.total = data.total;
      this.more = data.more;
      this.authors = data.authors;
      this.days = { counts: data.days, end };
      this.error = null;
      this.busy = false;
      // The same conditions read again (new commits, the next day) are no new search.
      if (search !== this.#answered && (search === null || ids.length > 0)) {
        if (search !== null) this.searched++;
        this.#answered = search;
      }
    };
    const channel = this.#deps.channel<FilterChunk>();
    channel.onmessage = (chunk) => {
      if (read !== this.#read) return;
      ids.push(...chunk.ids);
      if (answer && ids.length >= waits) take(answer);
    };
    try {
      const r = await this.#deps.api.gitFilter(this.#repo, [...tips], filter, { end }, channel);
      if (read !== this.#read) return;
      if (r.status === 'ok') {
        answer = r.data;
        waits = wanted && !keepsAll(filter) && !r.data.more ? r.data.matched : 0;
        if (ids.length >= waits) take(r.data);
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
      // An answer whose ids are still coming reads on until they are here.
      if (read === this.#read && (answer === null || ids.length >= waits)) this.busy = false;
    }
  }

  /** The checkout is not listed any more. */
  stop(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    this.#read++;
  }
}
