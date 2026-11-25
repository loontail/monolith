import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { composerProject } from '$lib/chats';
import type { ProjectItem, SessionListItem } from '$lib/ipc/client';
import { CHAT_TAB, gitId, INBOX_TAB, MAX_TABS, NEW_TAB, targetId } from '$lib/layout/strip';
import { chat, project } from '$lib/testing';
import {
  DEFAULT_CONTEXT,
  LAYOUT_KEY,
  LayoutStore,
  PANEL_WIDTH,
  SAVE_MS,
  type TabInput,
} from './layout.svelte';

function memory(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
  };
}

const PROJECTS: ProjectItem[] = [project('p1'), project('p2')];
const CHATS: SessionListItem[] = [chat('m1', 'p1'), chat('m2', 'p2')];
const APP = { sessions: CHATS, projects: PROJECTS };

function make(storage = memory(), over: { picked?: string | null } = {}) {
  const presets: string[] = [];
  const store = new LayoutStore({
    storage,
    chatProject: (id) => CHATS.find((c) => c.session.id === id)?.session.projectId ?? null,
    composerProject: () => composerProject(PROJECTS, CHATS, over.picked ?? null)?.id ?? null,
    presetProject: (id) => presets.push(id),
    hasProject: (id) => PROJECTS.some((p) => p.id === id),
  });
  store.restore(APP);
  return { store, storage, presets };
}

const file = (path: string, projectId = 'p1'): TabInput => {
  const target = { scope: { kind: 'project', id: projectId } as const, base: `C:\\src\\${projectId}`, path };
  return { id: targetId('file', target), kind: 'file', title: path, target };
};
const page = (n: number): TabInput => ({ id: `browser:${n}`, kind: 'browser', title: 'A page' });
const ids = (store: LayoutStore) => store.tabs.map((t) => t.id);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('one strip per window (ADR 0030)', () => {
  it('starts with New chat, and shows the chat the user opens in the first tab', () => {
    const { store } = make();
    expect(ids(store)).toEqual([NEW_TAB]);
    expect(store.closable(NEW_TAB)).toBe(false);
    store.showChat('m1', 'p1');
    expect(ids(store)).toEqual([CHAT_TAB]);
    store.open(file('a.rs'), { keep: true });
    store.open(file('b.rs', 'p2'), { keep: true });
    // Tabs of two projects stand side by side; another chat changes the first tab only.
    store.showChat('m2', 'p2');
    expect(store.tabs.map((t) => t.projectId)).toEqual(['p2', 'p1', 'p2']);
    expect(store.active.kind).toBe('chat');
    expect(store.chatOnScreen).toBe('m2');
  });

  it('gives a tab the project of its target: a project, or the chat it was opened from', () => {
    const { store } = make();
    store.open(file('a.rs', 'p2'));
    expect(store.active.projectId).toBe('p2');
    const target = { scope: { kind: 'chat', id: 'm1' } as const, base: 'C:\\wt\\1', path: 'b.rs' };
    store.open({ id: targetId('file', target), kind: 'file', title: 'b.rs', target });
    expect(store.active.projectId).toBe('p1');
    store.open(page(1));
    expect(store.active.projectId).toBeNull();
  });

  it('New chat and Inbox are there only while they show, and closing one goes back', () => {
    const { store, presets } = make();
    store.showChat('m1', 'p1');
    store.open(file('a.rs'), { keep: true });
    const at = store.active.id;
    store.showInbox();
    expect(ids(store)).toEqual([CHAT_TAB, at, INBOX_TAB]);
    // New chat takes the Inbox's place and keeps where the user came from.
    store.showNew('p2');
    expect(presets).toEqual(['p2']);
    expect(ids(store)).toEqual([CHAT_TAB, at, NEW_TAB]);
    store.close(NEW_TAB);
    expect(store.active.id).toBe(at);
    store.showInbox();
    store.activate(CHAT_TAB);
    expect(ids(store)).toEqual([CHAT_TAB, at]);
  });

  it('a chat that goes leaves New chat in its place, with its documents closed', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    store.openDoc('m1', 'plan', 'Plan');
    expect(store.active).toMatchObject({ kind: 'doc', title: 'Plan', projectId: 'p1' });
    store.dropChat('m1');
    expect(ids(store)).toEqual([NEW_TAB]);
    expect(store.chatId).toBeNull();
  });

  it('numbers unsaved files past the open and the closed ones', () => {
    const { store } = make();
    store.openUntitled('p1');
    store.openUntitled('p1', 'notes.md');
    expect(store.tabs.map((t) => t.untitled)).toEqual([undefined, 1, 2]);
    store.close(store.active.id);
    store.openUntitled('p1');
    expect(store.active.untitled).toBe(3);
  });

  it('opens one Git tab per project, and toggles between it and the tab before', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    store.toggleGit('p1');
    expect(store.active.id).toBe(gitId('p1'));
    store.openGit('p1');
    expect(ids(store)).toEqual([CHAT_TAB, gitId('p1')]);
    store.toggleGit('p1');
    expect(store.active.id).toBe(CHAT_TAB);
    store.openGit('p2');
    // From any Git tab back to what is not Git.
    store.toggleGit('p2');
    expect(store.active.id).toBe(CHAT_TAB);
  });

  it('toggles between the last browser tab and the tab before; without one it opens one', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    const open = vi.fn(() => store.open(page(1), { keep: true }));
    store.toggleBrowser(open);
    expect(open).toHaveBeenCalledTimes(1);
    expect(store.active.id).toBe('browser:1');
    store.toggleBrowser(open);
    expect(store.active.id).toBe(CHAT_TAB);
    store.toggleBrowser(open);
    expect(store.active.id).toBe('browser:1');
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('goes to tabs by number, by recency and by place', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    for (const name of ['a', 'b', 'c']) store.open(file(name), { keep: true });
    const [, a, b, c] = ids(store);
    store.goTo(2);
    expect(store.active.id).toBe(a);
    store.goTo(9);
    expect(store.active.id).toBe(a);
    store.cycle(1, 'recent');
    expect(store.active.id).toBe(c);
    store.cycle(-1, 'strip');
    expect(store.active.id).toBe(b);
  });
});

describe('closing asks the guard', () => {
  it('keeps what it holds back, closes the rest and tells it', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    for (const name of ['a', 'b', 'c']) store.open(file(name), { keep: true });
    const [, a, b, c] = ids(store) as [string, string, string, string];
    const closed: string[][] = [];
    store.closeHooks = {
      hold: (tabs) => tabs.map((t) => t.id).filter((id) => id === b),
      closed: (tabs) => void closed.push(tabs.map((t) => t.id)),
    };
    const removed: string[] = [];
    store.onRemoved = (tabs) => void removed.push(...tabs.map((t) => t.id));
    store.closeOthers(a);
    expect(ids(store)).toEqual([CHAT_TAB, a, b]);
    expect(closed).toEqual([[c]]);
    store.close(b);
    expect(ids(store)).toContain(b);
    expect(closed).toHaveLength(1);
    // The user was asked and discarded it.
    store.forceClose([b]);
    expect(ids(store)).toEqual([CHAT_TAB, a]);
    expect(closed.at(-1)).toEqual([b]);
    expect(removed).toEqual([c, b]);
    store.reopen();
    expect(store.active.id).toBe(b);
  });

  it('past the most tabs a clean file closes, never one with unsaved edits', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    const names = Array.from({ length: MAX_TABS - 1 }, (_, i) => `f${i}`);
    for (const name of names) store.open(file(name), { keep: true });
    expect(store.tabs).toHaveLength(MAX_TABS);
    const dirty = new Set([file('f0').id, file('f1').id]);
    store.closeHooks = { hold: () => [], closed: () => {}, dirty: (id) => dirty.has(id) };
    store.open(file('one more'), { keep: true });
    expect(store.tabs).toHaveLength(MAX_TABS);
    expect(ids(store)).toEqual(expect.arrayContaining([...dirty, file('one more').id]));
    expect(ids(store)).not.toContain(file('f2').id);
  });

  it('a project that is removed closes its tabs, the held ones stay until they were asked about', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    store.open(file('a.rs'), { keep: true });
    store.open(file('b.rs', 'p2'), { keep: true });
    store.open(file('c.rs', 'p2'), { keep: true });
    const held = file('c.rs', 'p2').id;
    store.closeHooks = {
      hold: (tabs) => tabs.map((t) => t.id).filter((id) => id === held),
      closed: () => {},
    };
    store.dropProject('p2');
    expect(ids(store)).toEqual([CHAT_TAB, file('a.rs').id, held]);
    store.closeHooks = null;
    store.dropProject('p2');
    expect(ids(store)).toEqual([CHAT_TAB, file('a.rs').id]);
    // Nothing of it comes back with Reopen.
    store.reopen();
    expect(ids(store)).toEqual([CHAT_TAB, file('a.rs').id]);
  });

  it('a renamed file keeps its tab, its project and its place', () => {
    const { store } = make();
    store.open(file('a.rs'), { keep: true });
    store.open(file('b.rs'), { keep: true });
    store.retarget(file('a.rs').id, file('docs/z.rs'));
    expect(ids(store)).toEqual([NEW_TAB, file('docs/z.rs').id, file('b.rs').id]);
    expect(store.tabs[1]?.projectId).toBe('p1');
  });
});

describe('the project in view', () => {
  it('is the composer’s while nothing is picked (B8)', () => {
    const { store } = make();
    expect(store.active.kind).toBe('new');
    const composer = composerProject(PROJECTS, CHATS, null)?.id;
    expect(composer).toBeDefined();
    expect(store.projectId).toBe(composer);
    expect(make(memory(), { picked: 'p1' }).store.projectId).toBe('p1');
    expect(make(memory(), { picked: 'p2' }).store.projectId).toBe('p2');
  });

  it('is the active tab’s, else the last one that had one', () => {
    const { store } = make(memory(), { picked: 'p1' });
    store.showChat('m2', 'p2');
    expect(store.projectId).toBe('p2');
    store.open(page(1), { keep: true });
    expect(store.projectId).toBe('p2');
    store.showInbox();
    expect(store.projectId).toBe('p2');
    store.openGit('p1');
    expect(store.projectId).toBe('p1');
    store.activate('browser:1');
    expect(store.projectId).toBe('p1');
  });

  it('is remembered over a restart, unless the project is gone', () => {
    const storage = memory();
    const first = make(storage).store;
    first.showChat('m2', 'p2');
    first.open(page(1), { keep: true });
    first.flush();
    const raw = JSON.parse(storage.map.get(LAYOUT_KEY) ?? '{}') as Record<string, unknown>;
    expect(raw.projectId).toBe('p2');
    const gone = new LayoutStore({ storage, hasProject: () => false });
    gone.restore({ sessions: [], projects: [] });
    gone.showInbox();
    expect(gone.projectId).toBeNull();
  });

  it('knows the project of a chat that has just started and is not listed yet', () => {
    const { store } = make();
    store.showChat('fresh', 'p2');
    expect(store.projectId).toBe('p2');
    expect(store.active.projectId).toBe('p2');
  });
});

describe('the right panel', () => {
  it('opens, switches and closes on its button, and Ctrl+Alt+B brings the last one back', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    store.togglePanel('files');
    expect(store.panelShown).toBe('files');
    store.togglePanel('changes');
    expect(store.panelShown).toBe('changes');
    store.togglePanel('changes');
    expect(store.panelShown).toBeNull();
    store.toggleLastPanel();
    expect(store.panelShown).toBe('changes');
    store.toggleLastPanel();
    expect(store.panel).toBeNull();
  });

  it('never shows beside a page, Git, New chat or the Inbox, and is there again after them', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    store.openPanel('agents');
    for (const open of [
      () => store.openGit('p1'),
      () => store.open(page(1), { keep: true }),
      () => store.showNew(),
      () => store.showInbox(),
    ]) {
      open();
      expect(store.panelShown).toBeNull();
      store.toggleLastPanel();
      expect(store.panel).toBe('agents');
    }
    store.activate(CHAT_TAB);
    expect(store.panelShown).toBe('agents');
  });

  it('a command that opens one brings a tab that has panels on screen first', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    store.open(file('a.rs'), { keep: true });
    store.openGit('p1');
    store.openPanel('files', { find: 'resize' });
    expect(store.active.id).toBe(file('a.rs').id);
    expect(store.panelShown).toBe('files');
    // What it was asked for is taken once, by its own panel.
    expect(store.takePanelFocus('context')).toBeNull();
    expect(store.takePanelFocus('files')).toEqual({ find: 'resize' });
    expect(store.takePanelFocus('files')).toBeNull();
    // Without such a tab the panel waits for the first one.
    const alone = make().store;
    alone.openPanel('context', { tab: 'usage' });
    expect(alone.panelShown).toBeNull();
    alone.showChat('m1', 'p1');
    expect(alone.panelShown).toBe('context');
    expect(alone.context.tab).toBe('usage');
  });
});

describe('a page beside the chat', () => {
  it('shows on a browser tab in a wide window, with the chat on screen', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    store.open(page(1), { keep: true });
    store.setSplit(true);
    expect(store.beside).toBe(false);
    store.contentWidth = 1168;
    expect(store.beside).toBe(true);
    expect(store.chatOnScreen).toBe('m1');
    store.contentWidth = 700;
    expect(store.chatOnScreen).toBeNull();
  });

  it('another chat takes the place beside it, the page stays', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    store.open(page(1), { keep: true });
    store.contentWidth = 1168;
    store.setSplit(true);
    store.showChat('m2', 'p2');
    expect(store.active.id).toBe('browser:1');
    expect(store.chatOnScreen).toBe('m2');
    store.setSplit(false);
    store.showChat('m1', 'p1');
    expect(store.active.id).toBe(CHAT_TAB);
  });
});

describe('storage', () => {
  it('a reload brings back everything the window had, but never a web page or a temporary tab', () => {
    const storage = memory();
    const { store } = make(storage);
    store.showChat('m1', 'p1');
    store.open(file('a.rs'), { keep: true });
    store.openGit('p2');
    store.open(page(1), { keep: true });
    store.close(file('a.rs').id);
    store.open(file('b.rs'), { keep: true });
    store.openPanel('context', { tab: 'usage' });
    store.setContext({ open: ['mcp'] });
    store.setPanelWidth(500);
    store.setTerminalHeight(300);
    store.setSideBar(false);
    store.setSplit(true);
    store.toggleTerminal();
    store.showInbox();
    vi.advanceTimersByTime(SAVE_MS);
    expect([...storage.map.keys()]).toEqual([LAYOUT_KEY]);

    const again = new LayoutStore({ storage });
    // The places are there before the app has loaded: nothing jumps.
    expect(again).toMatchObject({ sideBar: false, panel: 'context', panelWidth: 500, terminalHeight: 300 });
    expect(again.split).toBe(true);
    expect(again.context).toEqual({ tab: 'usage', open: ['mcp'] });
    expect(again.terminalOpen).toBe(false);
    expect(ids(again)).toEqual([NEW_TAB]);
    again.restore(APP);
    expect(ids(again)).toEqual([CHAT_TAB, gitId('p2'), file('b.rs').id]);
    expect(again.chatId).toBe('m1');
    // The Inbox was on screen; the tab before it is.
    expect(again.active.id).toBe(file('b.rs').id);
    again.reopen();
    expect(again.active.id).toBe(file('a.rs').id);
  });

  it('writes one record a little after the last change, and none before the tabs are back', () => {
    const storage = memory();
    const store = new LayoutStore({ storage });
    store.setSideBar(false);
    store.open(file('a.rs'), { keep: true });
    vi.advanceTimersByTime(10 * SAVE_MS);
    expect(storage.map.size).toBe(0);
    store.restore(APP);
    const write = vi.spyOn(storage, 'setItem');
    store.setSideBar(true);
    store.setPanelWidth(420);
    store.openGit('p1');
    expect(write).not.toHaveBeenCalled();
    vi.advanceTimersByTime(SAVE_MS);
    expect(write).toHaveBeenCalledTimes(1);
    // The page goes away: what waits is written at once.
    store.setSideBar(false);
    store.flush();
    expect(write).toHaveBeenCalledTimes(2);
    store.flush();
    expect(write).toHaveBeenCalledTimes(2);
  });

  it('drops the tabs of projects and chats that are gone, and an archived chat', () => {
    const storage = memory();
    const { store } = make(storage);
    store.showChat('m1', 'p1');
    store.open(file('a.rs'), { keep: true });
    store.open(file('b.rs', 'p2'), { keep: true });
    store.openDoc('m2', 'plan', 'Plan');
    store.flush();
    const back = (app: Parameters<LayoutStore['restore']>[0]) => {
      const next = new LayoutStore({ storage });
      next.restore(app);
      return next;
    };
    expect(ids(back(APP))).toEqual([CHAT_TAB, file('a.rs').id, file('b.rs', 'p2').id, 'doc:m2:plan']);
    expect(ids(back({ sessions: CHATS, projects: [project('p1')] }))).toEqual([CHAT_TAB, file('a.rs').id]);
    const archived = [chat('m1', 'p1', { archived: true }), chat('m2', 'p2')];
    expect(back({ sessions: archived, projects: PROJECTS }).chatId).toBeNull();
    expect(ids(back({ sessions: [], projects: PROJECTS }))).toEqual([
      NEW_TAB,
      file('a.rs').id,
      file('b.rs', 'p2').id,
    ]);
  });

  it('what the user opened while the app loaded stays, and stays on screen', () => {
    const storage = memory();
    const first = make(storage).store;
    first.showChat('m1', 'p1');
    first.open(file('a.rs'), { keep: true });
    first.flush();
    const again = new LayoutStore({ storage });
    again.open(file('early.rs'), { keep: true });
    again.restore(APP);
    expect(ids(again)).toEqual([CHAT_TAB, file('a.rs').id, file('early.rs').id]);
    expect(again.active.id).toBe(file('early.rs').id);
    // A chat a notification opened wins over the stored one.
    const clicked = new LayoutStore({ storage });
    clicked.showChat('m2', 'p2');
    clicked.restore(APP);
    expect(clicked.chatId).toBe('m2');
    expect(clicked.active.kind).toBe('chat');
  });

  it('junk in the record reads as an empty window; sizes are kept in their bounds', () => {
    for (const raw of ['', 'null', '[]', '7', '{"open":7,"panel":"todos","context":{"tab":1}}']) {
      const store = make(memory({ [LAYOUT_KEY]: raw })).store;
      expect(ids(store)).toEqual([NEW_TAB]);
      expect(store.panel).toBeNull();
      expect(store.context.tab).toBe(DEFAULT_CONTEXT.tab);
      expect(store.panelWidth).toBe(PANEL_WIDTH.default);
    }
    const store = make(memory({ [LAYOUT_KEY]: '{"panelWidth":9000,"terminalHeight":2}' })).store;
    expect(store.panelWidth).toBe(PANEL_WIDTH.max);
    expect(store.terminalHeight).toBe(120);
    store.setPanelWidth(1);
    expect(store.panelWidth).toBe(PANEL_WIDTH.min);
  });

  it('works without storage, and without a storage that answers', () => {
    const store = new LayoutStore({ storage: null });
    store.restore(APP);
    store.showChat('m1', 'p1');
    store.flush();
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    const other = new LayoutStore({ storage: broken });
    other.restore(APP);
    other.setSideBar(false);
    other.flush();
    expect(other.sideBar).toBe(false);
    other.forget();
    expect(other.sideBar).toBe(true);
  });

  it('forgets everything, stored and not, for a fresh window', () => {
    const { store, storage } = make();
    store.showChat('m1', 'p1');
    store.openGit('p2');
    store.setSideBar(false);
    store.openPanel('context', { tab: 'usage' });
    store.setPanelWidth(500);
    store.setTerminalHeight(300);
    store.toggleTerminal();
    store.setSplit(true);
    store.flush();
    expect(storage.map.get(LAYOUT_KEY)).toContain('m1');
    store.setPanelWidth(501);
    store.forget();
    vi.advanceTimersByTime(SAVE_MS * 2);
    expect(storage.map.get(LAYOUT_KEY)).toBe('null');
    const fresh = new LayoutStore({ storage: memory() });
    const all = (s: LayoutStore) => ({
      tabs: s.tabs.map((t) => t.id),
      active: s.active.id,
      chatId: s.chatId,
      sideBar: s.sideBar,
      panel: s.panel,
      lastPanel: s.lastPanel,
      focus: s.panelFocus('context'),
      width: s.panelWidth,
      terminal: [s.terminalOpen, s.terminalHeight],
      split: s.split,
      context: s.context,
    });
    expect(all(store)).toEqual(all(fresh));
    // The composer's project again, not the Git tab's.
    store.showInbox();
    expect(store.projectId).toBe('p1');
  });
});
