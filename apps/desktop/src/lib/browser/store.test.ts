import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TabRef } from '$lib/layout/strip';
import { LayoutStore } from '$lib/stores/layout.svelte';
import { identityKey, type EngineEvent, type Identity, type TabInfo } from './model';
import {
  browserPort,
  notConnectedBrowser,
  useBrowserPort,
  type BrowserPort,
  type BrowserProfile,
  type BrowserResult,
  type BrowserSettings,
} from './port';
import { BrowserStore, FIND_AFTER, SUSPEND_AFTER, type Page } from './store.svelte';

const work: Identity = { kind: 'profile', id: 'work' };
const home: Identity = { kind: 'profile', id: 'home' };
const incognito: Identity = { kind: 'private' };
const WORK: BrowserProfile = {
  id: 'work',
  label: 'Work',
  color: '#2f6fd0',
  glyph: 'initial',
  emoji: null,
  letters: null,
  keepData: false,
};
const HOME: BrowserProfile = {
  id: 'home',
  label: 'Personal',
  color: '#8457c9',
  glyph: 'initial',
  emoji: null,
  letters: null,
  keepData: false,
};
const turns = async (n: number) => {
  for (let i = 0; i < n; i++) await Promise.resolve();
};
const tick = () => turns(60);

function info(id: number, more: Partial<TabInfo> = {}): TabInfo {
  return {
    id,
    identity: incognito,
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
    zoom: 100,
    ready: true,
    document: 1,
    ...more,
  };
}

/** The core's list of profiles, and the projects' choices; by default no profile. */
interface Known {
  /** null: not known. */
  profiles?: readonly BrowserProfile[] | null;
  /** Of the project in view. */
  ofProject?: string;
  choices?: Record<string, string>;
  /** Until it is read. */
  load?: () => Promise<void>;
  root?: () => Promise<{ id: string } | null>;
  /** The project in view, if not the layout's. */
  inView?: () => string;
}
let core: Known = {};

const failed = (code: string) => ({
  status: 'error' as const,
  error: { kind: 'refused' as const, code, message: 'x' },
});

/** An engine that answers and writes down what it was asked. */
function engine(over: Partial<BrowserPort> = {}) {
  let next = 1;
  let emit: (events: EngineEvent[]) => void = () => {};
  const calls: string[] = [];
  const closed = new Set<number>();
  /** As the real one: a tab opens blank, loads, and is at its address when the site has answered. */
  const arrives = (at: TabInfo): TabInfo => {
    const blank = { ...at, url: 'about:blank', title: '', ready: false, document: 0 };
    const states = [{ ...blank, loading: true }, { ...at, loading: true }, at];
    void turns(12).then(() => {
      for (const tab of states) if (!closed.has(at.id)) emit([{ kind: 'tab', tab }]);
    });
    return blank;
  };
  const log = (name: string) => (calls.push(name), undefined);
  let settings: BrowserSettings = { smartScreen: false, componentUpdates: true, search: 'ask' };
  /** Every window that listens. */
  const windows: (() => void)[] = [];
  const changed = () => windows.forEach((on) => on());
  /** What the core does on a click, and tells every window. */
  const store = (profiles: readonly BrowserProfile[]) => {
    core.profiles = profiles;
    changed();
    return { status: 'ok' as const, data: null };
  };
  const ok = <T>(data: T) => ({ status: 'ok' as const, data });
  const port: BrowserPort = {
    ...notConnectedBrowser,
    available: true,
    status: async () => {
      try {
        await core.load?.();
      } catch {
        return failed('browserFailed');
      }
      const { profiles = [] } = core;
      return ok({
        capabilities: { ...CAPABILITIES },
        refusals: [],
        profiles: profiles && [...profiles],
        tabs: [],
        prompts: [],
        downloads: [],
        downloadsFolder: 'C:\\Users\\<user>\\Downloads',
        settings,
        stale: settings.smartScreen,
        managed: { blockExternal: false, externalToolsOff: false },
        managedUnknown: false,
      });
    },
    open: async (identity, address) => {
      log(`open ${identity.kind === 'profile' ? identity.id : identity.kind} ${address}`);
      const url = address?.includes('://') ? address : `https://${address?.trim()}/`;
      return ok(arrives(info(next++, { identity, url })));
    },
    openFile: async (root, path) => {
      log(`file ${root} ${path}`);
      const url = 'https://aa.monolith.test/x.html';
      return ok(arrives(info(next++, { identity: { kind: 'localPages' }, local: true, url })));
    },
    close: async (tab) => (closed.add(tab), log(`close ${tab}`), ok(null)),
    navigate: async (tab, address) => (log(`navigate ${tab} ${address}`), ok(null)),
    history: async (tab, action) => (log(`${action} ${tab}`), ok(null)),
    answer: async (tab, prompt, answer) => (log(`answer ${tab} ${prompt} ${answer.kind}`), ok(null)),
    suspend: async (tab, on) => (log(`suspend ${tab} ${on}`), ok(null)),
    find: async (tab, request) => {
      log(`find ${tab} ${request.kind}${request.kind === 'start' ? ` ${request.text}` : ''}`);
      return ok(null);
    },
    zoom: async (tab, percent) => (log(`zoom ${tab} ${percent}`), ok(percent)),
    localWeb: async (tab, hosts) => {
      log(`web ${tab} ${hosts.join(',')}`);
      const identity: Identity = hosts.length ? { kind: 'localWeb', id: 1 } : { kind: 'localPages' };
      const url = 'https://aa.monolith.test/x.html';
      return ok(arrives(info(next++, { identity, local: true, web: hosts, url })));
    },
    setSettings: async (value) => {
      settings = value;
      return ok(null);
    },
    clearData: async (identity) => {
      log(`clear ${identityKey(identity)}`);
      return ok(null);
    },
    createProfile: async (label, color, sign) => {
      const profile = { id: label.toLowerCase(), label, color, ...sign, keepData: false };
      store([...(core.profiles ?? []), profile]);
      return ok(profile);
    },
    updateProfile: async (id, change) =>
      store(
        (core.profiles ?? []).map((p) =>
          p.id === id
            ? {
                ...p,
                label: change.label ?? p.label,
                color: change.color ?? p.color,
                glyph: change.glyph ?? p.glyph,
                emoji: change.glyph == null ? p.emoji : (change.emoji ?? null),
                letters: change.glyph == null ? p.letters : (change.letters ?? null),
                keepData: change.keepData ?? p.keepData,
              }
            : p,
        ),
      ),
    reorderProfiles: async (ids) =>
      store([...(core.profiles ?? [])].sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id))),
    removeProfile: async (id) => {
      core.choices = Object.fromEntries(Object.entries(core.choices ?? {}).filter(([, p]) => p !== id));
      return store((core.profiles ?? []).filter((p) => p.id !== id));
    },
    projectProfiles: async () =>
      ok(
        Object.entries({ ...core.choices, ...(core.ofProject ? { p1: core.ofProject } : {}) }).map(
          ([project, profile]) => ({ project, profile }),
        ),
      ),
    setProjectProfile: async (project, profile) => {
      const rest = Object.entries(core.choices ?? {}).filter(([p]) => p !== project);
      core.choices = Object.fromEntries(profile === null ? rest : [...rest, [project, profile]]);
      changed();
      return ok(null);
    },
    listenProfiles: (on) => {
      windows.push(on);
      return () => {};
    },
    listen: (on) => {
      emit = (events) => on(events, 0);
      return () => {};
    },
    ...over,
  };
  useBrowserPort(port);
  return {
    calls,
    emit: (...events: EngineEvent[]) => emit(events),
    settings: () => settings,
    /** The core's list is another, and every window hears of it. */
    now: async (profiles: readonly BrowserProfile[]) => {
      store(profiles);
      await tick();
    },
  };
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
  devTools: true,
  smartScreen: true,
  runtimeServices: true,
  find: true,
  zoom: true,
  cutouts: true,
  contextMenu: true,
  localServers: true,
  trustedInput: false,
  axTree: false,
  networkLog: false,
  responseBodies: false,
  isolatedWorld: false,
};

/** The app's facts a layout is restored from. */
const APP = { sessions: [], projects: [{ id: 'p1', name: 'app', path: 'C:\\src\\app', missing: false }] };

/** A window, and what the core has. */
function make(known: Known = {}) {
  core = known;
  return another(known);
}

/** Another window, over the same core. */
function another(known: Known = core) {
  const stored = new Map<string, string>();
  const layout = new LayoutStore({
    storage: {
      getItem: (k) => stored.get(k) ?? null,
      setItem: (k, v) => void stored.set(k, v),
    },
    // The project in view.
    composerProject: () => 'p1',
  });
  layout.restore(APP);
  const links: string[] = [];
  const keys: KeyboardEventInit[] = [];
  const notices: (string | null)[] = [];
  const focused = { count: 0 };
  const store = new BrowserStore({
    layout,
    rootOf: known.root ?? (async () => ({ id: 'root1' })),
    askLink: (url) => void links.push(url),
    failed: (code) => void notices.push(code),
    project: () => known.inView?.() ?? layout.projectId,
    key: (init) => void keys.push(init),
    focusLeft: () => {},
    pageFocused: () => void focused.count++,
  });
  layout.onRemoved = (tabs) => store.removed(tabs);
  const tabs = () => layout.tabs.filter((t) => t.kind === 'browser');
  return { layout, store, links, keys, notices, stored, tabs, focused };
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

describe('browser tabs', () => {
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
    expect(e.calls).toEqual(['open private example.org']);
    expect(store.page(id)).toMatchObject({ tab: 1, busy: false, error: null });
    // Then it navigates the same page.
    await store.go(id, 'other.example');
    expect(e.calls.at(-1)).toBe('navigate 1 other.example');
    await store.history(id, 'back');
    expect(e.calls.at(-1)).toBe('back 1');
  });

  it('uses the sign-ins the user picks; another pick opens the page again', async () => {
    const e = engine();
    const a = make({ profiles: [HOME, WORK], ofProject: 'work' });
    const id = a.store.newTab();
    await tick();
    expect(a.store.page(id)?.identity).toEqual(work);
    await a.store.setIdentity(id, incognito);
    await a.store.go(id, 'example.org');
    expect(e.calls).toEqual(['open private example.org']);
    // Another identity for an open page: the page opens again as that one, the old one closes.
    e.emit({ kind: 'tab', tab: info(1, { url: 'https://example.org/a' }) });
    await a.store.setIdentity(id, work);
    expect(e.calls.slice(1)).toEqual(['close 1', 'open work https://example.org/a']);
    expect(a.store.page(id)).toMatchObject({ tab: 2, identity: work });
    e.emit({ kind: 'closed', tab: 1, reason: 'host' });
    expect(a.store.page(id)).toMatchObject({ tab: 2, ended: null });
    // The same again is no pick.
    await a.store.setIdentity(id, work);
    expect(e.calls).toHaveLength(3);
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
    expect(e.calls.at(-1)).toBe('open private https://example.org/deep');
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
    const { store, tabs, layout } = make({ profiles: [HOME, WORK], ofProject: 'home' });
    const id = store.newTab('example.org', work);
    await tick();
    e.emit({ kind: 'tab', tab: info(9, { opener: 1, identity: work, url: 'https://id.example/' }) });
    expect(tabs()).toHaveLength(2);
    const popup = tabs().find((t) => t.id !== id) as TabRef;
    expect(store.page(popup.id)).toMatchObject({ tab: 9, identity: work });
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

  it('shows a refused start and a refused address, and never another identity', async () => {
    const guard = { kind: 'refused' as const, code: 'browserGuard', message: 'MONOLITH_DEV_CDP is on' };
    const refused = engine({ open: async () => ({ status: 'error', error: guard }) });
    const { store } = make({ profiles: [HOME, WORK], ofProject: 'work' });
    const id = store.newTab('example.org');
    await tick();
    expect(store.page(id)).toMatchObject({ tab: null, error: guard, identity: work });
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

describe('whose sign-ins a new tab uses', () => {
  const both = [HOME, WORK];
  const of = async (known: Known, open: (s: BrowserStore) => string = (s) => s.newTab()) => {
    engine();
    const { store } = make(known);
    const id = open(store);
    await tick();
    return store.page(id)?.identity;
  };

  it('are the project profile, else the one used last, else the first, else none', async () => {
    expect(await of({ profiles: both, ofProject: 'work' })).toEqual(work);
    expect(await of({ profiles: both })).toEqual(home);
    expect(await of({})).toEqual(incognito);
    expect(await of({ profiles: null })).toEqual(incognito);
    // Another project's says nothing, and one that is not listed is none.
    expect(await of({ profiles: both, choices: { p2: 'work' } })).toEqual(home);
    expect(await of({ profiles: both, ofProject: 'gone' })).toEqual(home);

    const e = engine();
    const { store } = make({ profiles: both });
    const first = store.newTab('a.example', work);
    await tick();
    expect(store.page(first)?.identity).toEqual(work);
    expect(store.defaultIdentity()).toEqual(work);
    // Private is one that can be used last, too, and a pick counts before any page.
    const second = store.newTab();
    await tick();
    await store.setIdentity(second, incognito);
    expect(store.defaultIdentity()).toEqual(incognito);
    await store.setIdentity(second, work);
    // Its profile was removed: the next that fits.
    await e.now([HOME]);
    expect(store.defaultIdentity()).toEqual(home);
    await e.now([]);
    expect(store.defaultIdentity()).toEqual(incognito);
    // A page of a file says nothing about sign-ins.
    await e.now(both);
    store.openFile(file, 'x.html');
    await tick();
    expect(store.defaultIdentity()).toEqual(work);
    expect(e.calls.filter((c) => c.startsWith('open'))).toEqual(['open work a.example']);
  });

  it('are, for a link, those of the project it is of, whatever its host', async () => {
    const link = 'https://git.example.com:8443/pulls/7';
    const known = (): Known => ({ profiles: both, ofProject: 'home', choices: { p2: 'work' } });
    expect(await of(known(), (s) => s.open(link))).toEqual(home);
    expect(await of(known(), (s) => s.open(link, { project: 'p2' }))).toEqual(work);
    // A project without one of its own: the one used last, else the first.
    expect(await of(known(), (s) => s.open(link, { project: 'p3' }))).toEqual(home);
    const e = engine();
    const { store } = make({ profiles: both });
    store.newTab('a.example', work);
    await tick();
    store.open(link, { project: 'p3' });
    await tick();
    expect(e.calls).toEqual(['open work a.example', `open work ${link}`]);
  });

  it('are those of the project the tab was opened in', async () => {
    const e = engine();
    let loaded: () => void = () => {};
    const load = () => new Promise<void>((done) => (loaded = done));
    let inView = 'p1';
    const choices = { p1: 'work', p2: 'home' };
    const { store } = make({ profiles: both, choices, load, inView: () => inView });
    const id = store.newTab('example.org');
    await tick();
    // Another project is in view when the profiles are known.
    inView = 'p2';
    loaded();
    await tick();
    expect(store.page(id)?.identity).toEqual(work);
    expect(e.calls).toEqual(['open work example.org']);
  });

  it('wait for the profiles, and open without them when they cannot be read', async () => {
    const e = engine();
    const a = make({ profiles: both, ofProject: 'work', load: () => Promise.resolve() });
    const id = a.store.newTab('example.org');
    expect(a.store.page(id)?.identity).toEqual(incognito);
    await tick();
    expect(a.store.page(id)?.identity).toEqual(work);
    expect(e.calls).toEqual(['open work example.org']);
    const b = make({ load: () => Promise.reject(new Error('not now')) });
    b.store.newTab('example.org');
    await tick();
    expect(e.calls.at(-1)).toBe('open private example.org');
  });

  it('are known before a typed address opens', async () => {
    const e = engine();
    let loaded: () => void = () => {};
    const load = () => new Promise<void>((done) => (loaded = done));
    const { store } = make({ profiles: both, ofProject: 'work', load });
    const id = store.newTab();
    const typed = store.go(id, 'example.org');
    const again = store.go(id, 'other.example');
    await tick();
    expect(e.calls).toEqual([]);
    loaded();
    await Promise.all([typed, again]);
    // One page opens, where the user wanted to go last.
    expect(e.calls).toEqual(['open work other.example']);
  });

  it('are what the user picked meanwhile', async () => {
    const e = engine();
    let loaded: () => void = () => {};
    const load = () => new Promise<void>((done) => (loaded = done));
    const { store } = make({ profiles: both, ofProject: 'work', load });
    const id = store.newTab('example.org');
    await tick();
    expect(e.calls).toEqual([]);
    await store.setIdentity(id, home);
    loaded();
    await tick();
    expect(e.calls).toEqual(['open home example.org']);
  });

  it('are offered in the order of the list, then Private; a removed profile is said to be gone', async () => {
    const e = engine();
    const { store } = make({ profiles: both });
    await store.ensure();
    expect(store.identities).toEqual([home, work, incognito]);
    expect(store.profileOf(work)).toEqual(WORK);
    expect(store.profileOf(incognito)).toBeUndefined();
    await e.now([WORK, HOME]);
    expect(store.identities).toEqual([work, home, incognito]);
    await e.now([HOME]);
    expect(store.identities).toEqual([home, incognito]);
    expect(store.profileOf(work)).toBeUndefined();
    // Not known, or not read yet: Private.
    const unknown = make({ profiles: null }).store;
    expect(unknown.identities).toEqual([incognito]);
    await unknown.ensure();
    expect([unknown.identities, unknown.profiles]).toEqual([[incognito], []]);
  });

  it('close with their profile, and a page of it opens as nothing else by itself', async () => {
    const gone = { kind: 'notFound' as const, code: 'profileGone', message: 'x' };
    const e = engine();
    const { store, tabs } = make({ profiles: both, ofProject: 'work' });
    const first = store.newTab('example.org');
    await tick();
    await e.now([HOME]);
    expect([store.page(first), tabs()]).toEqual([undefined, []]);
    expect(e.calls).toEqual(['open work example.org', 'close 1']);
    // Gone before this window heard of it: "Open again" is refused by the core, and the page keeps
    // its identity until the user picks one.
    await e.now(both);
    const id = store.newTab('example.org');
    await tick();
    core.profiles = [HOME];
    e.emit({ kind: 'closed', tab: 2, reason: 'host' });
    expect(store.page(id)).toMatchObject({ tab: null, ended: 'host', identity: work });
    const refused = engine({ open: async () => ({ status: 'error', error: gone }) });
    store.reopen(id);
    await tick();
    expect(store.page(id)).toMatchObject({ error: gone, identity: work });
    expect(refused.calls).toEqual([]);
    // The pick is the way out: the page opens at its address as that one.
    const again = engine();
    await store.setIdentity(id, home);
    expect(again.calls).toEqual(['open home https://example.org/']);
    expect(store.page(id)).toMatchObject({ tab: 1, error: null, ended: null, identity: home });
  });

  it('open a page that failed or ended again when the user picks another, and no blank tab', async () => {
    const e = engine();
    const { store } = make({ profiles: both, ofProject: 'work' });
    const id = store.newTab('example.org');
    await tick();
    e.emit({ kind: 'closed', tab: 1, reason: 'browserEnded' });
    expect(store.page(id)).toMatchObject({ tab: null, ended: 'browserEnded' });
    await store.setIdentity(id, home);
    expect(e.calls.slice(1)).toEqual(['open home https://example.org/']);
    expect(store.page(id)).toMatchObject({ tab: 2, ended: null });
    // It could not open: the next pick tries again, at what was entered.
    const error = { kind: 'refused' as const, code: 'browserFolderInUse', message: 'x' };
    engine({ open: async () => ({ status: 'error', error }) });
    const failed = store.newTab('docs.example.org/conpty', work);
    await tick();
    expect(store.page(failed)).toMatchObject({ tab: null, error, last: 'docs.example.org/conpty' });
    const retry = engine();
    await store.setIdentity(failed, incognito);
    expect(retry.calls).toEqual(['open private docs.example.org/conpty']);
    expect(store.page(failed)).toMatchObject({ error: null, identity: incognito });
    // A blank tab just has another identity.
    const blank = store.newTab(null, work);
    await tick();
    await store.setIdentity(blank, home);
    expect(retry.calls).toHaveLength(1);
    expect(store.page(blank)).toMatchObject({ tab: null, identity: home, busy: false, pending: null });
  });

  it('are the last that was picked, and an address entered meanwhile is where it goes', async () => {
    const ends: (() => void)[] = [];
    const closed = { status: 'ok' as const, data: null };
    const e = engine({ close: () => new Promise((done) => ends.push(() => done(closed))) });
    const { store } = make({ profiles: both, ofProject: 'work' });
    const id = store.newTab('example.org');
    await tick();
    // The page of the first pick is still closing when the second one comes.
    const first = store.setIdentity(id, home);
    const second = store.setIdentity(id, incognito);
    ends.splice(0).forEach((end) => end());
    await Promise.all([first, second]);
    expect(e.calls).toEqual(['open work example.org', 'open private https://example.org/']);
    expect(store.page(id)).toMatchObject({ tab: 2, identity: incognito, pending: null });
    // Or an address.
    const third = store.setIdentity(id, home);
    const typed = store.go(id, 'other.example');
    ends.splice(0).forEach((end) => end());
    await Promise.all([third, typed]);
    expect(e.calls.slice(2)).toEqual(['open home other.example']);
    expect(store.page(id)).toMatchObject({ tab: 3, identity: home, pending: null });
  });

  it('are the last that was picked while the page opens', async () => {
    const opens: ((answer: BrowserResult<TabInfo>) => void)[] = [];
    let next = 1;
    const e = engine({
      open: (identity, address) => {
        e.calls.push(`open ${identityKey(identity)} ${address}`);
        return new Promise((done) => opens.push(done));
      },
    });
    const open = async (identity: Identity, url: string) => {
      opens.shift()?.({ status: 'ok', data: info(next++, { identity, url }) });
      await tick();
    };
    const { store } = make({ profiles: both, ofProject: 'work' });
    const id = store.newTab('example.org');
    await tick();
    expect(e.calls).toEqual(['open profile:work example.org']);
    await store.setIdentity(id, home);
    await store.setIdentity(id, incognito);
    // Nothing opens beside it; the chip shows the pick.
    expect(e.calls).toHaveLength(1);
    expect(store.page(id)).toMatchObject({ busy: true, identity: incognito });
    await open(work, 'https://example.org/');
    expect(e.calls.slice(1)).toEqual(['close 1', 'open private example.org']);
    expect(store.page(id)).toMatchObject({ busy: true, tab: null, identity: incognito });
    // Its own events come late: they are no news of the page.
    e.emit({ kind: 'tab', tab: info(1, { identity: work }) });
    e.emit({ kind: 'closed', tab: 1, reason: 'host' });
    expect(store.page(id)).toMatchObject({ tab: null, ended: null });
    // Picked away and back, with an address entered meanwhile: one page, which goes there.
    await store.setIdentity(id, work);
    await store.go(id, 'other.example');
    await store.setIdentity(id, incognito);
    await open(incognito, 'https://example.org/');
    expect(e.calls.slice(3)).toEqual(['navigate 2 other.example']);
    expect(store.page(id)).toMatchObject({ busy: false, tab: 2, identity: incognito, ended: null });

    // Away and back alone: the page that opened is the one.
    const back = store.newTab('docs.example.org', work);
    await tick();
    await store.setIdentity(back, home);
    await store.setIdentity(back, work);
    const before = e.calls.length;
    await open(work, 'https://docs.example.org/');
    expect(e.calls).toHaveLength(before);
    expect(store.page(back)).toMatchObject({ busy: false, tab: 3, identity: work, pending: null });
    // It does not open as the first: it is tried as the one that was picked.
    const failed = store.newTab('docs.example.org', work);
    await tick();
    await store.setIdentity(failed, home);
    const error = { kind: 'refused' as const, code: 'browserFolderInUse', message: 'x' };
    opens.shift()?.({ status: 'error', error });
    await tick();
    expect(e.calls.at(-1)).toBe('open profile:home docs.example.org');
    await open(home, 'https://docs.example.org/');
    expect(store.page(failed)).toMatchObject({ tab: 4, error: null, identity: home });
    // Its tab is closed meanwhile: nothing opens as anything.
    const closed = store.newTab('x.example', work);
    await tick();
    const calls = e.calls.length;
    await store.setIdentity(closed, home);
    store.removed([{ id: closed, kind: 'browser', title: '', projectId: null }]);
    await open(work, 'https://x.example/');
    expect(e.calls.slice(calls)).toEqual(['close 5']);
  });
});

describe('what is entered in the address bar', () => {
  /** Profiles that are read when the test says so. */
  const later = () => {
    let loaded: () => void = () => {};
    const load = () => new Promise<void>((done) => (loaded = done));
    return { load, loaded: () => loaded() };
  };

  it('stays while the settings and the profiles are read, and then opens', async () => {
    const e = engine();
    const { load, loaded } = later();
    const { store } = make({ load });
    const id = store.newTab();
    const typed = store.go(id, ' localhost:3000/issues ');
    await tick();
    expect(store.page(id)).toMatchObject({ pending: ' localhost:3000/issues ', busy: false, last: null });
    // So does a link's address.
    const link = store.open('https://example.org/a');
    expect(store.page(link)?.pending).toBe('https://example.org/a');
    expect(e.calls).toEqual([]);
    loaded();
    await typed;
    await tick();
    expect(e.calls).toEqual(['open private  localhost:3000/issues ', 'open private https://example.org/a']);
    expect(store.page(id)).toMatchObject({ pending: null, tab: 1 });
    expect(store.page(link)).toMatchObject({ pending: null, tab: 2 });
  });

  it('is what was entered last, nothing after Esc, and nothing for a closed tab', async () => {
    const e = engine();
    const { load, loaded } = later();
    const { store, layout } = make({ load });
    const [a, b, c, d] = [
      store.newTab('a.example'),
      store.newTab('b.example'),
      store.newTab(),
      store.newTab(),
    ];
    const typed = [store.go(a, 'other.example'), store.go(c, 'c.example'), store.go(d, 'd.example')];
    store.drop(b);
    store.drop(c);
    layout.close(d);
    loaded();
    await Promise.all(typed);
    await tick();
    expect(e.calls).toEqual(['open private other.example']);
    for (const id of [b, c]) expect(store.page(id)).toMatchObject({ pending: null, tab: null, busy: false });
    // A tab that was closed before it opened opens there again.
    layout.reopen();
    store.show(layout.tabs.find((t) => t.id === d) as TabRef);
    await tick();
    expect(e.calls.at(-1)).toBe('open private d.example');
  });

  it('while a page opens is where it goes next', async () => {
    let finish: () => void = () => {};
    const e = engine({
      open: () =>
        new Promise((done) => {
          finish = () => done({ status: 'ok', data: info(7) });
        }),
    });
    const { store } = make();
    const id = store.newTab('slow.example');
    await tick();
    expect(store.page(id)).toMatchObject({ busy: true, pending: null, last: 'slow.example' });
    await store.go(id, 'a.example');
    await store.go(id, 'b.example');
    expect(store.page(id)).toMatchObject({ busy: true, pending: 'b.example', address: 'b.example' });
    finish();
    await tick();
    expect(e.calls).toEqual(['navigate 7 b.example']);
    expect(store.page(id)).toMatchObject({ busy: false, pending: null, tab: 7 });
  });
});

/** Until the first answer the engine says `about:blank`, loading (the live test in `windows/live.rs`). */
describe('a page that has not answered yet', () => {
  const SLOW = 'https://slow.example.org/report';
  const blank = (id: number, more: Partial<TabInfo> = {}) =>
    info(id, { url: 'about:blank', title: '', loading: true, ...more });
  /** An engine whose sites answer when the test says so. */
  const silent = () => {
    let next = 1;
    const e = engine({
      open: async (identity, address) => {
        e.calls.push(`open ${identityKey(identity)} ${address}`);
        return { status: 'ok', data: blank(next++, { identity, loading: false }) };
      },
    });
    const at = (id: number, more: Partial<TabInfo>) => e.emit({ kind: 'tab', tab: blank(id, more) });
    return { ...e, at };
  };
  const slow = async (address = SLOW) => {
    const e = silent();
    const made = make({ profiles: [HOME, WORK], ofProject: 'work' });
    const id = made.store.newTab(address);
    await tick();
    e.at(1, { identity: work });
    const page = made.store.page(id) as Page;
    expect(page).toMatchObject({ tab: 1, busy: false, pending: null });
    return { ...made, e, id, page };
  };

  it('is where it is going, and what is typed stays until it is there', async () => {
    const { store, e, id, page } = await slow();
    expect([page.address, store.title(id)]).toEqual([SLOW, 'slow.example.org']);
    page.draft = 'other';
    e.at(1, { identity: work, title: '', loading: false });
    e.at(1, { identity: work });
    expect([page.address, page.draft]).toEqual([SLOW, 'other']);
    e.at(1, { identity: work, url: `${SLOW}?page=1`, title: 'Report' });
    expect([page.address, page.draft, store.title(id)]).toEqual([`${SLOW}?page=1`, null, 'Report']);
    // As it was typed, too.
    const typed = await slow('slow.example.org:8080/report');
    expect([typed.page.address, typed.store.title(typed.id)]).toEqual([
      'slow.example.org:8080/report',
      'slow.example.org:8080',
    ]);
    // What was typed for a blank tab is no address.
    expect((await slow('about:blank')).page.address).toBe('');
  });

  it('opens again as the identity that is picked, and with its tab', async () => {
    const { store, e, id, page } = await slow();
    await store.setIdentity(id, home);
    await tick();
    expect(e.calls).toEqual([`open profile:work ${SLOW}`, 'close 1', `open profile:home ${SLOW}`]);
    expect(page).toMatchObject({ tab: 2, identity: home, address: SLOW, pending: null });
    // The old one's news comes late.
    e.at(1, { identity: work, url: SLOW });
    e.emit({ kind: 'closed', tab: 1, reason: 'host' });
    expect(page).toMatchObject({ tab: 2, identity: home, ended: null });
    // Its tab is closed and opened again.
    const b = await slow();
    b.layout.close(b.id);
    b.layout.reopen();
    b.store.show(b.tabs()[0] as TabRef);
    await tick();
    expect(b.e.calls).toEqual([`open profile:work ${SLOW}`, 'close 1', `open profile:work ${SLOW}`]);
    // Its browser ends, or its profile is removed.
    const c = await slow();
    c.e.emit({ kind: 'closed', tab: 1, reason: 'host' });
    expect(c.page).toMatchObject({ tab: null, ended: 'host', address: SLOW });
    await c.store.setIdentity(c.id, home);
    await tick();
    expect(c.e.calls.at(-1)).toBe(`open profile:home ${SLOW}`);
  });

  it('that was stopped or failed is loaded again at its address', async () => {
    const { store, e, id, page } = await slow();
    await store.history(id, 'stop');
    e.at(1, { identity: work, loading: false });
    expect(page.address).toBe(SLOW);
    await store.history(id, 'reload');
    e.at(1, { identity: work });
    e.at(1, { identity: work, loading: false, error: 'refused' });
    expect(page.address).toBe(SLOW);
    await store.history(id, 'reload');
    expect(e.calls.slice(1)).toEqual(['stop 1', `navigate 1 ${SLOW}`, `navigate 1 ${SLOW}`]);
    // Once there was a page, it is that one's reload.
    e.at(1, { identity: work, url: SLOW, loading: false });
    await store.history(id, 'reload');
    expect(e.calls.at(-1)).toBe('reload 1');
  });

  it('goes to the last address that was entered', async () => {
    const { store, e, id, page } = await slow();
    await store.go(id, 'second.example');
    expect(page.address).toBe('second.example');
    e.at(1, { identity: work });
    // It does not answer either.
    e.at(1, { identity: work, loading: false, error: 'timeout' });
    expect(page.address).toBe('second.example');
    await store.setIdentity(id, home);
    expect(e.calls.slice(1)).toEqual([
      'navigate 1 second.example',
      'close 1',
      'open profile:home second.example',
    ]);
  });

  it('is opened by a pick when another one is still there', async () => {
    const A = 'https://a.example/';
    const there = async () => {
      const made = await slow();
      made.e.at(1, { identity: work, url: A, loading: false });
      await made.store.go(made.id, 'b.example');
      // The bar shows the page that is there.
      expect(made.page.address).toBe(A);
      made.e.at(1, { identity: work, url: A });
      return made;
    };
    const opened = async (made: Awaited<ReturnType<typeof there>>) => {
      await made.store.setIdentity(made.id, home);
      await tick();
      return made.e.calls.at(-1);
    };
    expect(await opened(await there())).toBe('open profile:home b.example');
    // A title that changes meanwhile says nothing.
    const titled = await there();
    titled.e.at(1, { identity: work, url: A, title: 'A (2)' });
    expect(await opened(titled)).toBe('open profile:home b.example');
    // It ended, was stopped, or another way was taken: it stays.
    const over = await there();
    over.e.at(1, { identity: work, url: A, loading: false });
    expect(await opened(over)).toBe(`open profile:home ${A}`);
    for (const action of ['stop', 'back', 'reload'] as const) {
      const made = await there();
      await made.store.history(made.id, action);
      expect(await opened(made), action).toBe(`open profile:home ${A}`);
    }
    const moved = await there();
    moved.e.at(1, { identity: work, url: 'https://c.example/' });
    expect(await opened(moved)).toBe('open profile:home https://c.example/');
    // It was refused.
    const error = { kind: 'refused' as const, code: 'blockedVendor', message: 'x' };
    const refused = await slow();
    refused.e.at(1, { identity: work, url: A, loading: false });
    useBrowserPort({ ...browserPort(), navigate: async () => ({ status: 'error', error }) });
    await refused.store.go(refused.id, 'vendor.example');
    expect(refused.page).toMatchObject({ note: error, going: null });
    expect(await opened(refused)).toBe(`open profile:home ${A}`);
    // Its browser ended on the way, or its tab was closed: it opens where it was going.
    const ended = await there();
    ended.e.emit({ kind: 'closed', tab: 1, reason: 'browserEnded' });
    expect(ended.page).toMatchObject({ ended: 'browserEnded', last: 'b.example' });
    ended.store.reopen(ended.id);
    await tick();
    expect(ended.e.calls.at(-1)).toBe('open profile:work b.example');
    const closed = await there();
    closed.layout.close(closed.id);
    closed.layout.reopen();
    closed.store.show(closed.tabs()[0] as TabRef);
    await tick();
    expect(closed.e.calls.at(-1)).toBe('open profile:work b.example');
  });

  it('lends its address to no page: not to one that went blank, nor to a window of one', async () => {
    const { store, e, page, tabs, id } = await slow();
    e.at(1, { identity: work, url: SLOW, loading: false });
    // A page can write on a blank one it leads to, and on a blank window it opens.
    e.at(1, { identity: work, loading: false });
    expect(page.address).toBe('');
    await store.go(id, 'bank.example');
    e.at(1, { identity: work });
    expect(page.address).toBe('');
    e.at(9, { identity: work, opener: 1, loading: false });
    const popup = store.page(tabs().find((t) => t.id !== id)?.id ?? '') as Page;
    expect(popup).toMatchObject({ tab: 9, address: '' });
    await store.go(popup.id, 'bank.example');
    expect(popup.address).toBe('');
    // A pick opens what was entered.
    await store.setIdentity(popup.id, home);
    expect(e.calls.at(-1)).toBe('open profile:home bank.example');
    expect(popup.address).toBe('bank.example');
  });

  it('opened twice leaves nothing open that nobody shows', async () => {
    const opens: ((answer: BrowserResult<TabInfo>) => void)[] = [];
    const e = engine({
      open: (identity, address) => {
        e.calls.push(`open ${identityKey(identity)} ${address}`);
        return new Promise((done) => opens.push(done));
      },
    });
    const { store, layout, tabs } = make();
    const again = async () => {
      const id = store.newTab(SLOW);
      await tick();
      const first = store.page(id) as Page;
      layout.close(id);
      layout.reopen();
      store.show(tabs().find((t) => t.id === id) as TabRef);
      await tick();
      const second = store.page(id) as Page;
      expect(second).not.toBe(first);
      expect(second.busy).toBe(true);
      return second;
    };
    const page = await again();
    opens[0]?.({ status: 'ok', data: blank(1) });
    await tick();
    expect(page).toMatchObject({ tab: null, busy: true });
    opens[1]?.({ status: 'ok', data: blank(2) });
    await tick();
    expect(page).toMatchObject({ tab: 2, busy: false });
    expect(e.calls).toEqual([`open private ${SLOW}`, `open private ${SLOW}`, 'close 1']);
    // Nor does the first one's failure end the second, or its answer's order matter.
    const other = await again();
    opens[3]?.({ status: 'ok', data: blank(4) });
    await tick();
    const error = { kind: 'refused' as const, code: 'browserFolderInUse', message: 'x' };
    opens[2]?.({ status: 'error', error });
    await tick();
    expect(other).toMatchObject({ tab: 4, busy: false, error: null });
    expect(e.calls.filter((c) => c.startsWith('close'))).toEqual(['close 1']);
  });

  it('closed while something is entered or picked opens nothing', async () => {
    const ends: (() => void)[] = [];
    const { store, e, id, layout, tabs } = await slow();
    useBrowserPort({
      ...browserPort(),
      close: (tab) => {
        e.calls.push(`close ${tab}`);
        return new Promise((done) => ends.push(() => done({ status: 'ok', data: null })));
      },
    });
    const pick = store.setIdentity(id, home);
    layout.close(id);
    layout.reopen();
    store.show(tabs()[0] as TabRef);
    await tick();
    const page = store.page(id) as Page;
    expect(page).toMatchObject({ tab: 2, identity: home });
    ends.forEach((end) => end());
    await pick;
    await tick();
    // The old tab's pick is over: it neither opens nor leads the new one anywhere.
    expect(e.calls.slice(1)).toEqual(['close 1', `open profile:home ${SLOW}`]);
    expect(page).toMatchObject({ tab: 2, pending: null });
  });
});

describe('the browser profiles', () => {
  const both = [HOME, WORK];
  const labels = (store: BrowserStore) => store.profiles.map((p) => p.label);

  it('are made, renamed, put in order and removed, and another window shows it', async () => {
    const e = engine();
    const a = make({ profiles: [HOME] });
    const b = another();
    await Promise.all([a.store.ensure(), b.store.ensure()]);
    expect([labels(a.store), labels(b.store)]).toEqual([['Personal'], ['Personal']]);
    expect(await a.store.createProfile('Work', '#2f6fd0')).toBeNull();
    await tick();
    expect([labels(a.store), labels(b.store)]).toEqual(Array(2).fill(['Personal', 'Work']));
    expect(await b.store.updateProfile('work', { label: 'Job', color: '#b03f8e' })).toBeNull();
    await tick();
    expect(a.store.profileOf(work)).toEqual({ ...WORK, label: 'Job', color: '#b03f8e' });
    expect(await a.store.reorderProfiles(['work', 'home'])).toBe(true);
    await tick();
    expect(b.store.identities).toEqual([work, home, incognito]);
    expect(await b.store.removeProfile('work')).toBe(true);
    await tick();
    expect([labels(a.store), labels(b.store)]).toEqual([['Personal'], ['Personal']]);
    expect([...a.notices, ...b.notices]).toEqual([]);
    // Nothing starts for it.
    expect(e.calls).toEqual([]);
  });

  it('say in the form what is wrong, and nothing changes', async () => {
    engine({
      createProfile: async () => failed('profileLabelTaken'),
      updateProfile: async () => failed('profileGone'),
    });
    const { store, notices } = make({ profiles: both });
    await store.ensure();
    expect((await store.createProfile('work', '#2f6fd0'))?.code).toBe('profileLabelTaken');
    expect((await store.updateProfile('work', { label: 'Job' }))?.code).toBe('profileGone');
    expect(notices).toEqual([]);
    expect(labels(store)).toEqual(['Personal', 'Work']);
  });

  it('have their new order at once; one that could not be stored goes back', async () => {
    let answer: () => void = () => {};
    engine({
      reorderProfiles: () => new Promise((done) => (answer = () => done(failed('browserFailed')))),
    });
    const { store, notices } = make({ profiles: both });
    await store.ensure();
    const stored = store.reorderProfiles(['work', 'home']);
    expect(store.identities).toEqual([work, home, incognito]);
    answer();
    expect(await stored).toBe(false);
    expect(store.identities).toEqual([home, work, incognito]);
    expect(notices).toEqual(['browserFailed']);
    // Nothing is known to put in an order.
    const unknown = make({ profiles: null }).store;
    await unknown.ensure();
    expect(await unknown.reorderProfiles(['work'])).toBe(false);
  });

  it('are left alone while they are removed; what is wrong with it is said', async () => {
    let answer: () => void = () => {};
    engine({
      removeProfile: () => new Promise((done) => (answer = () => done(failed('browserNotCleared')))),
    });
    const { store, notices } = make({ profiles: both });
    await store.ensure();
    const removed = store.removeProfile('work');
    expect([work, home].map((i) => store.clearing(i))).toEqual([true, false]);
    expect(await store.removeProfile('work')).toBe(false);
    expect(await store.setKeep('work', true)).toBe(false);
    answer();
    expect(await removed).toBe(false);
    expect(store.clearing(work)).toBe(false);
    expect(notices).toEqual(['browserNotCleared']);
  });

  it('are the choice of a project, which another window shows, and which goes with its profile', async () => {
    const e = engine();
    const a = make({ profiles: both });
    const b = another();
    await Promise.all([a.store.ensure(), b.store.ensure()]);
    expect(a.store.projectProfile('p1')).toBeNull();
    expect(await a.store.setProjectProfile('p1', 'work')).toBe(true);
    await tick();
    expect([a.store.projectProfile('p1'), b.store.projectProfile('p1')]).toEqual(['work', 'work']);
    expect([a.store.defaultIdentity(), a.store.defaultIdentity('p2')]).toEqual([work, home]);
    const id = b.store.newTab('example.org');
    await tick();
    expect(b.store.page(id)?.identity).toEqual(work);
    expect(e.calls).toEqual(['open work example.org']);
    await a.store.removeProfile('work');
    await tick();
    expect([a.store.projectProfile('p1'), b.store.projectProfile('p1')]).toEqual([null, null]);
    expect(a.store.defaultIdentity()).toEqual(home);
    // None again.
    await a.store.setProjectProfile('p1', 'home');
    await a.store.setProjectProfile('p1', null);
    expect(a.store.projectProfile('p1')).toBeNull();
    // It cannot be read: what was read last stays; it cannot be stored: that is said.
    await a.store.setProjectProfile('p1', 'home');
    useBrowserPort({
      ...browserPort(),
      projectProfiles: async () => failed('browserFailed'),
      setProjectProfile: async () => failed('profileGone'),
    });
    expect(await a.store.setProjectProfile('p1', 'gone')).toBe(false);
    expect(a.store.projectProfile('p1')).toBe('home');
    expect(a.notices).toEqual(['profileGone']);
  });

  it('take their pages with them in every window; one reopened opens as a new tab would', async () => {
    const e = engine();
    const a = make({ profiles: both });
    const b = another();
    await Promise.all([a.store.ensure(), b.store.ensure()]);
    const [mine, theirs, kept] = [
      a.store.newTab('work.example', work),
      b.store.newTab('work.example', work),
      a.store.newTab('home.example', home),
    ];
    await tick();
    const engines = [a.store.page(mine)?.tab, b.store.page(theirs)?.tab];
    expect(engines.every((tab) => typeof tab === 'number')).toBe(true);
    await a.store.removeProfile('work');
    await tick();
    expect([a.tabs().map((t) => t.id), b.tabs().map((t) => t.id)]).toEqual([[kept], []]);
    expect([a.store.page(mine), b.store.page(theirs)]).toEqual([undefined, undefined]);
    expect(e.calls.filter((c) => c.startsWith('close')).sort()).toEqual(
      engines.map((tab) => `close ${tab}`).sort(),
    );
    // Not as the profile that is gone, which never opens.
    a.layout.reopen();
    const again = a.tabs().find((t) => t.id === mine) as TabRef;
    a.store.show(again);
    await tick();
    expect(a.store.page(mine)).toMatchObject({ identity: home, error: null });
    expect(e.calls.at(-1)).toBe('open home work.example');
    // Unknown is not gone: a list that cannot be read closes nothing.
    core.profiles = null;
    await a.store.refreshProfiles();
    expect(
      a
        .tabs()
        .map((t) => t.id)
        .sort(),
    ).toEqual([kept, mine].sort());
  });

  it('are read again when they could not be', async () => {
    let reads = 0;
    engine();
    const { store } = make({
      profiles: both,
      choices: { p1: 'work' },
      load: () => (reads++ === 0 ? Promise.reject(new Error('not now')) : Promise.resolve()),
    });
    await store.ensure();
    expect([store.status, store.identities]).toEqual([null, [incognito]]);
    await store.refresh();
    expect(store.identities).toEqual([home, work, incognito]);
    expect(store.defaultIdentity()).toEqual(work);
  });
});

describe('what each identity keeps', () => {
  const keeps = (store: BrowserStore, identity: Identity) => store.profileOf(identity)?.keepData ?? false;

  it('is the user choice, off at first', async () => {
    const e = engine();
    const { store } = make({ profiles: [HOME, WORK] });
    await store.ensure();
    expect(keeps(store, work)).toBe(false);
    expect(await store.setKeep('work', true)).toBe(true);
    expect([work, home, incognito].map((i) => keeps(store, i))).toEqual([true, false, false]);
    await store.setKeep('work', false);
    expect(keeps(store, work)).toBe(false);
    // Nothing is asked by a page that opens.
    store.newTab('example.org', work);
    await tick();
    expect(core.profiles).toEqual([HOME, WORK]);
    expect(e.calls).toEqual(['open work example.org']);
  });

  it('is left alone while it is being cleared, and the others are not waited for', async () => {
    const waiting: (() => void)[] = [];
    const calls: string[] = [];
    const hold = (call: string) => {
      calls.push(call);
      return new Promise<{ status: 'ok'; data: null }>((done) =>
        waiting.push(() => done({ status: 'ok', data: null })),
      );
    };
    engine({
      clearData: (identity) => hold(`clear ${identityKey(identity)}`),
      updateProfile: (id) => hold(`keep ${id}`),
    });
    const { store } = make({ profiles: [HOME, WORK] });
    await store.ensure();
    const cleared = [store.clearData(work), store.clearData(incognito)];
    expect([work, home, incognito].map((i) => store.clearing(i))).toEqual([true, false, true]);
    // A second click, and the switch of the same row.
    expect(await store.clearData(work)).toBe(false);
    expect(await store.setKeep('work', true)).toBe(false);
    const kept = store.setKeep('home', true);
    expect(calls).toEqual(['clear profile:work', 'clear private', 'keep home']);
    waiting.forEach((done) => done());
    expect(await Promise.all([...cleared, kept])).toEqual([true, true, true]);
    expect([work, incognito].map((i) => store.clearing(i))).toEqual([false, false]);
  });

  it('is said when it cannot be changed, and can be changed again', async () => {
    engine({
      updateProfile: async () => failed('profileGone'),
      clearData: async () => failed('browserNotCleared'),
    });
    const { store, notices } = make({ profiles: [HOME, WORK] });
    await store.ensure();
    expect(await store.setKeep('work', true)).toBe(false);
    expect(await store.clearData(work)).toBe(false);
    expect(notices).toEqual(['profileGone', 'browserNotCleared']);
    expect([keeps(store, work), store.clearing(work)]).toEqual([false, false]);
  });

  it('what a site was given is read and forgotten; what cannot be read is not none', async () => {
    const rule = { origin: 'https://x.example', feature: 'camera' as const, allow: true };
    const gone = {
      status: 'error' as const,
      error: { kind: 'notFound' as const, code: 'profileGone', message: 'x' },
    };
    let rules = [rule];
    engine({
      sites: async (identity) => (identity === work ? { status: 'ok', data: rules } : gone),
      forgetSite: async (identity) => {
        if (identity !== work) return gone;
        rules = [];
        return { status: 'ok', data: null };
      },
    });
    const { store, notices } = make({ profiles: [HOME, WORK] });
    expect(await store.sites(home)).toBeNull();
    await store.forgetSite(home, rule);
    expect(notices).toEqual(['profileGone']);
    expect(await store.sites(work)).toEqual([rule]);
    await store.forgetSite(work, rule);
    expect(await store.sites(work)).toEqual([]);
    expect(notices).toHaveLength(1);
  });

  it('settings that wait for pages to close are said to', async () => {
    engine();
    const { store } = make();
    await store.ensure();
    expect(store.status?.stale).toBe(false);
    await store.setSettings({ smartScreen: true });
    expect(store.status).toMatchObject({ stale: true, settings: { smartScreen: true } });
    await store.setSettings({ smartScreen: false });
    expect(store.status?.stale).toBe(false);
  });

  it('is shown as it was asked for last, whatever answer comes last', async () => {
    engine();
    const base = browserPort();
    const answers: (() => void)[] = [];
    const { store } = make({ profiles: [HOME, WORK] });
    await store.ensure();
    useBrowserPort({
      ...base,
      status: async () => {
        const now = await base.status();
        await new Promise<void>((done) => answers.push(done));
        return now;
      },
    });
    // Read before the change, and answered after the one that was read since.
    const early = store.refreshChoices();
    await tick();
    const change = store.setKeep('work', true);
    await tick();
    answers.slice(1).forEach((done) => done());
    expect(await change).toBe(true);
    expect(keeps(store, work)).toBe(true);
    answers[0]?.();
    await early;
    expect(keeps(store, work)).toBe(true);
  });

  it('settings change one after the other: none undoes another', async () => {
    const stored: BrowserSettings[] = [];
    const waiting: (() => void)[] = [];
    let fails = false;
    engine();
    const base = browserPort();
    useBrowserPort({
      ...base,
      setSettings: async (value) => {
        stored.push(value);
        await new Promise<void>((done) => waiting.push(done));
        const error = { kind: 'storage' as const, code: null, message: 'x' };
        return fails ? { status: 'error', error } : base.setSettings(value);
      },
    });
    const { store } = make();
    await store.ensure();
    const both = [store.setSettings({ smartScreen: true }), store.setSettings({ componentUpdates: false })];
    await tick();
    expect(stored).toHaveLength(1);
    waiting.shift()?.();
    await tick();
    expect(stored[1]).toEqual({ smartScreen: true, componentUpdates: false, search: 'ask' });
    // One that fails holds up nothing, and is not part of the next.
    fails = true;
    waiting.shift()?.();
    expect(await Promise.all(both)).toEqual([true, false]);
    fails = false;
    const last = store.setSettings({ search: 'bing' });
    await tick();
    waiting.shift()?.();
    expect(await last).toBe(true);
    expect(stored[2]).toMatchObject({ componentUpdates: true, search: 'bing' });
  });
});

describe('searching', () => {
  it('sends nothing before the user picked an engine, and then uses it', async () => {
    const e = engine();
    const { store } = make();
    const id = store.newTab(' svelte runes ');
    await tick();
    expect(store.page(id)).toMatchObject({ search: 'svelte runes', tab: null, busy: false, last: null });
    await vi.advanceTimersByTimeAsync(10 * SUSPEND_AFTER);
    expect(e.calls).toEqual([]);
    expect(e.settings().search).toBe('ask');
    await store.searchWith(id, 'google');
    expect(e.settings().search).toBe('google');
    expect(e.calls).toEqual(['open private svelte runes']);
    expect(store.page(id)).toMatchObject({ search: null, tab: 1 });
    // From now on words go there at once.
    await store.go(id, 'more words');
    expect(e.calls.at(-1)).toBe('navigate 1 more words');
    expect(store.page(id)?.search).toBeNull();
  });

  it('asks for words only: an address opens, and typing one drops the question', async () => {
    const e = engine();
    const { store } = make();
    const id = store.newTab('localhost:3000');
    await tick();
    expect(e.calls).toEqual(['open private localhost:3000']);
    await store.go(id, 'rust');
    expect(store.page(id)).toMatchObject({ search: 'rust', tab: 1 });
    await store.go(id, 'rust-lang.org');
    expect(store.page(id)?.search).toBeNull();
    await store.go(id, 'rust');
    store.drop(id);
    expect(store.page(id)?.search).toBeNull();
    expect(e.calls.slice(1)).toEqual(['navigate 1 rust-lang.org']);
    expect(e.settings().search).toBe('ask');
    // Picking one without words is a setting like any other.
    await store.searchWith(id, 'bing');
    expect(e.calls).toHaveLength(2);
  });

  it('asks even when the words come before the settings are known', async () => {
    const e = engine();
    const { store } = make();
    const id = store.newTab();
    await store.go(id, 'two words');
    expect(store.page(id)?.search).toBe('two words');
    expect(e.calls).toEqual([]);
  });

  it('asks no longer once the page moves: its address is never replaced by words', async () => {
    const e = engine();
    const { store } = make({ profiles: [HOME, WORK] });
    const id = store.newTab('localhost:3000');
    await tick();
    const page = () => store.page(id);
    const at = (url: string, more: Partial<TabInfo> = {}) =>
      e.emit({ kind: 'tab', tab: info(1, { url, title: 'x', ...more }) });
    const waits = async () => {
      await store.go(id, 'accounts.example.com secure sign-in');
      expect(store.question(page() as Page)).toBe('accounts.example.com secure sign-in');
    };
    at('http://localhost:3000/');
    await waits();
    // What changes nothing of where it is leaves it.
    at('http://localhost:3000/', { title: 'other' });
    expect(page()?.search).toBe('accounts.example.com secure sign-in');
    at('https://other.example.org/login');
    expect(page()).toMatchObject({ search: null, last: 'https://other.example.org/login' });
    await waits();
    at('https://other.example.org/login', { loading: true });
    expect(page()?.search).toBeNull();
    for (const action of ['back', 'forward', 'reload'] as const) {
      await waits();
      await store.history(id, action);
      expect(page()?.search, action).toBeNull();
    }
    // Stopping moves nothing.
    await waits();
    await store.history(id, 'stop');
    expect(page()?.search).not.toBeNull();
    await waits();
    await store.setIdentity(id, home);
    expect(page()).toMatchObject({ search: null, tab: 2 });
    await waits();
    e.emit({ kind: 'closed', tab: 2, reason: 'browserEnded' });
    expect(page()).toMatchObject({ search: null, ended: 'browserEnded' });
    expect(e.settings().search).toBe('ask');
  });

  it('asks no longer once an engine is set elsewhere; the words of a blank tab stay', async () => {
    const e = engine();
    const { store } = make();
    const [blank, open, picked] = [store.newTab(), store.newTab('localhost:3000'), store.newTab()];
    await tick();
    for (const id of [blank, open, picked]) await store.go(id, 'svelte runes');
    const asks = (id: string) => store.question(store.page(id) as Page) !== null;
    expect([asks(blank), asks(open), asks(picked)]).toEqual([true, true, true]);
    await store.searchWith(picked, 'bing');
    expect([asks(blank), asks(open), asks(picked)]).toEqual([false, false, false]);
    expect(e.calls).toEqual(['open private localhost:3000', 'open private svelte runes']);
    expect(store.page(open)?.search).toBeNull();
    expect(store.page(blank)).toMatchObject({ search: 'svelte runes', tab: null });
    // They go there on the user's Enter, as any others.
    await store.go(blank, 'svelte runes');
    expect(e.calls.at(-1)).toBe('open private svelte runes');
    expect(store.page(blank)?.search).toBeNull();
    // The one that was picked from has its own words, also over a page.
    await store.setSettings({ search: 'ask' });
    await store.go(open, 'other words');
    expect(asks(open)).toBe(true);
    await store.searchWith(open, 'google');
    expect(e.calls.at(-1)).toBe('navigate 1 other words');
    expect(store.page(open)?.search).toBeNull();
    // Esc while the pick is stored: nothing is sent.
    await store.setSettings({ search: 'ask' });
    await store.go(open, 'not these');
    const before = e.calls.length;
    const pick = store.searchWith(open, 'bing');
    store.drop(open);
    await pick;
    expect(e.calls).toHaveLength(before);
  });

  it('sends from a blank tab what its address bar shows, and nothing else', async () => {
    const e = engine();
    const { store } = make();
    const open = async (words: string) => {
      await store.setSettings({ search: 'ask' });
      const page = store.page(store.newTab(words)) as Page;
      await tick();
      expect(store.question(page)).toBe(words);
      return page;
    };
    // Edited after Enter: the edited words.
    const edited = await open('svelte runes');
    edited.draft = 'svelte runes tutorial ';
    expect(store.question(edited)).toBe('svelte runes tutorial');
    await store.searchWith(edited.id, 'google');
    expect(e.calls).toEqual(['open private svelte runes tutorial']);
    expect(edited).toMatchObject({ draft: null, search: null });
    // Emptied, or an address by now: there is nothing to ask for, so nothing is sent.
    const before = e.calls.length;
    for (const draft of ['', '  ', 'svelte.dev', 'java script:\u0007']) {
      const page = await open('two words');
      page.draft = draft;
      expect(store.question(page), draft).toBeNull();
      await store.searchWith(page.id, 'bing');
      expect(e.calls, draft).toHaveLength(before);
      expect(page.draft, 'what is typed stays').toBe(draft);
      // Esc: the field is empty.
      store.drop(page.id);
      expect(page).toMatchObject({ draft: null, search: null, pending: null });
    }
    // Over a page the words stand in the question; what is typed is for Enter.
    await store.setSettings({ search: 'ask' });
    const over = store.page(store.newTab('localhost:3000')) as Page;
    await tick();
    await store.go(over.id, 'rust');
    over.draft = 'other words';
    expect(store.question(over)).toBe('rust');
    // Entered again over the page's own address, the words wait in the address field.
    over.draft = null;
    await store.go(over.id, 'rust');
    expect(over.draft).toBe('rust');
    await store.searchWith(over.id, 'google');
    expect(e.calls.at(-1)).toBe(`navigate ${over.tab} rust`);
    expect(over.draft).toBe('rust');
    e.emit({ kind: 'tab', tab: info(over.tab ?? 0, { url: 'https://www.google.com/search?q=rust' }) });
    expect(over.draft, 'the page moved').toBeNull();
    // Typed while the entered words waited for the settings.
    await store.setSettings({ search: 'ask' });
    const early = make().store;
    const page = early.page(early.newTab('two words')) as Page;
    page.draft = 'two words more';
    await tick();
    expect(page.search).toBe('two words');
    expect(early.question(page)).toBe('two words more');
  });

  it('keeps the words when the choice cannot be stored', async () => {
    const error = { kind: 'storage' as const, code: null, message: 'x' };
    const e = engine({ setSettings: async () => ({ status: 'error', error }) });
    const { store } = make();
    const id = store.newTab('two words');
    await tick();
    await store.searchWith(id, 'bing');
    expect(store.page(id)?.search).toBe('two words');
    expect(e.calls).toEqual([]);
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
    // An address typed there opens beside it: the page stays a local page, its field shows its path.
    const page = store.page(id) as Page;
    page.draft = 'example.org';
    await store.go(id, page.draft);
    await tick();
    expect(e.calls.at(-1)).toBe('open private example.org');
    expect(tabs()).toHaveLength(2);
    expect(page).toMatchObject({ tab: 1, draft: null });
  });

  it('open nothing when their tab was closed before their folder was found', async () => {
    const found: (() => void)[] = [];
    const root = () => new Promise<{ id: string }>((done) => found.push(() => done({ id: 'root1' })));
    const e = engine();
    const { store, tabs, layout } = make({ root });
    const id = store.openFile(file, 'x.html');
    store.show(tabs()[0] as TabRef);
    await tick();
    layout.close(id);
    layout.reopen();
    store.show(tabs()[0] as TabRef);
    await tick();
    expect(found).toHaveLength(2);
    found.forEach((done) => done());
    await tick();
    expect(e.calls).toEqual(['file root1 docs/x.html']);
    expect(store.page(id)).toMatchObject({ tab: 1, busy: false });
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

  it('is said when the answer could not be stored, not when the question is gone', async () => {
    let code = 'browserNotStored';
    engine({
      answer: async () => ({ status: 'error', error: { kind: 'storage', code, message: 'x' } }),
    });
    const { store, notices } = make();
    await store.ensure();
    await store.answer(prompt(5, 1), { kind: 'remember', allow: true });
    expect(notices).toEqual(['browserNotStored']);
    code = 'noPrompt';
    await store.answer(prompt(6, 1), { kind: 'refuse' });
    expect(notices).toHaveLength(1);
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

  it('says a Cancel that did not happen, not one of a download that ended meanwhile', async () => {
    let code = 'browserFailed';
    const asked: number[] = [];
    engine({ cancelDownload: async (id) => (asked.push(id), failed(code)) });
    const { store, notices } = make();
    await store.ensure();
    await store.cancelDownload(3);
    expect([asked, notices]).toEqual([[3], ['browserFailed']]);
    code = 'noDownload';
    await store.cancelDownload(3);
    expect([asked, notices]).toEqual([[3, 3], ['browserFailed']]);
  });
});

describe('the developer tools', () => {
  it('open for the page, and why they did not is its note', async () => {
    let answer: BrowserResult<null> = failed('noTab');
    const asked: number[] = [];
    engine({ devTools: async (tab) => (asked.push(tab), answer) });
    const { store, notices } = make();
    const blank = store.newTab();
    const id = store.newTab('example.org');
    await tick();
    await store.devTools(blank);
    expect(asked).toEqual([]);
    await store.devTools(id);
    expect(asked).toEqual([1]);
    expect(store.page(id)?.note).toMatchObject({ code: 'noTab' });
    expect(notices).toEqual([]);
    // Pressed again, the old note goes; now they open.
    answer = { status: 'ok', data: null };
    await store.devTools(id);
    expect([asked, store.page(id)?.note]).toEqual([[1, 1], null]);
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
    expect(keys).toEqual([
      { ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, code: 'KeyK', key: 'k' },
    ]);
  });
});

describe('find in page', () => {
  async function opened() {
    const e = engine();
    const a = make();
    const id = a.store.newTab('a.example');
    await tick();
    e.calls.length = 0;
    const page = a.store.page(id) as Page;
    return { ...a, e, id, page };
  }

  it('looks for what is typed, a moment after the last key', async () => {
    const { store, e, id, page } = await opened();
    store.openFind(id);
    expect(page.find).toEqual({ text: '', active: 0, count: 0 });
    for (const text of ['n', 'ne', 'nee']) {
      store.find(id, text);
      vi.advanceTimersByTime(FIND_AFTER - 1);
    }
    expect(e.calls).toEqual([]);
    // Nothing is known of it yet, not even that there is nothing.
    expect(page.find).toEqual({ text: 'nee', active: 0, count: null });
    vi.advanceTimersByTime(1);
    expect(e.calls).toEqual(['find 1 start nee']);
    e.emit({ kind: 'find', tab: 1, text: 'nee', active: 1, count: 12 });
    expect(page.find).toEqual({ text: 'nee', active: 1, count: 12 });
    store.findStep(id, 1);
    store.findStep(id, -1);
    expect(e.calls.slice(1)).toEqual(['find 1 next', 'find 1 previous']);
    // Enter before the moment is over: at once, and once.
    store.find(id, 'need');
    expect(page.find).toEqual({ text: 'need', active: 0, count: null });
    store.findStep(id, 1);
    vi.advanceTimersByTime(FIND_AFTER * 2);
    expect(e.calls.slice(3)).toEqual(['find 1 start need']);
    // Nothing typed: nothing is marked, and nothing is to be found.
    store.find(id, '');
    expect(page.find).toEqual({ text: '', active: 0, count: 0 });
    vi.advanceTimersByTime(FIND_AFTER);
    store.findStep(id, 1);
    expect(e.calls.slice(4)).toEqual(['find 1 stop']);
  });

  it('takes what is found only for the text it was looked for', async () => {
    const { store, e, id, page } = await opened();
    store.openFind(id);
    store.find(id, 'need');
    vi.advanceTimersByTime(FIND_AFTER);
    store.find(id, 'needl');
    // Late, and of the text before: the next one is not known yet.
    e.emit({ kind: 'find', tab: 1, text: 'need', active: 1, count: 14 });
    expect(page.find).toEqual({ text: 'needl', active: 0, count: null });
    vi.advanceTimersByTime(FIND_AFTER);
    e.emit({ kind: 'find', tab: 1, text: 'needl', active: 1, count: 12 });
    expect(page.find).toEqual({ text: 'needl', active: 1, count: 12 });
    // An ended search names no text.
    e.emit({ kind: 'find', tab: 1, text: '', active: 0, count: 0 });
    expect(page.find).toEqual({ text: 'needl', active: 1, count: 12 });
    // Opened again, it waits for the engine too.
    store.closeFind(id);
    store.openFind(id);
    expect(page.find).toEqual({ text: 'needl', active: 0, count: null });
    e.emit({ kind: 'find', tab: 1, text: 'needl', active: 3, count: 12 });
    expect(page.find).toEqual({ text: 'needl', active: 3, count: 12 });
    expect(e.calls).toEqual(['find 1 start need', 'find 1 start needl', 'find 1 stop', 'find 1 start needl']);
  });

  it('opens with what was looked for last, and closes without a trace', async () => {
    const { store, e, id, page } = await opened();
    store.findStep(id, 1);
    expect(page.find?.text).toBe('');
    store.find(id, 'needle');
    store.closeFind(id);
    vi.advanceTimersByTime(FIND_AFTER * 2);
    expect([page.find, e.calls]).toEqual([null, ['find 1 stop']]);
    // What comes late is of no strip.
    e.emit({ kind: 'find', tab: 1, text: 'needle', active: 1, count: 3 });
    expect(page.find).toBeNull();
    store.closeFind(id);
    store.openFind(id);
    store.openFind(id);
    expect([page.find?.text, e.calls.slice(1)]).toEqual(['needle', ['find 1 start needle']]);
  });

  it('ends with its document, not within one', async () => {
    const { store, e, id, page } = await opened();
    store.openFind(id);
    store.find(id, 'needle');
    vi.advanceTimersByTime(FIND_AFTER);
    e.emit({ kind: 'tab', tab: info(1, { url: 'https://a.example/#part' }) });
    // A page that is asked for and does not answer yet, and one that became a download.
    e.emit({ kind: 'tab', tab: info(1, { url: 'https://a.example/#part', loading: true }) });
    e.emit({ kind: 'tab', tab: info(1, { url: 'https://a.example/#part' }) });
    expect(page.find?.text).toBe('needle');
    // Reloaded, or another page: as it ends up (what was between may be joined).
    e.emit({ kind: 'tab', tab: info(1, { url: 'https://a.example/#part', document: 2 }) });
    expect(page.find).toBeNull();
    // And with its tab.
    e.emit({ kind: 'tab', tab: info(1, { document: 3 }) });
    store.openFind(id);
    store.find(id, 'more');
    e.emit({ kind: 'closed', tab: 1, reason: 'browserEnded' });
    expect(page.find).toBeNull();
    const calls = e.calls.length;
    vi.advanceTimersByTime(FIND_AFTER * 2);
    expect(e.calls).toHaveLength(calls);
  });

  it('is nothing for a page that is not there', async () => {
    const e = engine();
    const { store } = make();
    const blank = store.newTab();
    await tick();
    store.openFind(blank);
    store.find(blank, 'x');
    store.findStep(blank, 1);
    expect(store.page(blank)?.find).toBeNull();
    const id = store.newTab('a.example');
    await turns(4);
    store.openFind(id);
    expect(store.page(id)?.find, 'nothing has arrived').toBeNull();
    await tick();
    for (const more of [{ error: 'notFound' as const }, { crashed: true }]) {
      e.emit({ kind: 'tab', tab: info(1, more) });
      store.openFind(id);
      expect(store.page(id)?.find).toBeNull();
    }
    expect(e.calls.filter((c) => c.startsWith('find'))).toEqual([]);
  });

  it('says so when the engine cannot', async () => {
    const refused = { kind: 'unavailable' as const, code: 'browserUnsupported', message: 'x' };
    engine({ find: async () => ({ status: 'error', error: refused }) });
    const { store } = make();
    const id = store.newTab('a.example');
    await tick();
    store.openFind(id);
    store.find(id, 'x');
    vi.advanceTimersByTime(FIND_AFTER);
    await tick();
    expect(store.page(id)).toMatchObject({ find: null, note: { code: 'browserUnsupported' } });
  });
});

describe('zoom', () => {
  it('goes up and down the steps, one call at a time, the last one counts', async () => {
    const answers: ((value: BrowserResult<number>) => void)[] = [];
    const asked: number[] = [];
    const e = engine({
      zoom: (_tab, percent) => {
        asked.push(percent);
        return new Promise((done) => answers.push(done));
      },
    });
    const { store } = make();
    const id = store.newTab('a.example');
    await tick();
    const page = store.page(id) as Page;
    expect(page.zoom).toBe(100);
    for (let i = 0; i < 3; i++) void store.zoom(id, 'in');
    expect([page.zoom, asked]).toEqual([150, [110]]);
    answers.shift()?.({ status: 'ok', data: 110 });
    await tick();
    expect([page.zoom, asked]).toEqual([150, [110, 150]]);
    answers.shift()?.({ status: 'ok', data: 150 });
    await tick();
    expect([page.zoom, page.zooming, page.info?.zoom, asked]).toEqual([150, null, 150, [110, 150]]);
    // The wheel in the page leaves a size between two steps.
    e.emit({ kind: 'tab', tab: info(1, { zoom: 121 }) });
    void store.zoom(id, 'out');
    expect([page.zoom, asked.at(-1)]).toEqual([110, 110]);
    answers.shift()?.({ status: 'ok', data: 110 });
    await tick();
    void store.zoom(id, 'reset');
    expect(asked.at(-1)).toBe(100);
    // It is refused: the page is as it was, and that is said.
    const error = { kind: 'unavailable' as const, code: 'browserTimeout', message: 'x' };
    answers.shift()?.({ status: 'error', error });
    await tick();
    expect(page).toMatchObject({ zoom: 110, zooming: null, note: { code: 'browserTimeout' } });
  });

  it('asks for nothing at the ends, and not for a page that is not there', async () => {
    const e = engine();
    const { store } = make();
    const blank = store.newTab();
    const id = store.newTab('a.example');
    await tick();
    e.calls.length = 0;
    await store.zoom(blank, 'in');
    await store.zoom(id, 'reset');
    e.emit({ kind: 'tab', tab: info(1, { zoom: 500 }) });
    await store.zoom(id, 'in');
    e.emit({ kind: 'tab', tab: info(1, { zoom: 25 }) });
    await store.zoom(id, 'out');
    e.emit({ kind: 'tab', tab: info(1, { zoom: 25, error: 'timeout' }) });
    await store.zoom(id, 'in');
    expect(e.calls).toEqual([]);
    e.emit({ kind: 'tab', tab: info(1, { zoom: 25 }) });
    await store.zoom(id, 'in');
    expect(e.calls).toEqual(['zoom 1 33']);
  });

  it('ends with its tab', async () => {
    const answers: ((value: BrowserResult<number>) => void)[] = [];
    const e = engine({ zoom: () => new Promise((done) => answers.push(done)) });
    const { store } = make();
    const id = store.newTab('a.example');
    await tick();
    const page = store.page(id) as Page;
    void store.zoom(id, 'in');
    e.emit({ kind: 'closed', tab: 1, reason: 'browserEnded' });
    answers.shift()?.({ status: 'ok', data: 110 });
    await tick();
    expect([page.zoom, page.info, page.note, answers]).toEqual([100, null, null, []]);
  });
});

describe('the keyboard focus of a page', () => {
  it('is known while a page has it', async () => {
    const e = engine();
    const { store } = make();
    store.newTab('a.example');
    store.newTab('b.example');
    await tick();
    expect(store.focusedTab).toBeNull();
    e.emit({ kind: 'focused', tab: 1 });
    expect(store.focusedTab).toBe(1);
    // From one page to the other, whichever is said first.
    e.emit({ kind: 'focused', tab: 2 }, { kind: 'blurred', tab: 1 });
    expect(store.focusedTab).toBe(2);
    e.emit({ kind: 'blurred', tab: 2 });
    expect(store.focusedTab).toBeNull();
    // A page that goes has none.
    e.emit({ kind: 'focused', tab: 2 });
    e.emit({ kind: 'closed', tab: 2, reason: 'page' });
    expect(store.focusedTab).toBeNull();
  });
});

describe("the pane's face", () => {
  it('closes menus and popovers when a page takes the keys', async () => {
    const e = engine();
    const { store, focused } = make();
    store.newTab('a.example');
    await turns(20);
    e.emit({ kind: 'focused', tab: 1 });
    expect(focused.count).toBe(1);
    e.emit({ kind: 'blurred', tab: 1 });
    expect(focused.count).toBe(1);
  });

  it('gives the page the keys once it is there, when it was gone to from the address', async () => {
    const focus: (number | null)[] = [];
    const e = engine({ focus: async (tab) => (focus.push(tab), { status: 'ok', data: null }) });
    const { store } = make();
    const id = store.newTab();
    await store.go(id, 'a.example', { focus: true });
    const page = store.page(id) as Page;
    // Not on screen yet: nothing takes the keys.
    await turns(20);
    expect(focus).toEqual([]);
    store.shown(page.tab);
    await store.go(id, 'b.example', { focus: true });
    expect(focus).toEqual([page.tab]);
    expect(e.calls.at(-1)).toBe(`navigate ${page.tab} b.example`);
    // Without the ask, the keys stay where they are.
    await store.go(id, 'c.example');
    expect(focus).toHaveLength(1);
  });

  it('leaves the keys where the user put them while the page was on its way', async () => {
    const focus: (number | null)[] = [];
    let next = 1;
    // A slow server: the tab stays blank until the test says the page came.
    const e = engine({
      open: async (identity) => ({
        status: 'ok',
        data: info(next++, { identity, url: 'about:blank', ready: false, loading: true, document: 0 }),
      }),
      focus: async (tab) => (focus.push(tab), { status: 'ok', data: null }),
    });
    const { store } = make();
    const body = { ownerDocument: null } as unknown as Element;
    Object.assign(body, { ownerDocument: { body } });
    const field = { ownerDocument: { body } } as unknown as Element;
    const focused = (el: Element) => vi.stubGlobal('document', { activeElement: el, body });
    /** A new tab goes to `host` from its address; it is on screen. */
    const going = async (host: string) => {
      const id = store.newTab();
      await store.go(id, host, { focus: true });
      const page = store.page(id) as Page;
      store.shown(page.tab);
      return page.tab ?? 0;
    };
    const came = (tab: number, host: string) =>
      e.emit({ kind: 'tab', tab: info(tab, { url: `https://${host}/`, loading: true }) });
    try {
      // The field let the keys go, and nothing has them: the page takes them when it comes.
      focused(body);
      const a = await going('a.example');
      expect(focus).toEqual([]);
      came(a, 'a.example');
      expect(focus).toEqual([a]);
      // Put back into the address field, or into the chat beside it, before it came: they stay there.
      const b = await going('b.example');
      focused(field);
      came(b, 'b.example');
      expect(focus).toEqual([a]);
      // Asked once: what comes next does not take them either.
      focused(body);
      e.emit({ kind: 'tab', tab: info(b, { url: 'https://b.example/', document: 2 }) });
      expect(focus).toEqual([a]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows the page’s address again where what was typed went nowhere else', async () => {
    const e = engine();
    const { store } = make();
    const id = store.newTab('a.example');
    await tick();
    const page = store.page(id) as Page;
    const tab = page.tab ?? 0;
    // An empty Enter.
    page.draft = '  ';
    await store.go(id, page.draft);
    expect(page.draft).toBeNull();
    // The address it is at: it loads again, and does not move.
    page.draft = 'a.example';
    await store.go(id, page.draft);
    expect(page.draft, 'while it loads').toBe('a.example');
    e.emit({ kind: 'tab', tab: info(tab, { url: 'https://a.example/', loading: true }) });
    e.emit({ kind: 'tab', tab: info(tab, { url: 'https://a.example/', document: 2 }) });
    expect(page.draft).toBeNull();
    // A refused address stays in the field, with the note that says why.
    engine({ navigate: async () => failed('blockedVendor') });
    page.draft = 'vendor.example';
    await store.go(id, page.draft);
    expect(page).toMatchObject({ draft: 'vendor.example', note: { code: 'blockedVendor' } });
    // Typed while the page moves: it stays, as the user is still at it.
    page.field.editing = true;
    page.draft = 'b.exa';
    e.emit({ kind: 'tab', tab: info(tab, { url: 'https://moved.example/', document: 3 }) });
    expect(page.draft).toBe('b.exa');
    page.field.editing = false;
  });

  it('reads what a profile allowed a site, again after a rule is forgotten', async () => {
    const rules = [
      { origin: 'https://meet.example', feature: 'camera' as const, allow: true },
      { origin: 'https://maps.example', feature: 'location' as const, allow: false },
    ];
    const read: string[] = [];
    engine({
      sites: async (identity) => {
        read.push(identityKey(identity));
        return { status: 'ok', data: [...rules] };
      },
      forgetSite: async (_identity, origin, feature) => {
        rules.splice(
          rules.findIndex((r) => r.origin === origin && r.feature === feature),
          1,
        );
        return { status: 'ok', data: null };
      },
    });
    const { store } = make();
    expect(store.rules(work)).toBeUndefined();
    await store.loadRules(work);
    expect(store.rules(work)).toHaveLength(2);
    await store.forgetSite(work, rules[0] as (typeof rules)[number]);
    expect(store.rules(work)).toEqual([rules[0]]);
    expect(read).toEqual(['profile:work', 'profile:work']);
    // One that cannot be read says so.
    engine({ sites: async () => failed('browserFailed') });
    await store.loadRules(home);
    expect(store.rules(home)).toBeNull();
  });

  it('shows three downloads at most, the newest first', async () => {
    const e = engine();
    const { store } = make();
    await store.ensure();
    for (const id of [1, 2, 3, 4])
      e.emit({
        kind: 'download',
        download: { id, tab: 1, fileName: `${id}.zip`, received: 1, total: 2, state: 'running' },
      });
    expect(store.shownDownloads.map((d) => d.id)).toEqual([4, 3, 2]);
    store.dismissDownload(4);
    expect(store.shownDownloads.map((d) => d.id)).toEqual([3, 2, 1]);
  });

  it('sends the words of the address field to the engine picked for them', async () => {
    const e = engine();
    const { store } = make();
    await store.ensure();
    const id = store.newTab();
    const page = store.page(id) as Page;
    page.draft = 'svelte runes';
    await store.searchWith(id, 'duckduckgo', 'svelte runes');
    expect(e.settings().search).toBe('duckduckgo');
    expect(e.calls).toEqual(['open private svelte runes']);
    // Put away (Esc) while the choice was stored: nothing goes.
    const other = store.newTab();
    store.page(other)?.field.typed();
    await store.searchWith(other, 'google', 'two words');
    expect(e.calls).toHaveLength(1);
  });

  it('says when the browser does not answer, and reads again', async () => {
    let fail = true;
    engine({
      status: async () =>
        fail
          ? failed('browserFailed')
          : {
              status: 'ok',
              data: {
                capabilities: { ...CAPABILITIES },
                refusals: [],
                profiles: [],
                tabs: [],
                prompts: [],
                downloads: [],
                downloadsFolder: null,
                settings: { smartScreen: false, componentUpdates: true, search: 'ask' },
                stale: false,
                managed: { blockExternal: false, externalToolsOff: false },
                managedUnknown: false,
              },
            },
    });
    const { store } = make();
    await store.ensure();
    expect(store.statusFailed).toBe(true);
    fail = false;
    await store.refresh();
    expect(store.statusFailed).toBe(false);
  });

  it('notes the address a page was refused, for the way to the system browser', async () => {
    engine({ navigate: async () => failed('blockedVendor') });
    const { store } = make();
    const id = store.newTab('a.example');
    await turns(20);
    await store.go(id, 'https://vendor.example/');
    expect(store.page(id)?.note).toMatchObject({ code: 'blockedVendor', address: 'https://vendor.example/' });
  });
});

describe('the pane offers no account on an error and no engine by name', () => {
  const read = (name: string) =>
    readFileSync(new URL(`../components/browser/${name}`, import.meta.url), 'utf8').replace(
      /<!--.*?-->/gsu,
      '',
    );

  it('the page states, the strips and the bar know no account actions', () => {
    // Nothing in a state, a question or a note offers another identity or account.
    for (const name of ['PageState.svelte', 'AskStrip.svelte', 'NoteStrip.svelte', 'DownloadStrip.svelte'])
      for (const word of ['setIdentity', 'IdentityMenu', 'accounts', 'identities', 'addAccount'])
        expect(read(name), `${name} ${word}`).not.toContain(word);
    // What can be picked is the browser profiles and Private, never an account.
    for (const name of ['IdentityMenu.svelte', 'IdentityMark.svelte', 'BrowserBar.svelte'])
      for (const word of ['accounts', 'addAccount'])
        expect(read(name), `${name} ${word}`).not.toContain(word);
  });

  it('no key alone deletes anything in Settings', () => {
    const [settings, profiles, sites, form] = ['BrowserPage', 'ProfilesPage', 'SiteRules', 'ProfileForm'].map(
      (name) => read(`../settings/browser/${name}.svelte`),
    );
    for (const text of [settings, sites, form])
      expect(text).not.toMatch(/browser\.(?:clearData|removeProfile)\(/u);
    // Data goes in one place, when its question is answered with yes.
    expect(profiles?.match(/browser\.(?:clearData|removeProfile)\(/gu)).toHaveLength(2);
    expect(profiles?.match(/\bconfirmed\(\)/gu)).toHaveLength(2);
    expect(profiles).toMatch(/<ConfirmDialog\s[^>]*onconfirm=\{\(\) => void confirmed\(\)\}/u);
  });

  it('no component reaches past the port', () => {
    const names = ['', '../settings/browser/'].flatMap((folder) =>
      readdirSync(new URL(`../components/browser/${folder}`, import.meta.url))
        .filter((n) => n.endsWith('.svelte'))
        .map((n) => `${folder}${n}`),
    );
    expect(names.length).toBeGreaterThan(15);
    for (const name of names)
      expect(read(name), name).not.toMatch(/webview2|@tauri-apps|commands\.|browserPort/iu);
  });
});
