// The browser pane's state: one page per `browser` tab of
// the strip, what its engine tab reports, what pages ask, downloads and settings.
//
// - Nothing starts before the user opens a tab; the engine's events are read from then on.
// - A tab uses the sign-ins of a browser profile, or none (Private). Nothing is sent to a search
//   engine before the user picked one.
// - A web page's address and title live here for this run only. They are never put in the
//   layout's storage (lib/layout/strip.ts `storable`): where the user browsed stays in the
//   identity's own folder.
// - Answers, choices and "Load from the web" are made from clicks in this window; nothing here
//   answers by itself, and no error offers another identity or account.

import { PLAIN_SIGN, type MarkSign } from '$lib/identity';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type { BlockReason, CloseReason, Identity } from '$lib/ipc/bindings';
import { targetId, type OpenOptions, type TabRef, type TabTarget } from '$lib/layout/strip';
import { AddressState } from './address.svelte';
import {
  addBlocked,
  chordEvent,
  editable,
  hostOf,
  identityKey,
  inputKind,
  isBlank,
  PRIVATE,
  wantedHosts,
  type Blocked,
  type BrowserStatus,
  type DownloadInfo,
  type EngineEvent,
  type Prompt,
  type SearchEngine,
  type TabInfo,
  zoomStep,
} from './model';
import {
  browserPort,
  type Answer,
  type BrowserProfile,
  type BrowserProfileChange,
  type BrowserResult,
  type BrowserSettings,
  type ProjectBrowserProfile,
  type SiteRule,
} from './port';
import { LocalServers } from './servers.svelte';
import type { TabInput } from '$lib/stores/layout.svelte';

/** What went wrong with a call, for the pane's own words. */
export interface PageError {
  code: string | null;
  message: string;
  /** The address that was refused, where one was. */
  address?: string;
}

/**
 * Who says what went wrong with a change: a page of Settings says it under its row; without it the
 * corner's notice does.
 */
export interface Said {
  onerror?: (error: PageError) => void;
  /** The profile whose row says it: once that profile is not listed any more, the corner does. */
  profile?: string;
}

/** The two choices of what the engine sends Microsoft, as `BrowserSettings` names them. */
export type MicrosoftChoice = 'smartScreen' | 'componentUpdates';

/**
 * A search in a page: what is looked for and what was found (`active`: 1 is the first). `count` is
 * null while the engine has not said what it found for `text`.
 */
export interface Find {
  text: string;
  active: number;
  count: number | null;
}

/** One `browser` tab of the strip. */
export class Page {
  readonly id: string;
  /** The engine's tab; null before the first page and after it ended. */
  tab = $state<number | null>(null);
  info = $state.raw<TabInfo | null>(null);
  identity = $state.raw<Identity>(PRIVATE);
  /** The user picked its identity: only they change it. */
  picked = false;
  blocked = $state.raw<readonly Blocked[]>([]);
  /** A call that opens it is under way. */
  busy = $state(false);
  /** It could not open. */
  error = $state.raw<PageError | null>(null);
  /** A refused address or call, while the page stays. */
  note = $state.raw<PageError | null>(null);
  /** It ended without the user closing it. */
  ended = $state<CloseReason | null>(null);
  /** The HTML file it shows. */
  readonly target: TabTarget | null;
  /** The address to open again (this run only). */
  last = $state<string | null>(null);
  /** What was entered and waits: for the settings and the profiles, or for a page that opens. */
  pending = $state<string | null>(null);
  /** Where its engine tab was sent, until it moves or stays where it is. */
  going = $state<string | null>(null);
  /**
   * Its engine tab opened for an address and shows nothing yet but the blank page it starts with.
   * Never a window a page opened: that one's blank page is its opener's to write on.
   */
  fresh = $state(false);
  /** Words that wait for a search engine to be picked. */
  search = $state<string | null>(null);
  /** What is typed in the address bar and not entered: it stays until the page moves, or Esc. */
  draft = $state<string | null>(null);
  /** The Find strip; null: closed. */
  find = $state.raw<Find | null>(null);
  /** What was looked for last: the strip opens with it. */
  lastFind = '';
  /** The size that is on its way. */
  zooming = $state<number | null>(null);
  /** The address field's own state: a tab that comes back has it as it was. */
  readonly field = new AddressState();
  /** The user went somewhere from the address field: the page takes the keys once it is there. */
  focusOnReady = false;

  constructor(id: string, identity: Identity, target: TabTarget | null) {
    this.id = id;
    this.identity = identity;
    this.target = target;
  }

  /**
   * Where the page is: its own address, or what was entered last while nothing is there. Nothing
   * for a blank page.
   */
  get address(): string {
    if (this.info && !this.fresh) return editable(this.info.url);
    return editable(this.pending ?? this.going ?? this.last);
  }

  /** Where it opens again: at what was entered last, else where it is. */
  get goal(): string {
    return editable(this.pending ?? this.going) || this.address;
  }

  /** How large it is shown, in percent. */
  get zoom(): number {
    return this.zooming ?? this.info?.zoom ?? 100;
  }

  /** Something of a page has arrived: the engine shows it. */
  get ready(): boolean {
    return this.info?.ready === true;
  }
}

export interface BrowserDeps {
  layout: {
    open(tab: TabInput, options?: OpenOptions): void;
    close(id: string): void;
  };
  /** The root that holds a file's tab now. */
  rootOf(target: TabTarget): Promise<{ id: string } | null>;
  /** The link dialog (the full address first). */
  askLink(url: string): void;
  /** Something the user asked for failed where nothing on screen says it: the corner's notice does. */
  failed(code: string | null, message: string): void;
  /** The project in view, if any. */
  project(): string | null;
  /** A key pressed in a page that the app keeps for itself. */
  key(event: KeyboardEventInit): void;
  /** The focus left the page. */
  focusLeft(id: string, forward: boolean): void;
  /** A page took the keyboard focus (a click in it): menus and popovers close. */
  pageFocused(): void;
}

type Remembered = Pick<Page, 'identity' | 'last' | 'target'>;

/** A hidden tab is paused after this long. */
export const SUSPEND_AFTER = 60_000;
/** A search starts this long after the last key. */
export const FIND_AFTER = 120;
/** Downloads the pane shows at once. */
export const MAX_DOWNLOADS = 3;

/** A search for `text` that the engine has not answered yet; nothing to find for an empty one. */
const unknown = (text: string): Find => ({ text, active: 0, count: text ? null : 0 });

/** This run opened pages: a reloaded window closes what it cannot show any more. */
const OPENED_KEY = 'monolith.browser.opened';

const isError = <T>(
  r: BrowserResult<T>,
): r is { status: 'error'; error: { kind: string; code: string | null; message: string } } & Extract<
  BrowserResult<T>,
  { status: 'error' }
> => r.status === 'error';

export class BrowserStore {
  status = $state.raw<BrowserStatus | null>(null);
  /** The last status could not be read: the browser did not answer. */
  statusFailed = $state(false);
  /** What was sent to Microsoft that the user changed last: the open pages may keep the old one. */
  lastChoice = $state<MicrosoftChoice | null>(null);
  readonly pages = new SvelteMap<string, Page>();
  prompts = $state.raw<Prompt[]>([]);
  downloads = $state.raw<DownloadInfo[]>([]);
  /** Finished downloads the user has put away. */
  #dismissed = $state.raw<readonly number[]>([]);
  /** Key events that came from a page: never the chat's keys. */
  readonly pageKeys = new WeakSet<Event>();
  /** The engine tab whose page has the keyboard focus. */
  focusedTab = $state<number | null>(null);
  /** Identities whose data is going. */
  readonly #clearing = new SvelteSet<string>();
  /** The profile of each project that has one of its own. */
  #projectProfiles = $state.raw<readonly ProjectBrowserProfile[]>([]);
  /** What each identity's sites were given, as read last; null: it could not be read. */
  readonly #rules = new SvelteMap<string, readonly SiteRule[] | null>();
  /** The servers of the projects, while a blank tab is on screen. */
  readonly servers = new LocalServers();
  /** The engine tab on screen. */
  #onScreen: number | null = null;

  readonly #deps: BrowserDeps;
  #ready: Promise<void> | null = null;
  /** The last change of the settings: the next one waits for it. */
  #settled: Promise<unknown> = Promise.resolve();
  /** The pages whose words an engine is being picked for. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never shown
  readonly #picking = new Set<string>();
  /** The status was asked for this often, and which of the answers is shown. */
  #statusAsked = 0;
  #statusShown = 0;
  /** The same of the projects' profiles. */
  #choicesAsked = 0;
  #choicesShown = 0;
  /** The identity used last in this run. */
  #last: Identity | null = null;
  /** Opens under way: their tab's events may come before their answer. */
  #opening = 0;
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never shown
  #unclaimed = new Map<number, TabInfo>();
  /** Closed tabs of this run, for "Reopen". */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never shown
  #remembered = new Map<string, Remembered>();
  /** Engine tabs this window is replacing or closing: their end is no news. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never shown
  #leaving = new Set<number>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never shown
  #timers = new Map<number, ReturnType<typeof setTimeout>>();
  /** Searches that are about to start, by page. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never shown
  #finding = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(deps: BrowserDeps) {
    this.#deps = deps;
  }

  // ---- The engine ----

  /** Reads the status and starts listening, once. Starts nothing. */
  ensure(): Promise<void> {
    this.#ready ??= (async () => {
      browserPort().listen((events) => {
        for (const event of events) this.apply(event);
      });
      browserPort().listenProfiles(() => void this.refreshProfiles());
      // Without the profiles there is Private: a tab opens either way.
      await this.refresh();
      // Pages of a window that was reloaded: nothing shows them any more.
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never shown
      const mine = new Set([...this.pages.values()].map((p) => p.tab));
      for (const tab of this.status?.tabs ?? []) if (!mine.has(tab.id)) void this.#end(tab.id);
    })();
    return this.#ready;
  }

  /** After a reload of the window: ends the pages it left behind. */
  async reclaim(): Promise<void> {
    if (opened() === true) await this.ensure();
  }

  async refresh(): Promise<void> {
    const [status] = await Promise.all([this.#readStatus(), this.#readProjectProfiles()]);
    if (!status) return;
    const before = this.status?.profiles;
    this.status = status;
    this.prompts = status.prompts;
    this.downloads = status.downloads;
    this.#closeRemoved(before);
  }

  /** What is so now; nothing when it cannot be read, or an answer to a later call came first. */
  async #readStatus(): Promise<BrowserStatus | null> {
    const turn = ++this.#statusAsked;
    const r = await browserPort().status();
    if (turn < this.#statusShown) return null;
    this.#statusShown = turn;
    this.statusFailed = isError(r);
    return isError(r) ? null : r.data;
  }

  /** The projects' profiles. What cannot be read now stays as it was read last. */
  async #readProjectProfiles(): Promise<void> {
    const turn = ++this.#choicesAsked;
    const r = await browserPort().projectProfiles();
    if (isError(r) || turn < this.#choicesShown) return;
    this.#choicesShown = turn;
    this.#projectProfiles = r.data;
  }

  /** The engine can show pages here (the capability, not a promise that it will start). */
  get available(): boolean {
    return this.status?.capabilities.tabs === true;
  }

  /**
   * Whether a tab would show `address`: the engine runs here and nothing refuses it (an AI vendor's
   * site, the organization's policy, a port of the app). Nothing opens and nothing is contacted.
   */
  async check(address: string): Promise<boolean> {
    await this.ensure();
    if (!this.available) return false;
    return !isError(await browserPort().check(address));
  }

  get settings(): BrowserSettings | null {
    return this.status?.settings ?? null;
  }

  // ---- Identities ----

  /** The browser profiles, in the user's order; none while they are not known. */
  get profiles(): readonly BrowserProfile[] {
    return this.status?.profiles ?? [];
  }

  /** The identities the user can pick: the profiles, then Private. */
  get identities(): readonly Identity[] {
    return [...this.profiles.map((p): Identity => ({ kind: 'profile', id: p.id })), PRIVATE];
  }

  /** The profile of an identity; none for Private, a local page and a profile that is gone. */
  profileOf(identity: Identity): BrowserProfile | undefined {
    return identity.kind === 'profile' ? this.profiles.find((p) => p.id === identity.id) : undefined;
  }

  /** The profile a project's new tabs open as; null: the one used last. */
  projectProfile(projectId: string): string | null {
    const id = this.#projectProfiles.find((c) => c.project === projectId)?.profile ?? null;
    return this.#profile(id) ? id : null;
  }

  /** The identity of a profile that exists. */
  #profile(id: string | null | undefined): Identity | null {
    const identity: Identity | null = id ? { kind: 'profile', id } : null;
    return identity && this.profileOf(identity) ? identity : null;
  }

  /** The identity used last in this run, while there is one. */
  get #lastUsed(): Identity | null {
    return this.#last?.kind === 'profile' ? this.#profile(this.#last.id) : this.#last;
  }

  /**
   * The identity a new tab of a project (the one in view) starts with, the first that there is: the
   * project's own; the one used last in this run; the first profile; Private.
   */
  defaultIdentity(project: string | null = this.#deps.project()): Identity {
    return (
      this.#profile(project && this.projectProfile(project)) ??
      this.#lastUsed ??
      this.#profile(this.profiles[0]?.id) ??
      PRIVATE
    );
  }

  // ---- Tabs ----

  page(id: string): Page | undefined {
    return this.pages.get(id);
  }

  #byTab(tab: number): Page | undefined {
    return [...this.pages.values()].find((p) => p.tab === tab);
  }

  #create(id: string, identity: Identity, target: TabTarget | null): Page {
    const page = new Page(id, identity, target);
    this.pages.set(id, page);
    return page;
  }

  /** A new tab of the strip; with an address it opens at once. */
  newTab(address: string | null = null, identity: Identity | null = null): string {
    const project = this.#deps.project();
    return this.#openTab(address, () => identity ?? this.defaultIdentity(project));
  }

  /** A link in a new tab, as a project's pages open (the project in view's). */
  open(url: string, options: { project?: string | null } = {}): string {
    const project = options.project ?? this.#deps.project();
    return this.#openTab(url, () => this.defaultIdentity(project));
  }

  #openTab(address: string | null, identity: () => Identity): string {
    const id = `browser:${crypto.randomUUID()}`;
    const entered = address?.trim() ? address : null;
    const page = this.#create(id, identity(), null);
    page.pending = entered;
    void this.ensure().then(() => {
      if (!this.#has(page)) return;
      // The profiles are known now; a pick of the user's stays.
      if (!page.picked && page.tab === null && !page.busy) page.identity = identity();
      // Unless the user entered something else meanwhile, or nothing after all.
      if (entered !== null && page.pending === entered) void this.go(id, entered);
    });
    this.#deps.layout.open({ id, kind: 'browser', title: '', projectId: null }, { keep: true });
    return id;
  }

  /** An HTML file as a local page: its own tab, offline. */
  openFile(target: TabTarget, title: string): string {
    const id = targetId('browser', target);
    this.#deps.layout.open({ id, kind: 'browser', title, target }, { keep: true });
    const page = this.pages.get(id);
    // It ended or failed before: the user asked again.
    if (page && page.tab === null && !page.busy) void this.#startFile(page);
    return id;
  }

  /** The strip shows `tab`: its page starts when it has one to start. */
  show(tab: TabRef): void {
    if (this.pages.get(tab.id)) return;
    const before = this.#remembered.get(tab.id);
    const identity = before?.identity ?? this.defaultIdentity();
    const page = this.#create(tab.id, identity, tab.target ?? before?.target ?? null);
    page.last = before?.last ?? null;
    void this.ensure().then(() => {
      if (!this.#has(page) || page.tab !== null || page.busy) return;
      // Its profile was removed since it closed: it opens as a new tab of its project would.
      if (!page.picked && this.profileGone(page.identity)) page.identity = this.defaultIdentity();
      if (page.target) void this.#startFile(page);
      else if (page.last) void this.go(tab.id, page.last);
      else if (!before && !page.picked) page.identity = this.defaultIdentity();
    });
  }

  async #startFile(page: Page): Promise<void> {
    const target = page.target;
    if (!target) return;
    page.error = null;
    page.ended = null;
    page.busy = true;
    const root = await this.#deps.rootOf(target);
    if (!this.#has(page)) return;
    if (!root) {
      page.busy = false;
      page.error = { code: 'fileGone', message: '' };
      return;
    }
    await this.#claim(page, () => browserPort().openFile(root.id, target.path));
  }

  /** Opens an engine tab for `page`. */
  async #claim(page: Page, open: () => Promise<BrowserResult<TabInfo>>): Promise<void> {
    const as = identityKey(page.identity);
    const address = page.last;
    page.busy = true;
    page.error = null;
    page.note = null;
    page.ended = null;
    markOpened();
    this.#opening += 1;
    const r = await open();
    this.#opening -= 1;
    const same = identityKey(page.identity) === as;
    // Picked back, or entered again, while it opened: this is its answer.
    if (same && page.pending === address) page.pending = null;
    if (isError(r)) {
      page.busy = false;
      page.error = r.error;
    } else if (!this.#has(page)) {
      // Closed while it opened. (Opened again since, it is another page, with an open of its own.)
      void this.#end(r.data.id);
    } else if (!same) {
      // Another identity was picked while it opened: it opens again as that one.
      await this.#end(r.data.id);
      page.busy = false;
    } else {
      page.busy = false;
      page.tab = r.data.id;
      page.fresh = true;
      this.#update(page, this.#unclaimed.get(r.data.id) ?? r.data);
      if (!page.target) this.#last = page.identity;
      void this.refreshChoices();
    }
    if (this.#opening === 0) this.#unclaimed.clear();
    // Entered, or picked another identity for, while it opened.
    if (this.#has(page) && !page.target && page.pending !== null) void this.go(page.id, page.pending);
  }

  /**
   * What the user entered in the address bar. The last one counts, until the page moves or Esc. With
   * `focus` the page takes the keys once it is there.
   */
  async go(id: string, text: string, options: { focus?: boolean } = {}): Promise<void> {
    const page = this.pages.get(id);
    if (!page) return;
    if (!text.trim()) {
      // Nothing was entered: the field shows where the page is.
      page.draft = null;
      return;
    }
    page.pending = text;
    page.focusOnReady = options.focus === true;
    // Whose sign-ins it uses and where words go are known first.
    await this.ensure();
    if (!this.#has(page) || page.pending !== text) return;
    if (page.target || page.info?.local) {
      // A local page stays a local page: an address opens beside it, and its field shows it again.
      page.pending = null;
      page.draft = null;
      this.newTab(text);
      return;
    }
    // It goes there when it is open.
    if (page.busy) return;
    page.pending = null;
    page.note = null;
    page.search = null;
    if (this.settings?.search === 'ask' && inputKind(text) === 'search') {
      // Nothing is sent before the user picked an engine: the words wait in the address field.
      page.search = text.trim();
      // What was typed meanwhile stays.
      page.draft ??= page.search;
      page.focusOnReady = false;
      return;
    }
    const address = text.trim();
    if (page.tab !== null) {
      if (page.focusOnReady && page.ready) this.#focusPage(page);
      page.going = address;
      const r = await browserPort().navigate(page.tab, text);
      if (isError(r)) {
        page.note = { ...r.error, address };
        if (page.going === address) page.going = null;
      }
      return;
    }
    // Kept for "Try again" when it does not open.
    page.last = address;
    await this.#claim(page, () => browserPort().open(page.identity, text));
  }

  /**
   * The words the user is asked to pick a search engine for, if any: those that were entered. A
   * blank tab's are what its address bar shows, so nothing else is ever sent from there.
   */
  question(page: Page): string | null {
    if (page.search === null || this.settings?.search !== 'ask') return null;
    if (page.draft === null || page.address) return page.search;
    return inputKind(page.draft) === 'search' ? page.draft.trim() : null;
  }

  /**
   * The user picks the engine for words: it is the one from now on, and they go there. `typed`: the
   * words of the address field; without them those the page waits with.
   */
  async searchWith(
    id: string,
    engine: Exclude<SearchEngine, 'ask'>,
    typed: string | null = null,
  ): Promise<void> {
    const page = this.pages.get(id);
    const words = typed ?? (page ? this.question(page) : null);
    this.#picking.add(id);
    const stored = await this.setSettings({ search: engine });
    this.#picking.delete(id);
    // Closed, or put away meanwhile: nothing is sent.
    if (!stored || !page || words === null || !this.#has(page)) return;
    if (typed === null ? page.search === null : page.draft === null) return;
    if (!page.address) page.draft = null;
    await this.go(id, words, { focus: true });
  }

  /**
   * An engine was picked: no page asks for one any more. Words on a blank tab stay in its address
   * bar; over a page's own address they were only the question's.
   */
  #engineKnown(): void {
    for (const page of this.pages.values()) {
      if (page.address && !this.#picking.has(page.id)) page.search = null;
    }
  }

  /** What was typed or entered goes nowhere after all (Esc). */
  drop(id: string): void {
    const page = this.pages.get(id);
    if (!page) return;
    page.pending = null;
    page.search = null;
    page.draft = null;
  }

  async history(id: string, action: 'back' | 'forward' | 'reload' | 'stop'): Promise<void> {
    const page = this.pages.get(id);
    if (!page) return;
    page.note = null;
    if (action !== 'stop') page.search = null;
    if (page.tab === null) {
      if (action === 'reload') this.reopen(id);
      return;
    }
    // Nothing was there yet (it was stopped, or failed): what is loaded again is the address.
    if (action === 'reload' && page.fresh && page.address) return this.go(id, page.address);
    this.#stays(page);
    const r = await browserPort().history(page.tab, action);
    if (isError(r)) page.note = r.error;
  }

  /** A page that ended or failed, again (the user's click). */
  reopen(id: string): void {
    const page = this.pages.get(id);
    if (!page || page.busy || page.tab !== null) return;
    if (page.target) void this.#startFile(page);
    else if (page.last) void this.go(id, page.last);
    else {
      page.error = null;
      page.ended = null;
    }
  }

  /**
   * Another identity for the tab: its page opens again as that one, also one that failed, ended or
   * is being opened (the pick is the user's). On a blank tab nothing opens.
   */
  async setIdentity(id: string, identity: Identity): Promise<void> {
    const page = this.pages.get(id);
    if (!page || page.target || identityKey(page.identity) === identityKey(identity)) return;
    const tab = page.tab;
    // Entered, or picked for, before: it opens when it may, as the last pick.
    const waits = page.busy || (tab === null && page.pending !== null);
    page.pending ??= page.goal || null;
    page.identity = identity;
    page.picked = true;
    page.error = null;
    page.ended = null;
    this.#last = identity;
    if (waits) return;
    const address = page.pending;
    if (tab !== null) {
      this.#detach(page);
      await this.#end(tab);
    }
    // Unless it was closed, or something else was entered, meanwhile.
    if (address !== null && this.#has(page) && page.pending === address) await this.go(id, address);
  }

  /** "Load from the web" for a local page: exactly these hosts (none: offline). */
  async loadFromWeb(id: string, hosts: string[]): Promise<void> {
    const page = this.pages.get(id);
    if (!page || page.tab === null || page.busy) return;
    const old = page.tab;
    this.#leaving.add(old);
    await this.#claim(page, () => browserPort().localWeb(old, hosts));
    if (page.error && page.tab === old && this.#has(page)) {
      // Refused: the page is still there.
      this.#leaving.delete(old);
      page.note = page.error;
      page.error = null;
    }
  }

  /** Hosts the page asked for and may be given. */
  wanted(page: Page): string[] {
    return wantedHosts(page.blocked, page.info?.web ?? []);
  }

  /** Tabs that left the strip: their pages end. */
  removed(tabs: readonly TabRef[]): void {
    for (const tab of tabs) {
      const page = this.pages.get(tab.id);
      if (!page) continue;
      this.#remembered.set(tab.id, {
        identity: page.identity,
        last: page.target ? null : page.goal || null,
        target: page.target,
      });
      const engine = page.tab;
      this.#hold(page);
      this.pages.delete(tab.id);
      if (engine !== null) void this.#end(engine);
    }
  }

  async #end(tab: number): Promise<void> {
    this.#leaving.add(tab);
    this.#wake(tab);
    await browserPort().close(tab);
  }

  /** The strip still has `page`. (A tab that was closed and opened again has another.) */
  #has(page: Page): boolean {
    return this.pages.get(page.id) === page;
  }

  /**
   * The page takes the keys, once, if it is on screen and they are still where the go left them:
   * nowhere. Put into the address field again, or into the chat beside it, they stay there.
   */
  #focusPage(page: Page): void {
    page.focusOnReady = false;
    const at = typeof document === 'undefined' ? null : document.activeElement;
    if (at && at !== at.ownerDocument.body) return;
    if (page.tab !== null && page.tab === this.#onScreen) void browserPort().focus(page.tab);
  }

  /** `page` has no engine tab any more. */
  #detach(page: Page): void {
    page.last = editable(page.going) || page.address || page.last;
    page.going = null;
    page.tab = null;
    page.info = null;
    page.fresh = false;
    page.blocked = [];
    page.search = null;
    page.zooming = null;
    this.#endFind(page);
  }

  /**
   * `page` goes nowhere any more. Where nothing has been yet, the address stands as it is. What was
   * entered went where the page already is, or nowhere: the field shows the page's address again,
   * unless the user is typing in it.
   */
  #stays(page: Page): void {
    if (page.fresh) page.last = page.going ?? page.last;
    if (page.going !== null && !page.field.editing) page.draft = null;
    page.going = null;
  }

  #update(page: Page, info: TabInfo): void {
    const before = page.info;
    const blank = isBlank(info.url);
    const moved = before ? before.url !== info.url : !blank;
    const another = !!before && before.document !== info.document;
    if (moved || another || (info.loading && !before?.loading)) {
      // What was blocked on the page, and what was entered over it, is of the last one.
      page.blocked = [];
      page.search = null;
    }
    // A search ends with its document.
    if (another) this.#endFind(page);
    if (moved) {
      page.going = null;
      // What is being typed is the user's, whatever the page does.
      if (!page.field.editing) page.draft = null;
    } else if (before?.loading && !info.loading) this.#stays(page);
    page.info = info;
    page.identity = info.identity;
    if (page.focusOnReady && info.ready) this.#focusPage(page);
    if (blank) return;
    page.fresh = false;
    page.last = info.url;
  }

  // ---- Events ----

  apply(event: EngineEvent): void {
    if (event.kind === 'prompt') {
      if (!this.prompts.some((p) => p.id === event.prompt.id)) this.prompts = [...this.prompts, event.prompt];
      return;
    }
    if (event.kind === 'promptGone') {
      this.prompts = this.prompts.filter((p) => p.id !== event.prompt);
      return;
    }
    if (event.kind === 'download') {
      const d = event.download;
      const known = this.downloads.some((x) => x.id === d.id);
      this.downloads = known ? this.downloads.map((x) => (x.id === d.id ? d : x)) : [...this.downloads, d];
      return;
    }
    if (event.kind === 'tab') return this.#tabChanged(event.tab);
    if (event.kind === 'closed') return this.#closed(event.tab, event.reason);
    if (event.kind === 'focused') {
      this.focusedTab = event.tab;
      this.#deps.pageFocused();
      return;
    }
    if (event.kind === 'blurred') {
      if (this.focusedTab === event.tab) this.focusedTab = null;
      return;
    }
    const page = this.#byTab(event.tab);
    if (event.kind === 'accelerator') {
      const key = chordEvent(event.chord);
      if (key) this.#deps.key(key);
      return;
    }
    if (!page) return;
    if (event.kind === 'refused') {
      page.blocked = addBlocked(page.blocked, event.what, event.reason as BlockReason | null, event.host);
    } else if (event.kind === 'link') {
      this.#deps.askLink(event.url);
    } else if (event.kind === 'find') {
      // What is said of another text (one typed before, or none after a stop) is not of this one.
      if (page.find?.text === event.text)
        page.find = { ...page.find, active: event.active, count: event.count };
    } else if (event.kind === 'focusLeaves') {
      this.#deps.focusLeft(page.id, event.forward);
    }
  }

  #tabChanged(info: TabInfo): void {
    const page = this.#byTab(info.id);
    if (page) return this.#update(page, info);
    if (this.#leaving.has(info.id)) return;
    const opener = info.opener === null ? undefined : this.#byTab(info.opener);
    if (opener) {
      // A window the user opened from a page: a tab of its own, same identity.
      const id = `browser:${crypto.randomUUID()}`;
      const popup = this.#create(id, info.identity, null);
      popup.tab = info.id;
      this.#update(popup, info);
      this.#deps.layout.open({ id, kind: 'browser', title: '', projectId: null }, { keep: true });
      return;
    }
    if (this.#opening > 0) this.#unclaimed.set(info.id, info);
  }

  #closed(tab: number, reason: CloseReason): void {
    this.#wake(tab);
    if (this.focusedTab === tab) this.focusedTab = null;
    this.#unclaimed.delete(tab);
    this.prompts = this.prompts.filter((p) => p.tab !== tab);
    const ours = this.#leaving.delete(tab);
    const page = this.#byTab(tab);
    if (!page || ours) return;
    this.#detach(page);
    // A page that closes itself closes its tab; anything else is said.
    if (reason === 'page') this.#deps.layout.close(page.id);
    else page.ended = reason;
  }

  // ---- Hidden tabs ----

  /** `shown` is the engine tab on screen: it runs, the others are paused after a while. */
  shown(shown: number | null): void {
    this.#onScreen = shown;
    for (const page of [...this.pages.values()]) {
      const tab = page.tab;
      if (tab === null) continue;
      if (tab === shown) this.#wake(tab);
      else if (!this.#timers.has(tab)) {
        this.#timers.set(
          tab,
          setTimeout(() => void browserPort().suspend(tab, true), SUSPEND_AFTER),
        );
      }
    }
  }

  #wake(tab: number): void {
    const timer = this.#timers.get(tab);
    if (timer !== undefined) clearTimeout(timer);
    this.#timers.delete(tab);
  }

  // ---- Questions ----

  asked(page: Page): Prompt[] {
    return page.tab === null ? [] : this.prompts.filter((p) => p.tab === page.tab);
  }

  async answer(prompt: Prompt, answer: Answer): Promise<void> {
    this.prompts = this.prompts.filter((p) => p.id !== prompt.id);
    const r = await browserPort().answer(prompt.tab, prompt.id, answer);
    if (isError(r) && r.error.code !== 'noPrompt') this.#deps.failed(r.error.code, r.error.message);
  }

  // ---- Choices ----

  /** The identity's data is going: until that is done it is left alone. */
  clearing(identity: Identity): boolean {
    return this.#clearing.has(identityKey(identity));
  }

  async clearData(identity: Identity, said?: Said): Promise<boolean> {
    return this.#clear(identity, () => browserPort().clearData(identity), said);
  }

  async #clear(identity: Identity, call: () => Promise<BrowserResult<null>>, said?: Said): Promise<boolean> {
    if (this.clearing(identity)) return false;
    const key = identityKey(identity);
    this.#clearing.add(key);
    const done = await this.#choose(call(), said);
    this.#clearing.delete(key);
    return done;
  }

  /** "Stay signed in". */
  async setKeep(id: string, keepData: boolean, said?: Said): Promise<boolean> {
    if (this.clearing({ kind: 'profile', id })) return false;
    return this.#choose(browserPort().updateProfile(id, { keepData }), said);
  }

  /**
   * A new profile, the last; what is wrong with it, or null. A name goes in Unicode's NFC form, so
   * that one written in two ways is the same name to the core.
   */
  async createProfile(label: string, color: string, sign: MarkSign = PLAIN_SIGN): Promise<PageError | null> {
    return this.#store(browserPort().createProfile(label.normalize('NFC'), color, sign));
  }

  /** A profile's name, colour and sign; what is wrong with them, or null. */
  async updateProfile(id: string, change: BrowserProfileChange): Promise<PageError | null> {
    const label = change.label?.normalize('NFC');
    return this.#store(browserPort().updateProfile(id, label == null ? change : { ...change, label }));
  }

  /** The order is shown at once; what could not be stored goes back by itself. */
  async reorderProfiles(ids: readonly string[], said?: Said): Promise<boolean> {
    if (!this.status?.profiles) return false;
    const place = (p: BrowserProfile) => (ids.includes(p.id) ? ids.indexOf(p.id) : ids.length);
    const profiles = [...this.status.profiles].sort((a, b) => place(a) - place(b));
    this.status = { ...this.status, profiles };
    return this.#choose(browserPort().reorderProfiles([...ids]), said);
  }

  /** The profile goes, with its pages and its data (the user's click, after its question). */
  async removeProfile(id: string, said?: Said): Promise<boolean> {
    return this.#clear({ kind: 'profile', id }, () => browserPort().removeProfile(id), said);
  }

  /** The profile a project's new tabs open as; null: the one used last. */
  async setProjectProfile(projectId: string, profile: string | null): Promise<boolean> {
    return this.#choose(browserPort().setProjectProfile(projectId, profile));
  }

  /** What a form stores: its own words say what is wrong with it. */
  async #store(call: Promise<BrowserResult<unknown>>): Promise<PageError | null> {
    const r = await call;
    await this.refreshProfiles();
    return isError(r) ? r.error : null;
  }

  /** What an identity's sites were given; null when it cannot be read. */
  async sites(identity: Identity): Promise<SiteRule[] | null> {
    const r = await browserPort().sites(identity);
    return isError(r) ? null : r.data;
  }

  /** What an identity's sites were given, as read last; undefined before, null when it failed. */
  rules(identity: Identity): readonly SiteRule[] | null | undefined {
    return this.#rules.get(identityKey(identity));
  }

  /** Reads what an identity's sites were given (the site popover, when it opens). */
  async loadRules(identity: Identity): Promise<void> {
    this.#rules.set(identityKey(identity), await this.sites(identity));
  }

  async forgetSite(identity: Identity, rule: SiteRule, said?: Said): Promise<boolean> {
    const r = await browserPort().forgetSite(identity, rule.origin, rule.feature);
    if (isError(r)) this.#say(r.error, said);
    if (this.#rules.has(identityKey(identity))) await this.loadRules(identity);
    return !isError(r);
  }

  /**
   * A choice about an identity: what is now is read again, then a failure is said, where it can be
   * seen (a profile that was removed although its folder could not all go has no row any more).
   */
  async #choose(call: Promise<BrowserResult<null>>, said?: Said): Promise<boolean> {
    const r = await call;
    await this.refreshProfiles();
    if (isError(r)) this.#say(r.error, said);
    return !isError(r);
  }

  /** What went wrong: under the row that asked for it while that row is there, else in the corner. */
  #say(error: PageError, said: Said | undefined): void {
    const gone = said?.profile !== undefined && this.profileGone({ kind: 'profile', id: said.profile });
    if (said?.onerror && !gone) said.onerror(error);
    else this.#deps.failed(error.code, error.message);
  }

  /** The profiles and the projects' choices as they are now. */
  async refreshProfiles(): Promise<void> {
    await Promise.all([this.refreshChoices(), this.#readProjectProfiles()]);
  }

  /** The profiles, the settings and what depends on them (the rest of the status stays). */
  async refreshChoices(): Promise<void> {
    const status = await this.#readStatus();
    if (!status) return;
    const before = this.status?.profiles;
    const { profiles, settings, stale, refusals } = status;
    this.status = this.status ? { ...this.status, profiles, settings, stale, refusals } : status;
    this.#closeRemoved(before);
  }

  /**
   * The pages of the profiles that were listed `before` and are not now close: the profile was
   * removed, here or in another window, and its sign-ins went with it.
   */
  #closeRemoved(before: readonly BrowserProfile[] | null | undefined): void {
    const now = this.status?.profiles;
    if (!before || !now) return;
    const gone = before.filter((p) => !now.some((q) => q.id === p.id)).map((p) => p.id);
    for (const page of [...this.pages.values()]) {
      if (page.identity.kind === 'profile' && gone.includes(page.identity.id))
        this.#deps.layout.close(page.id);
    }
  }

  /** A profile the list has not (any more). While the list is not known, none is known to be gone. */
  profileGone(identity: Identity): boolean {
    return identity.kind === 'profile' && !!this.status?.profiles && !this.profileOf(identity);
  }

  /** One change after the other: each starts from what the last one stored. */
  async setSettings(patch: Partial<BrowserSettings>, said?: Said): Promise<boolean> {
    const stored = this.#settled.then(() => this.#storeSettings(patch, said));
    this.#settled = stored.catch(() => false);
    return stored;
  }

  async #storeSettings(patch: Partial<BrowserSettings>, said?: Said): Promise<boolean> {
    if (!this.status) return false;
    const settings = { ...this.status.settings, ...patch };
    const r = await browserPort().setSettings(settings);
    if (isError(r)) {
      this.#say(r.error, said);
      return false;
    }
    const changed = (['smartScreen', 'componentUpdates'] as const).find(
      (choice) => patch[choice] !== undefined && patch[choice] !== this.status?.settings[choice],
    );
    if (changed) this.lastChoice = changed;
    this.status = { ...this.status, settings };
    if (settings.search !== 'ask') this.#engineKnown();
    // Whether open pages keep what they started with.
    await this.refreshChoices();
    return true;
  }

  // ---- Downloads ----

  /** The downloads the pane shows, the newest first: those that run, and those not put away yet. */
  get shownDownloads(): DownloadInfo[] {
    return this.downloads
      .filter((d) => !this.#dismissed.includes(d.id))
      .toReversed()
      .slice(0, MAX_DOWNLOADS);
  }

  dismissDownload(id: number): void {
    this.#dismissed = [...this.#dismissed, id];
  }

  /** A Cancel that did not happen is said; one of a download that ended meanwhile is no failure. */
  async cancelDownload(id: number): Promise<void> {
    const r = await browserPort().cancelDownload(id);
    if (isError(r) && r.error.code !== 'noDownload') this.#deps.failed(r.error.code, r.error.message);
  }

  async showDownload(id: number): Promise<void> {
    const r = await browserPort().showDownload(id);
    if (isError(r)) this.#deps.failed(r.error.code, r.error.message);
  }

  // ---- The page on screen ----

  /** The app's own UI takes the keys back from a page that has them. */
  takeFocus(): Promise<unknown> {
    return this.focusedTab === null ? Promise.resolve() : browserPort().focus(null);
  }

  /** The page takes the keys. */
  async focusPage(page: Page): Promise<void> {
    if (page.tab !== null) await browserPort().focus(page.tab);
  }

  /** The developer tools of the page; why they did not open is its note, as for the bar's other calls. */
  async devTools(id: string): Promise<void> {
    const page = this.pages.get(id);
    if (!page || page.tab === null) return;
    page.note = null;
    const r = await browserPort().devTools(page.tab);
    if (isError(r) && this.#has(page)) page.note = r.error;
  }

  // ---- Find ----

  /** A page can be searched, and its size changed. */
  shows(page: Page): boolean {
    return page.tab !== null && page.ready && !page.info?.error && !page.info?.crashed;
  }

  /** Opens the Find strip, with what was looked for last. */
  openFind(id: string): void {
    const page = this.pages.get(id);
    if (!page || page.find || !this.shows(page)) return;
    page.find = unknown(page.lastFind);
    if (page.lastFind) this.#search(page);
  }

  /** What is typed in the Find strip: it is looked for a moment after the last key. */
  find(id: string, text: string): void {
    const page = this.pages.get(id);
    if (!page?.find) return;
    page.lastFind = text;
    page.find = unknown(text);
    this.#hold(page);
    this.#finding.set(
      id,
      setTimeout(() => this.#search(page), FIND_AFTER),
    );
  }

  /** The next match, or the one before; what was just typed is looked for at once. */
  findStep(id: string, step: 1 | -1): void {
    const page = this.pages.get(id);
    if (!page) return;
    if (!page.find) return this.openFind(id);
    if (this.#finding.has(id)) return this.#search(page);
    if (page.tab !== null && page.find.text)
      void browserPort().find(page.tab, { kind: step > 0 ? 'next' : 'previous' });
  }

  /** Closes the Find strip; nothing stays marked. */
  closeFind(id: string): void {
    const page = this.pages.get(id);
    if (!page?.find) return;
    this.#endFind(page);
    if (page.tab !== null) void browserPort().find(page.tab, { kind: 'stop' });
  }

  #search(page: Page): void {
    this.#hold(page);
    if (page.tab === null || !page.find) return;
    const { text } = page.find;
    void browserPort()
      .find(page.tab, text ? { kind: 'start', text } : { kind: 'stop' })
      .then((r) => {
        if (!isError(r) || r.error.code === 'noTab') return;
        // An engine that cannot: the strip would stay empty.
        this.#endFind(page);
        page.note = r.error;
      });
  }

  #hold(page: Page): void {
    clearTimeout(this.#finding.get(page.id));
    this.#finding.delete(page.id);
  }

  #endFind(page: Page): void {
    this.#hold(page);
    page.find = null;
  }

  // ---- Zoom ----

  /** One size larger or smaller, or as it was. The last one that was asked for counts. */
  async zoom(id: string, step: 'in' | 'out' | 'reset'): Promise<void> {
    const page = this.pages.get(id);
    if (!page || !this.shows(page)) return;
    const wanted = zoomStep(page.zoom, step);
    if (wanted === page.zoom) return;
    const under = page.zooming !== null;
    page.zooming = wanted;
    // One call at a time: they must not pass each other.
    if (!under) await this.#zoomTo(page, page.tab);
  }

  async #zoomTo(page: Page, tab: number | null): Promise<void> {
    while (tab !== null && page.tab === tab && page.zooming !== null) {
      const wanted = page.zooming;
      const r = await browserPort().zoom(tab, wanted);
      // Closed, or opened again as another identity, meanwhile.
      if (page.tab !== tab) return;
      if (isError(r)) page.note = r.error;
      else if (page.info) page.info = { ...page.info, zoom: r.data };
      if (isError(r) || page.zooming === wanted) page.zooming = null;
    }
  }

  dismissNote(id: string): void {
    const page = this.pages.get(id);
    if (page) page.note = null;
  }

  /** The page's own title, else where it is. */
  title(id: string): string {
    const page = this.pages.get(id);
    if (!page) return '';
    return page.info?.title || (page.target ? '' : hostOf(page.address));
  }

  /** Where the page is, or opens; null while it is nowhere yet. */
  address(id: string): string | null {
    return this.pages.get(id)?.address || null;
  }
}

function opened(): boolean {
  try {
    return sessionStorage.getItem(OPENED_KEY) === '1';
  } catch {
    return false;
  }
}

function markOpened(): void {
  try {
    sessionStorage.setItem(OPENED_KEY, '1');
  } catch {
    // No storage: a reload leaves pages the core closes with the window.
  }
}
