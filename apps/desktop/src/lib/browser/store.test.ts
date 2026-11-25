import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TabRef } from '$lib/layout/strip';
import { LayoutStore } from '$lib/stores/layout.svelte';
import type { EngineEvent, Identity, TabInfo } from './model';
import { notConnectedBrowser, useBrowserPort, type BrowserPort, type BrowserSettings } from './port';
import { BrowserStore, SUSPEND_AFTER } from './store.svelte';

const account: Identity = { kind: 'account', id: 'work' };
const clean: Identity = { kind: 'clean' };
const tick = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

function info(id: number, more: Partial<TabInfo> = {}): TabInfo {
  return {
    id,
    identity: clean,
    opener: null,
    local: false,
    web: [],
    url: 'https://example.org/',
    title: 'Example',
    loading: false,
    canGoBack: false,
    canGoForward: false,
    error: null,
    crashed: false,
    ...more,
  };
}

/** An engine that answers and writes down what it was asked. */
function engine(over: Partial<BrowserPort> = {}) {
  let next = 1;
  let emit: (events: EngineEvent[]) => void = () => {};
  const calls: string[] = [];
  const log = (name: string) => (calls.push(name), undefined);
  let settings: BrowserSettings = {
    smartScreen: false,
    smartScreenAsked: true,
    doNotTrack: false,
    componentUpdates: true,
    search: '',
    linksInPane: false,
  };
  const prefs = { keepData: false, keepAsked: false };
  const ok = <T>(data: T) => ({ status: 'ok' as const, data });
  const port: BrowserPort = {
    ...notConnectedBrowser,
    available: true,
    status: async () =>
      ok({
        capabilities: { ...CAPABILITIES },
        refusals: [],
        identities: [
          { identity: account, inPrivate: false, ...prefs, running: false },
          { identity: clean, inPrivate: true, keepData: false, keepAsked: false, running: false },
        ],
        tabs: [],
        prompts: [],
        downloads: [],
        downloadsFolder: 'C:\\Users\\<user>\\Downloads',
        settings,
        managed: { blockExternal: false, externalToolsOff: false },
        managedUnknown: false,
      }),
    open: async (identity, address) => {
      log(`open ${identity.kind} ${address}`);
      return ok(info(next++, { identity, url: `https://${address}/` }));
    },
    openFile: async (root, path) => {
      log(`file ${root} ${path}`);
      return ok(
        info(next++, {
          identity: { kind: 'localPages' },
          local: true,
          url: 'https://aa.monolith.test/x.html',
        }),
      );
    },
    close: async (tab) => (log(`close ${tab}`), ok(null)),
    navigate: async (tab, address) => (log(`navigate ${tab} ${address}`), ok(null)),
    history: async (tab, action) => (log(`${action} ${tab}`), ok(null)),
    answer: async (tab, prompt, answer) => (log(`answer ${tab} ${prompt} ${answer.kind}`), ok(null)),
    suspend: async (tab, on) => (log(`suspend ${tab} ${on}`), ok(null)),
    localWeb: async (tab, hosts) => {
      log(`web ${tab} ${hosts.join(',')}`);
      const identity: Identity = hosts.length ? { kind: 'localWeb', id: 1 } : { kind: 'localPages' };
      return ok(info(next++, { identity, local: true, web: hosts, url: 'https://aa.monolith.test/x.html' }));
    },
    setSettings: async (value) => {
      settings = value;
      return ok(null);
    },
    setPrefs: async (_identity, value) => {
      Object.assign(prefs, value);
      return ok(null);
    },
    listen: (on) => {
      emit = (events) => on(events, 0);
      return () => {};
    },
    ...over,
  };
  useBrowserPort(port);
  return { calls, emit: (...events: EngineEvent[]) => emit(events), settings: () => settings, prefs };
}

const CAPABILITIES = {
  tabs: true,
  identities: true,
  inPrivate: true,
  localPages: true,
  capture: true,
  endsWithApp: true,
  prompts: true,
  downloads: true,
  localWeb: true,
  icons: true,
  devTools: true,
  doNotTrack: true,
  smartScreen: true,
  runtimeServices: true,
  trustedInput: false,
  axTree: false,
  networkLog: false,
  responseBodies: false,
  isolatedWorld: false,
};

/** The app's facts a layout is restored from. */
const APP = { sessions: [], projects: [{ id: 'p1', name: 'app', path: 'C:\\src\\app', missing: false }] };

function make(accountId: string | null = null) {
  const stored = new Map<string, string>();
  const layout = new LayoutStore({
    storage: {
      getItem: (k) => stored.get(k) ?? null,
      setItem: (k, v) => void stored.set(k, v),
    },
  });
  layout.restore(APP);
  const links: string[] = [];
  const keys: KeyboardEventInit[] = [];
  const notices: (string | null)[] = [];
  const store = new BrowserStore({
    layout,
    rootOf: async () => ({ id: 'root1' }),
    askLink: (url) => void links.push(url),
    notify: (_kind, code) => void notices.push(code),
    account: () => accountId,
    key: (init) => void keys.push(init),
    focusLeft: () => {},
  });
  layout.onRemoved = (tabs) => store.removed(tabs);
  const tabs = () => layout.tabs.filter((t) => t.kind === 'browser');
  return { layout, store, links, keys, notices, stored, tabs };
}

const file: TabRef['target'] = {
  scope: { kind: 'project', id: 'p1' },
  base: 'C:\\src\\app',
  path: 'docs/x.html',
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  useBrowserPort(notConnectedBrowser);
});

describe('browser tabs (W4-08b)', () => {
  it('starts nothing before the user goes somewhere', async () => {
    const e = engine();
    const { store, tabs } = make();
    const id = store.newTab();
    await tick();
    expect(tabs().map((t) => t.id)).toEqual([id]);
    expect(e.calls).toEqual([]);
    await store.go(id, '   ');
    expect(e.calls).toEqual([]);
    await store.go(id, 'example.org');
    expect(e.calls).toEqual(['open clean example.org']);
    expect(store.page(id)).toMatchObject({ tab: 1, busy: false, error: null });
    // Then it navigates the same page.
    await store.go(id, 'other.example');
    expect(e.calls.at(-1)).toBe('navigate 1 other.example');
    await store.history(id, 'back');
    expect(e.calls.at(-1)).toBe('back 1');
  });

  it('browses as the account of the chat in view, or clean, and as what the user picks', async () => {
    const e = engine();
    const a = make('work');
    const id = a.store.newTab();
    await tick();
    expect(a.store.page(id)?.identity).toEqual(account);
    await a.store.setIdentity(id, clean);
    await a.store.go(id, 'example.org');
    expect(e.calls).toEqual(['open clean example.org']);
    // Another identity for an open page: the page opens again as that one, the old one closes.
    e.emit({ kind: 'tab', tab: info(1, { url: 'https://example.org/a' }) });
    await a.store.setIdentity(id, account);
    expect(e.calls.slice(1)).toEqual(['close 1', 'open account https://example.org/a']);
    expect(a.store.page(id)).toMatchObject({ tab: 2, identity: account });
    e.emit({ kind: 'closed', tab: 1, reason: 'host' });
    expect(a.store.page(id)).toMatchObject({ tab: 2, ended: null });
    // An account the core does not list is not browsed as.
    const b = make('gone');
    const other = b.store.newTab();
    await tick();
    expect(b.store.page(other)?.identity).toEqual(clean);
  });

  it('asks about SmartScreen before the first page of the web, once', async () => {
    const e = engine();
    const { store } = make();
    await store.ensure();
    await store.setSettings({ smartScreenAsked: false });
    const id = store.newTab('example.org');
    await tick();
    expect(store.page(id)?.waiting).toBe('example.org');
    expect(e.calls).toEqual([]);
    await store.answerSmartScreen(false);
    await tick();
    expect(e.settings()).toMatchObject({ smartScreen: false, smartScreenAsked: true });
    expect(e.calls).toEqual(['open clean example.org']);
    const second = store.newTab('b.example');
    await tick();
    expect(store.page(second)?.waiting).toBeNull();
    expect(e.calls).toEqual(['open clean example.org', 'open clean b.example']);
  });

  it('keeps addresses and titles out of the layout storage', async () => {
    engine();
    const { store, stored, layout, tabs } = make();
    const id = store.newTab('secret.example');
    await tick();
    store.openFile(file, 'x.html');
    layout.activate(id);
    layout.close(id);
    layout.reopen();
    await tick();
    expect(tabs()).toHaveLength(2);
    layout.flush();
    const text = [...stored.values()].join('\n');
    expect(text).not.toContain('secret');
    expect(text).not.toContain(id);
    // The file's tab is a file's: kept, and opened again from its folder.
    expect(text).toContain('docs/x.html');
    const again = new LayoutStore({
      storage: { getItem: (k) => stored.get(k) ?? null, setItem: () => {} },
    });
    again.restore(APP);
    expect(again.tabs.map((t) => t.kind)).toEqual(['new', 'browser']);
    expect(again.tabs[1]?.target?.path).toBe('docs/x.html');
  });

  it('ends a page with its tab, and reopens it from this run only', async () => {
    const e = engine();
    const { store, layout, tabs } = make();
    const id = store.newTab('example.org');
    await tick();
    e.emit({ kind: 'tab', tab: info(1, { url: 'https://example.org/deep' }) });
    layout.close(id);
    expect(store.page(id)).toBeUndefined();
    expect(e.calls.at(-1)).toBe('close 1');
    layout.reopen();
    const ref = tabs()[0] as TabRef;
    store.show(ref);
    await tick();
    expect(e.calls.at(-1)).toBe('open clean https://example.org/deep');
  });

  it('closes a page that finished opening after its tab was closed', async () => {
    let finish: () => void = () => {};
    const e = engine({
      open: () =>
        new Promise((done) => {
          finish = () => done({ status: 'ok', data: info(7) });
        }),
    });
    const { store, layout } = make();
    const id = store.newTab('slow.example');
    await tick();
    expect(store.page(id)?.busy).toBe(true);
    layout.close(id);
    finish();
    await tick();
    expect(e.calls).toEqual(['close 7']);
  });

  it('opens the windows a page opened for the user as tabs of the same identity', async () => {
    const e = engine();
    const { store, tabs, layout } = make();
    const id = store.newTab('example.org', account);
    await tick();
    e.emit({ kind: 'tab', tab: info(9, { opener: 1, identity: account, url: 'https://id.example/' }) });
    expect(tabs()).toHaveLength(2);
    const popup = tabs().find((t) => t.id !== id) as TabRef;
    expect(store.page(popup.id)).toMatchObject({ tab: 9, identity: account });
    expect(layout.active.id).toBe(popup.id);
    // A window nobody here opened is not shown.
    e.emit({ kind: 'tab', tab: info(10, { opener: 99 }) });
    expect(tabs()).toHaveLength(2);
    // It closes itself: its tab goes.
    e.emit({ kind: 'closed', tab: 9, reason: 'page' });
    expect(tabs().map((t) => t.id)).toEqual([id]);
  });

  it('says what happened to a page that ended, and opens it again only on a click', async () => {
    const e = engine();
    const { store, tabs } = make();
    const id = store.newTab('example.org');
    await tick();
    e.emit({ kind: 'closed', tab: 1, reason: 'browserEnded' });
    expect(store.page(id)).toMatchObject({ tab: null, ended: 'browserEnded' });
    expect(tabs()).toHaveLength(1);
    expect(e.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(10 * SUSPEND_AFTER);
    expect(e.calls).toHaveLength(1);
    store.reopen(id);
    await tick();
    expect(e.calls).toHaveLength(2);
    expect(store.page(id)).toMatchObject({ tab: 2, ended: null });
  });

  it('shows a refused start and a refused address, and never another account (C5)', async () => {
    const guard = { kind: 'refused' as const, code: 'browserGuard', message: 'MONOLITH_DEV_CDP is on' };
    const refused = engine({ open: async () => ({ status: 'error', error: guard }) });
    const { store } = make('work');
    const id = store.newTab('example.org');
    await tick();
    expect(store.page(id)).toMatchObject({ tab: null, error: guard, identity: account });
    expect(refused.calls).toEqual([]);
    const vendor = { kind: 'refused' as const, code: 'blockedVendor', message: 'x' };
    engine({ navigate: async () => ({ status: 'error', error: vendor }) });
    const b = make();
    const page = b.store.newTab('example.org');
    await tick();
    await b.store.go(page, 'claude.ai');
    expect(b.store.page(page)).toMatchObject({ tab: 1, note: vendor, error: null });
    b.store.dismissNote(page);
    expect(b.store.page(page)?.note).toBeNull();
  });
});

describe('local pages', () => {
  it('open from a file, one tab per file, offline', async () => {
    const e = engine();
    const { store, tabs } = make();
    const id = store.openFile(file, 'x.html');
    store.show(tabs()[0] as TabRef);
    await tick();
    expect(e.calls).toEqual(['file root1 docs/x.html']);
    expect(store.page(id)?.info?.web).toEqual([]);
    expect(store.openFile(file, 'x.html')).toBe(id);
    await tick();
    expect(tabs()).toHaveLength(1);
    expect(e.calls).toHaveLength(1);
    // An address typed there opens beside it: the page stays a local page.
    await store.go(id, 'example.org');
    await tick();
    expect(e.calls.at(-1)).toBe('open clean example.org');
    expect(tabs()).toHaveLength(2);
    expect(store.page(id)?.tab).toBe(1);
  });

  it('load from the web only the hosts they asked for, on a click, and go offline again', async () => {
    const e = engine();
    const { store, tabs } = make();
    const id = store.openFile(file, 'x.html');
    store.show(tabs()[0] as TabRef);
    await tick();
    for (const host of ['cdn.example', '127.0.0.1'])
      e.emit({ kind: 'refused', tab: 1, what: 'request', reason: 'offline', host });
    const page = store.page(id);
    expect(page && store.wanted(page)).toEqual(['cdn.example']);
    await vi.advanceTimersByTimeAsync(10 * SUSPEND_AFTER);
    expect(e.calls.filter((c) => c.startsWith('web'))).toEqual([]);
    await store.loadFromWeb(id, ['cdn.example']);
    e.emit({ kind: 'closed', tab: 1, reason: 'host' });
    expect(store.page(id)).toMatchObject({ tab: 2, ended: null, identity: { kind: 'localWeb', id: 1 } });
    await store.loadFromWeb(id, []);
    expect(e.calls.filter((c) => c.startsWith('web'))).toEqual(['web 1 cdn.example', 'web 2 ']);
    expect(store.page(id)?.info?.web).toEqual([]);
  });

  it('keep their page when the web is refused', async () => {
    const refused = { kind: 'refused' as const, code: 'blockedManaged', message: 'x' };
    engine({ localWeb: async () => ({ status: 'error', error: refused }) });
    const { store, tabs } = make();
    const id = store.openFile(file, 'x.html');
    store.show(tabs()[0] as TabRef);
    await tick();
    await store.loadFromWeb(id, ['cdn.example']);
    expect(store.page(id)).toMatchObject({ tab: 1, note: refused, error: null, busy: false });
  });

  it('hand a followed link to the link dialog and open nothing', async () => {
    const e = engine();
    const { store, links, tabs } = make();
    store.openFile(file, 'x.html');
    store.show(tabs()[0] as TabRef);
    await tick();
    e.emit({ kind: 'link', tab: 1, url: 'https://example.com/a?b' });
    expect(links).toEqual(['https://example.com/a?b']);
    expect(e.calls).toEqual(['file root1 docs/x.html']);
  });
});

describe('what pages ask', () => {
  const prompt = (id: number, tab: number) => ({
    id,
    tab,
    ask: { kind: 'feature' as const, feature: 'camera' as const, origin: 'https://example.org' },
  });

  it('waits for the user and is answered once', async () => {
    const e = engine();
    const { store } = make();
    const id = store.newTab('example.org');
    await tick();
    e.emit({ kind: 'prompt', prompt: prompt(5, 1) }, { kind: 'prompt', prompt: prompt(6, 2) });
    const page = store.page(id);
    expect(page && store.asked(page).map((p) => p.id)).toEqual([5]);
    await vi.advanceTimersByTimeAsync(10 * SUSPEND_AFTER);
    expect(e.calls.filter((c) => c.startsWith('answer'))).toEqual([]);
    await store.answer(prompt(5, 1), { kind: 'refuse' });
    expect(e.calls.at(-1)).toBe('answer 1 5 refuse');
    expect(page && store.asked(page)).toEqual([]);
    // The page was left: the question goes.
    e.emit({ kind: 'prompt', prompt: prompt(7, 1) }, { kind: 'promptGone', tab: 1, prompt: 7 });
    expect(page && store.asked(page)).toEqual([]);
  });

  it('asks about cookies once per account, after a page, and keeps none by itself', async () => {
    const e = engine();
    const { store } = make('work');
    const id = store.newTab('example.org');
    await tick();
    const page = store.page(id);
    if (!page) throw new Error('no page');
    e.emit({ kind: 'tab', tab: info(1, { identity: account, loading: true }) });
    expect(store.askKeep(page)).toBe(false);
    e.emit({ kind: 'tab', tab: info(1, { identity: account }) });
    expect(store.askKeep(page)).toBe(true);
    expect(e.prefs).toEqual({ keepData: false, keepAsked: false });
    await store.setKeep(account, false);
    expect(e.prefs).toEqual({ keepData: false, keepAsked: true });
    expect(store.askKeep(page)).toBe(false);
    // Never for the clean identity or a local page.
    const other = store.newTab('example.org', clean);
    await tick();
    const otherPage = store.page(other);
    expect(otherPage && store.askKeep(otherPage)).toBe(false);
  });

  it('follows downloads and puts finished ones away', async () => {
    const e = engine();
    const { store } = make();
    store.newTab('example.org');
    await tick();
    const d = { id: 3, tab: 1, fileName: 'a.zip', received: 1, total: 2 };
    e.emit({ kind: 'download', download: { ...d, state: 'running' } });
    e.emit({ kind: 'download', download: { ...d, received: 2, state: 'done' } });
    expect(store.shownDownloads).toEqual([{ ...d, received: 2, state: 'done' }]);
    store.dismissDownload(3);
    expect(store.shownDownloads).toEqual([]);
  });
});

describe('hidden tabs', () => {
  it('are paused after a while, the shown one never, and wake when shown', async () => {
    const e = engine();
    const { store } = make();
    store.newTab('a.example');
    await tick();
    store.newTab('b.example');
    await tick();
    store.shown(2);
    await vi.advanceTimersByTimeAsync(SUSPEND_AFTER - 1);
    expect(e.calls.filter((c) => c.startsWith('suspend'))).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(e.calls.filter((c) => c.startsWith('suspend'))).toEqual(['suspend 1 true']);
    store.shown(1);
    store.shown(null);
    await vi.advanceTimersByTimeAsync(SUSPEND_AFTER);
    expect(e.calls.filter((c) => c.startsWith('suspend')).sort()).toEqual([
      'suspend 1 true',
      'suspend 1 true',
      'suspend 2 true',
    ]);
  });

  it('a chord pressed in a page reaches the app as its key', async () => {
    const e = engine();
    const { store, keys } = make();
    store.newTab('a.example');
    await tick();
    e.emit({ kind: 'accelerator', tab: 1, chord: { ctrl: true, shift: false, alt: false, key: 0x4b } });
    expect(keys).toEqual([{ ctrlKey: true, shiftKey: false, altKey: false, code: 'KeyK', key: 'k' }]);
  });
});

describe('the pane offers no account on an error (C5) and no engine by name (ADR 0019)', () => {
  const read = (name: string) =>
    readFileSync(new URL(`../components/browser/${name}`, import.meta.url), 'utf8').replace(
      /<!--.*?-->/gsu,
      '',
    );

  it('the error view and the strips know no account actions', () => {
    const state = read('PageState.svelte');
    for (const word of ['setIdentity', 'IdentityChip', 'accounts', 'identities'])
      expect(state, word).not.toContain(word);
    const strips = read('BrowserStrips.svelte');
    expect(strips).not.toContain('setIdentity');
    expect(strips).not.toContain('addAccount');
  });

  it('no component reaches past the port', () => {
    for (const name of [
      'BrowserBar',
      'BrowserStrips',
      'BrowserTabView',
      'PageState',
      'IdentityChip',
      'LocalWebChip',
    ]) {
      const text = read(`${name}.svelte`);
      expect(text, name).not.toMatch(/webview2|@tauri-apps|commands\./iu);
    }
  });
});
