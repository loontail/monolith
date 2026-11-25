// The browser pane's state (W4-08b; docs/design/browser.md "UI"): one page per `browser` tab of
// the strip, what its engine tab reports, what pages ask, downloads and settings.
//
// - Nothing starts before the user opens a tab; the engine's events are read from then on.
// - A tab uses the sign-ins of a Git profile, or none (Private). Nothing is sent to a search
//   engine before the user picked one.
// - A web page's address and title live here for this run only. They are never put in the
//   layout's storage (lib/layout/tabs.ts `storable`): where the user browsed stays in the
//   identity's own folder.
// - Answers, choices and "Load from the web" are made from clicks in this window; nothing here
//   answers by itself (C4), and no error offers another identity or account (C5).

import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type { BlockReason, CloseReason, Identity } from '$lib/ipc/bindings';
import { targetId, type TabRef, type TabTarget } from '$lib/layout/tabs';
import type { OpenOptions } from '$lib/layout/tabs';
import {
  addBlocked,
  chordEvent,
  editable,
  identityKey,
  inputKind,
  isBlank,
  PRIVATE,
  siteOf,
  wantedHosts,
  type Blocked,
  type BrowserStatus,
  type DownloadInfo,
  type EngineEvent,
  type Prompt,
  type SearchEngine,
  type TabInfo,
} from './model';
import { browserPort, type Answer, type BrowserResult, type BrowserSettings } from './port';
import type { BrowserProfile } from './profiles.svelte';

/** What went wrong with a call, for the pane's own words. */
export interface PageError {
  code: string | null;
  message: string;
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
  /** What was entered and waits: for the settings and the Git profiles, or for a page that opens. */
  pending = $state<string | null>(null);
  /** Words that wait for a search engine to be picked. */
  search = $state<string | null>(null);

  constructor(id: string, identity: Identity, target: TabTarget | null) {
    this.id = id;
    this.identity = identity;
    this.target = target;
  }
}

export interface BrowserDeps {
  layout: {
    open(tab: TabRef, options?: OpenOptions): void;
    close(id: string): void;
    readonly active: TabRef;
  };
  /** The root that holds a file's tab now. */
  rootOf(target: TabTarget): Promise<{ id: string } | null>;
  /** The link dialog (the full address first). */
  askLink(url: string): void;
  notify(kind: 'info' | 'error', code: string | null, message: string): void;
  /** The project in view, if any. */
  project(): string | null;
  /** Reads the Git profiles, once. */
  loadProfiles(): Promise<void>;
  /** The Git profiles, in the order of Settings. */
  profiles(): readonly BrowserProfile[];
  /** The Git profile a project belongs to. */
  profileOfProject(projectId: string): string | null;
  /** The only Git profile that has this host connected. */
  profileOfHost(host: string): string | null;
  /** A key pressed in a page that the app keeps for itself. */
  key(event: KeyboardEventInit): void;
  /** The focus left the page. */
  focusLeft(id: string, forward: boolean): void;
}

type Remembered = Pick<Page, 'identity' | 'last' | 'target'>;

/** What an earlier version kept for an AI account is on its way to a Git profile, or is deleted. */
export interface LegacyWork {
  account: string;
  /** The profile; none: it is deleted. */
  to: string | null;
}

/** A hidden tab is paused after this long. */
export const SUSPEND_AFTER = 60_000;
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
  readonly pages = new SvelteMap<string, Page>();
  prompts = $state.raw<Prompt[]>([]);
  downloads = $state.raw<DownloadInfo[]>([]);
  /** Finished downloads the user has put away. */
  #dismissed = $state.raw<readonly number[]>([]);
  /** The one move or deletion of old sign-ins that is under way. */
  legacyWork = $state.raw<LegacyWork | null>(null);
  /** Identities whose data is being cleared. */
  readonly #clearing = new SvelteSet<string>();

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
      // Without the Git profiles there is Private: a tab opens either way.
      await Promise.allSettled([this.refresh(), this.#deps.loadProfiles()]);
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
    const status = await this.#readStatus();
    if (!status) return;
    this.status = status;
    this.prompts = status.prompts;
    this.downloads = status.downloads;
  }

  /** What is so now; nothing when it cannot be read, or an answer to a later call came first. */
  async #readStatus(): Promise<BrowserStatus | null> {
    const turn = ++this.#statusAsked;
    const r = await browserPort().status();
    if (isError(r) || turn < this.#statusShown) return null;
    this.#statusShown = turn;
    return r.data;
  }

  /** The engine can show pages here (the capability, not a promise that it will start). */
  get available(): boolean {
    return this.status?.capabilities.tabs === true;
  }

  get settings(): BrowserSettings | null {
    return this.status?.settings ?? null;
  }

  // ---- Identities ----

  /** The identities the user can pick: the Git profiles in the order of Settings, then Private. */
  get identities(): readonly Identity[] {
    return [...this.#deps.profiles().map((p): Identity => ({ kind: 'git', id: p.id })), PRIVATE];
  }

  /** The Git profile of an identity; none for Private, a local page and a profile that is gone. */
  profileOf(identity: Identity): BrowserProfile | undefined {
    return identity.kind === 'git' ? this.#deps.profiles().find((p) => p.id === identity.id) : undefined;
  }

  /** The identity of a Git profile that exists. */
  #profile(id: string | null | undefined): Identity | null {
    const identity: Identity | null = id ? { kind: 'git', id } : null;
    return identity && this.profileOf(identity) ? identity : null;
  }

  /** The identity used last in this run, while there is one. */
  get #lastUsed(): Identity | null {
    return this.#last?.kind === 'git' ? this.#profile(this.#last.id) : this.#last;
  }

  /**
   * The identity a new tab starts with, the first that there is: for a link the only Git profile
   * that has its host connected; the one of the project in view; the one used last in this run;
   * the first; Private.
   */
  defaultIdentity(host: string | null = null): Identity {
    const { profiles, profileOfHost, profileOfProject } = this.#deps;
    const project = this.#deps.project();
    return (
      this.#profile(host && profileOfHost(host)) ??
      this.#profile(project && profileOfProject(project)) ??
      this.#lastUsed ??
      this.#profile(profiles()[0]?.id) ??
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
    return this.#openTab(address, () => identity ?? this.defaultIdentity());
  }

  /** A link in a new tab: as the Git profile asked for (one that is gone counts as none). */
  open(url: string, options: { identity?: string | null } = {}): string {
    const host = siteOf(url).host;
    return this.#openTab(url, () => this.#profile(options.identity) ?? this.defaultIdentity(host));
  }

  #openTab(address: string | null, identity: () => Identity): string {
    const id = `browser:${crypto.randomUUID()}`;
    const entered = address?.trim() ? address : null;
    this.#create(id, identity(), null).pending = entered;
    void this.ensure().then(() => {
      const page = this.pages.get(id);
      if (!page) return;
      // The Git profiles are known now; a pick of the user's stays.
      if (!page.picked && page.tab === null && !page.busy) page.identity = identity();
      // Unless the user entered something else meanwhile, or nothing after all.
      if (entered !== null && page.pending === entered) void this.go(id, entered);
    });
    this.#deps.layout.open({ id, kind: 'browser', title: '' }, { keep: true });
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
      const now = this.pages.get(tab.id);
      if (!now || now.tab !== null || now.busy) return;
      if (now.target) void this.#startFile(now);
      else if (now.last) void this.go(tab.id, now.last);
      else if (!before && !now.picked) now.identity = this.defaultIdentity();
    });
  }

  async #startFile(page: Page): Promise<void> {
    const target = page.target;
    if (!target) return;
    page.error = null;
    page.ended = null;
    page.busy = true;
    const root = await this.#deps.rootOf(target);
    if (!root) {
      page.busy = false;
      page.error = { code: 'fileGone', message: '' };
      return;
    }
    await this.#claim(page, () => browserPort().openFile(root.id, target.path));
  }

  /** Opens an engine tab for `page`. */
  async #claim(page: Page, open: () => Promise<BrowserResult<TabInfo>>): Promise<void> {
    page.busy = true;
    page.error = null;
    page.note = null;
    page.ended = null;
    markOpened();
    this.#opening += 1;
    const r = await open();
    this.#opening -= 1;
    const now = this.pages.get(page.id);
    if (isError(r)) {
      if (now) {
        now.busy = false;
        now.error = r.error;
      }
    } else if (!now) {
      // Closed while it opened.
      void this.#end(r.data.id);
    } else {
      now.busy = false;
      now.tab = r.data.id;
      this.#update(now, this.#unclaimed.get(r.data.id) ?? r.data);
      if (!now.target) this.#last = now.identity;
      void this.refreshIdentities();
    }
    if (this.#opening === 0) this.#unclaimed.clear();
    // Entered while it opened.
    if (now && !now.target && now.pending !== null) void this.go(now.id, now.pending);
  }

  /** What the user entered in the address bar. The last one counts, until the page moves or Esc. */
  async go(id: string, text: string): Promise<void> {
    if (!text.trim()) return;
    const entered = this.pages.get(id);
    if (entered) entered.pending = text;
    // Whose sign-ins it uses and where words go are known first.
    await this.ensure();
    const page = this.pages.get(id);
    if (page?.pending !== text) return;
    if (page.target || page.info?.local) {
      // A local page stays a local page: an address opens beside it.
      page.pending = null;
      this.newTab(text);
      return;
    }
    // It goes there when it is open.
    if (page.busy) return;
    page.pending = null;
    page.note = null;
    page.search = null;
    if (this.settings?.search === 'ask' && inputKind(text) === 'search') {
      // Nothing is sent before the user picked an engine.
      page.search = text.trim();
      return;
    }
    if (page.tab !== null) {
      const r = await browserPort().navigate(page.tab, text);
      if (isError(r) && this.pages.get(id)) page.note = r.error;
      return;
    }
    // Kept for "Try again" when it does not open.
    page.last = text.trim();
    await this.#claim(page, () => browserPort().open(page.identity, text));
  }

  /** Whether the page waits for the user to pick an engine for its words. */
  asksEngine(page: Page): boolean {
    return page.search !== null && this.settings?.search === 'ask';
  }

  /** The user picks the engine words waited for: it is the one from now on. */
  async searchWith(id: string, engine: Exclude<SearchEngine, 'ask'>): Promise<void> {
    this.#picking.add(id);
    const stored = await this.setSettings({ search: engine });
    this.#picking.delete(id);
    const words = this.pages.get(id)?.search;
    if (stored && words) await this.go(id, words);
  }

  /**
   * An engine was picked: no page asks for one any more. Words on a blank tab stay in its address
   * bar; over a page's own address they were only the question's.
   */
  #engineKnown(): void {
    for (const page of this.pages.values()) {
      const blank = page.tab === null && !page.last;
      if (!blank && !this.#picking.has(page.id)) page.search = null;
    }
  }

  /** What was entered goes nowhere after all (Esc, the question is put away). */
  drop(id: string): void {
    const page = this.pages.get(id);
    if (!page) return;
    page.pending = null;
    page.search = null;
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
   * Another identity for the tab: its page opens again as that one, also one that failed or ended
   * (the pick is the user's). On a blank tab nothing opens.
   */
  async setIdentity(id: string, identity: Identity): Promise<void> {
    const page = this.pages.get(id);
    if (!page || page.target || page.busy || identityKey(page.identity) === identityKey(identity)) return;
    const address = editable(page.info?.url ?? page.last);
    page.identity = identity;
    page.picked = true;
    page.error = null;
    page.ended = null;
    this.#last = identity;
    const tab = page.tab;
    if (tab !== null) {
      this.#detach(page);
      await this.#end(tab);
    }
    if (address) await this.go(id, address);
  }

  /** "Load from the web" for a local page: exactly these hosts (none: offline). */
  async loadFromWeb(id: string, hosts: string[]): Promise<void> {
    const page = this.pages.get(id);
    if (!page || page.tab === null || page.busy) return;
    const old = page.tab;
    this.#leaving.add(old);
    await this.#claim(page, () => browserPort().localWeb(old, hosts));
    const now = this.pages.get(id);
    if (now?.error && now.tab === old) {
      // Refused: the page is still there.
      this.#leaving.delete(old);
      now.note = now.error;
      now.error = null;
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
        last: page.target ? null : editable(page.info?.url ?? page.last ?? page.pending) || null,
        target: page.target,
      });
      const engine = page.tab;
      this.pages.delete(tab.id);
      if (engine !== null) void this.#end(engine);
    }
  }

  async #end(tab: number): Promise<void> {
    this.#leaving.add(tab);
    this.#wake(tab);
    await browserPort().close(tab);
  }

  /** `page` has no engine tab any more. */
  #detach(page: Page): void {
    page.last = editable(page.info?.url) || page.last;
    page.tab = null;
    page.info = null;
    page.blocked = [];
    page.search = null;
  }

  #update(page: Page, info: TabInfo): void {
    const before = page.info;
    if (before && (before.url !== info.url || (info.loading && !before.loading))) {
      // The page moved: what was blocked on it, and what was entered over it, is of the last one.
      page.blocked = [];
      page.search = null;
    }
    page.info = info;
    page.identity = info.identity;
    if (!isBlank(info.url)) page.last = info.url;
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
      this.#deps.layout.open({ id, kind: 'browser', title: '' }, { keep: true });
      return;
    }
    if (this.#opening > 0) this.#unclaimed.set(info.id, info);
  }

  #closed(tab: number, reason: CloseReason): void {
    this.#wake(tab);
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
    if (isError(r) && r.error.code !== 'noPrompt') this.#deps.notify('info', r.error.code, r.error.message);
  }

  // ---- Choices ----

  /** Whether an identity stays signed in. */
  keeps(identity: Identity): boolean {
    const key = identityKey(identity);
    return this.status?.identities.some((v) => v.keepData && identityKey(v.identity) === key) ?? false;
  }

  /** Whether an identity stays signed in and holds something: nothing is moved over that. */
  holds(identity: Identity): boolean {
    const key = identityKey(identity);
    return this.status?.identities.some((v) => v.hasData && identityKey(v.identity) === key) ?? false;
  }

  /** The identity's data is being cleared. */
  clearing(identity: Identity): boolean {
    return this.#clearing.has(identityKey(identity));
  }

  /** It is being cleared, or replaced by old sign-ins: until that is done it is left alone. */
  changing(identity: Identity): boolean {
    return this.clearing(identity) || (identity.kind === 'git' && this.legacyWork?.to === identity.id);
  }

  async setKeep(identity: Identity, keepData: boolean): Promise<boolean> {
    if (this.changing(identity)) return false;
    return this.#choose(browserPort().setPrefs(identity, { keepData }));
  }

  /** What an earlier version kept for an AI account goes to a Git profile, or away: one at a time. */
  async moveLegacy(account: string, profile: string): Promise<boolean> {
    return this.#legacy({ account, to: profile }, () => browserPort().legacyMove(account, profile));
  }

  async deleteLegacy(account: string): Promise<boolean> {
    return this.#legacy({ account, to: null }, () => browserPort().legacyDelete(account));
  }

  async #legacy(work: LegacyWork, call: () => Promise<BrowserResult<null>>): Promise<boolean> {
    if (this.legacyWork || (work.to && this.changing({ kind: 'git', id: work.to }))) return false;
    this.legacyWork = work;
    const done = await this.#choose(call());
    this.legacyWork = null;
    return done;
  }

  async clearData(identity: Identity): Promise<boolean> {
    if (this.changing(identity)) return false;
    const key = identityKey(identity);
    this.#clearing.add(key);
    const done = await this.#choose(browserPort().clearData(identity));
    this.#clearing.delete(key);
    return done;
  }

  /** A choice about an identity: a failure is said, and what is now is read again. */
  async #choose(call: Promise<BrowserResult<null>>): Promise<boolean> {
    const r = await call;
    if (isError(r)) this.#deps.notify('info', r.error.code, r.error.message);
    await this.refreshIdentities();
    return !isError(r);
  }

  /** The identities' choices and what depends on them (the rest of the status stays). */
  async refreshIdentities(): Promise<void> {
    const status = await this.#readStatus();
    if (!status) return;
    const { identities, legacy, settings, stale, refusals } = status;
    this.status = this.status ? { ...this.status, identities, legacy, settings, stale, refusals } : status;
  }

  /** One change after the other: each starts from what the last one stored. */
  async setSettings(patch: Partial<BrowserSettings>): Promise<boolean> {
    const stored = this.#settled.then(() => this.#storeSettings(patch));
    this.#settled = stored.catch(() => false);
    return stored;
  }

  async #storeSettings(patch: Partial<BrowserSettings>): Promise<boolean> {
    if (!this.status) return false;
    const settings = { ...this.status.settings, ...patch };
    const r = await browserPort().setSettings(settings);
    if (isError(r)) {
      this.#deps.notify('info', r.error.code, r.error.message);
      return false;
    }
    this.status = { ...this.status, settings };
    if (settings.search !== 'ask') this.#engineKnown();
    // Whether open pages keep what they started with.
    await this.refreshIdentities();
    return true;
  }

  // ---- Downloads ----

  /** The downloads the pane shows: those that run, and those not put away yet. */
  get shownDownloads(): DownloadInfo[] {
    return this.downloads.filter((d) => !this.#dismissed.includes(d.id));
  }

  dismissDownload(id: number): void {
    this.#dismissed = [...this.#dismissed, id];
  }

  async cancelDownload(id: number): Promise<void> {
    await browserPort().cancelDownload(id);
  }

  async showDownload(id: number): Promise<void> {
    const r = await browserPort().showDownload(id);
    if (isError(r)) this.#deps.notify('info', r.error.code, r.error.message);
  }

  // ---- The page on screen ----

  async devTools(id: string): Promise<void> {
    const tab = this.pages.get(id)?.tab;
    if (tab !== null && tab !== undefined) await browserPort().devTools(tab);
  }

  dismissNote(id: string): void {
    const page = this.pages.get(id);
    if (page) page.note = null;
  }

  /** The page's own title, else where it is. */
  title(id: string): string {
    const page = this.pages.get(id);
    if (!page) return '';
    const info = page.info;
    return info?.title || siteOf(info?.url ?? page.last ?? '', page.target !== null).host;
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
