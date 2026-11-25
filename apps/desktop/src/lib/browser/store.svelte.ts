// The browser pane's state (W4-08b; docs/design/browser.md "UI"): one page per `browser` tab of
// the strip, what its engine tab reports, what pages ask, downloads and settings.
//
// - Nothing starts before the user opens a tab; the engine's events are read from then on.
// - A web page's address and title live here for this run only. They are never put in the
//   layout's storage (lib/layout/tabs.ts `storable`): where the user browsed stays in the
//   identity's own folder.
// - Answers, choices and "Load from the web" are made from clicks in this window; nothing here
//   answers by itself (C4), and no error offers another account (C5).

import { SvelteMap } from 'svelte/reactivity';
import type { BlockReason, CloseReason, Identity } from '$lib/ipc/bindings';
import { targetId, type OpenOptions, type TabRef, type TabTarget } from '$lib/layout/strip';
import {
  addBlocked,
  chordEvent,
  CLEAN,
  editable,
  identityKey,
  isBlank,
  originOf,
  siteOf,
  wantedHosts,
  type Blocked,
  type BrowserStatus,
  type DownloadInfo,
  type EngineEvent,
  type Prompt,
  type TabInfo,
} from './model';
import { browserPort, type Answer, type BrowserResult, type BrowserSettings } from './port';
import type { TabInput } from '$lib/stores/layout.svelte';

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
  identity = $state.raw<Identity>(CLEAN);
  /** The site's icon (a `data:` PNG of the engine's own making). */
  icon = $state<string | null>(null);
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
  /** An address that waits for the first-use question. */
  waiting = $state<string | null>(null);

  constructor(id: string, identity: Identity, target: TabTarget | null) {
    this.id = id;
    this.identity = identity;
    this.target = target;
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
  notify(kind: 'info' | 'error', code: string | null, message: string): void;
  /** The account of the chat in view, if any. */
  account(): string | null;
  /** A key pressed in a page that the app keeps for itself. */
  key(event: KeyboardEventInit): void;
  /** The focus left the page. */
  focusLeft(id: string, forward: boolean): void;
}

type Remembered = Pick<Page, 'identity' | 'last' | 'target'>;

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
  /** Key events that came from a page: never the chat's keys (browser.md 2.12). */
  readonly pageKeys = new WeakSet<Event>();

  readonly #deps: BrowserDeps;
  #ready: Promise<void> | null = null;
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
    const r = await browserPort().status();
    if (isError(r)) return;
    this.status = r.data;
    this.prompts = r.data.prompts;
    this.downloads = r.data.downloads;
  }

  /** The engine can show pages here (the capability, not a promise that it will start). */
  get available(): boolean {
    return this.status?.capabilities.tabs === true;
  }

  get settings(): BrowserSettings | null {
    return this.status?.settings ?? null;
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

  /** The identity a new tab starts with: the account of the chat in view, else the clean one. */
  defaultIdentity(): Identity {
    const account = this.#deps.account();
    const known = this.status?.identities.some(
      (v) => v.identity.kind === 'account' && v.identity.id === account,
    );
    return account && known ? { kind: 'account', id: account } : CLEAN;
  }

  /** A new tab of the strip; with an address it opens at once. */
  newTab(address: string | null = null, identity: Identity | null = null): string {
    const id = `browser:${crypto.randomUUID()}`;
    void this.ensure().then(() => {
      const page = this.pages.get(id);
      if (page && !identity && page.tab === null && !page.busy) page.identity = this.defaultIdentity();
      if (page && address) void this.go(id, address);
    });
    this.#create(id, identity ?? CLEAN, null);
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
    const page = this.#create(tab.id, before?.identity ?? CLEAN, tab.target ?? before?.target ?? null);
    page.last = before?.last ?? null;
    void this.ensure().then(() => {
      const now = this.pages.get(tab.id);
      if (!now || now.tab !== null || now.busy) return;
      if (now.target) void this.#startFile(now);
      else if (now.last) void this.go(tab.id, now.last);
      else if (!before) now.identity = this.defaultIdentity();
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
      void this.refreshIdentities();
    }
    if (this.#opening === 0) this.#unclaimed.clear();
  }

  /** What the user typed in the address bar. */
  async go(id: string, text: string): Promise<void> {
    const page = this.pages.get(id);
    if (!page || page.busy || !text.trim()) return;
    page.note = null;
    if (page.target || page.info?.local) {
      // A local page stays a local page: an address opens beside it.
      this.newTab(text);
      return;
    }
    if (page.tab !== null) {
      const r = await browserPort().navigate(page.tab, text);
      if (isError(r) && this.pages.get(id)) page.note = r.error;
      return;
    }
    // Kept for "Try again" when it does not open.
    page.last = text.trim();
    if (this.askSmartScreen) {
      page.waiting = text;
      return;
    }
    await this.#claim(page, () => browserPort().open(page.identity, text));
  }

  async history(id: string, action: 'back' | 'forward' | 'reload' | 'stop'): Promise<void> {
    const page = this.pages.get(id);
    if (!page) return;
    page.note = null;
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

  /** Another identity for the tab: its page opens again as that one. */
  async setIdentity(id: string, identity: Identity): Promise<void> {
    const page = this.pages.get(id);
    if (!page || page.target || page.busy || identityKey(page.identity) === identityKey(identity)) return;
    const address = editable(page.info?.url ?? page.last);
    page.identity = identity;
    page.error = null;
    const tab = page.tab;
    if (tab === null) return;
    this.#detach(page);
    await this.#end(tab);
    if (address && this.pages.get(id)) await this.go(id, address);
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
        last: page.target ? null : editable(page.info?.url ?? page.last) || null,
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
    page.icon = null;
    page.blocked = [];
  }

  #update(page: Page, info: TabInfo): void {
    const before = page.info;
    if (before && (before.url !== info.url || (info.loading && !before.loading))) page.blocked = [];
    if (before && originOf(before.url) !== originOf(info.url)) page.icon = null;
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
    } else if (event.kind === 'icon') {
      page.icon = event.png ? `data:image/png;base64,${event.png}` : null;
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
      this.#deps.layout.open({ id, kind: 'browser', title: '', projectId: null }, { keep: true });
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

  /** SmartScreen is asked about before the first page of the web (D4). */
  get askSmartScreen(): boolean {
    const s = this.status;
    return !!s && s.capabilities.smartScreen && !s.settings.smartScreenAsked;
  }

  /** The first-use answer; what waited for it goes on. */
  async answerSmartScreen(on: boolean): Promise<void> {
    const settings = this.settings;
    if (!settings) return;
    if (!(await this.setSettings({ smartScreen: on, smartScreenAsked: true }))) return;
    for (const page of [...this.pages.values()]) {
      const address = page.waiting;
      page.waiting = null;
      if (address) void this.go(page.id, address);
    }
  }

  /** "Keep cookies after Monolith closes?": once per account's identity, on its first page. */
  askKeep(page: Page): boolean {
    if (page.identity.kind !== 'account' || !page.info) return false;
    const { url, loading, error } = page.info;
    if (loading || error || siteOf(url).connection === 'none') return false;
    const view = this.status?.identities.find((v) => identityKey(v.identity) === identityKey(page.identity));
    return !!view && !view.keepAsked;
  }

  async setKeep(identity: Identity, keepData: boolean): Promise<boolean> {
    const r = await browserPort().setPrefs(identity, { keepData, keepAsked: true });
    if (isError(r)) this.#deps.notify('info', r.error.code, r.error.message);
    await this.refreshIdentities();
    return !isError(r);
  }

  /** The identities' choices and whether they run (the rest of the status stays). */
  async refreshIdentities(): Promise<void> {
    const r = await browserPort().status();
    if (isError(r)) return;
    this.status = this.status
      ? {
          ...this.status,
          identities: r.data.identities,
          settings: r.data.settings,
          refusals: r.data.refusals,
        }
      : r.data;
  }

  async setSettings(patch: Partial<BrowserSettings>): Promise<boolean> {
    const before = this.settings;
    const status = this.status;
    if (!before || !status) return false;
    const settings = { ...before, ...patch };
    const r = await browserPort().setSettings(settings);
    if (isError(r)) {
      this.#deps.notify('info', r.error.code, r.error.message);
      return false;
    }
    this.status = { ...status, settings };
    return true;
  }

  async clearData(identity: Identity, whole: boolean): Promise<boolean> {
    const port = browserPort();
    const r = await (whole ? port.deleteIdentity(identity) : port.clearData(identity));
    if (isError(r)) this.#deps.notify('info', r.error.code, r.error.message);
    await this.refreshIdentities();
    return !isError(r);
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

  /** Where the page is; null while it is nowhere yet. */
  address(id: string): string | null {
    const page = this.pages.get(id);
    return editable(page?.info?.url ?? page?.last) || null;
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
