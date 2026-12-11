import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { composerProject } from '$lib/chats';
import type { SessionListItem_Serialize } from '$lib/ipc/bindings';
import type { ProjectItem, SessionListItem } from '$lib/ipc/client';
import { SETS_KEY } from '$lib/layout/sets';
import { CHAT_TAB, gitId, INBOX_TAB, MAX_TABS, NEW_TAB, targetId } from '$lib/layout/strip';
import { chat, project } from '$lib/testing';
import { AppStore, type AppApi, type Lists } from './app.svelte';
import {
  DEFAULT_COLUMN,
  DEFAULT_CONTEXT,
  GIT_DOCKS_FROM,
  LAYOUT_KEY,
  LayoutStore,
  PANEL_WIDTH,
  PANES,
  SAVE_MS,
  type TabInput,
} from './layout.svelte';
import { UiStore } from './ui.svelte';

function memory(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
  };
}

const PROJECTS: ProjectItem[] = [project('p1'), project('p2')];
const CHATS: SessionListItem[] = [chat('m1', 'p1'), chat('m2', 'p2'), chat('m3', 'p1')];
const APP = { sessions: CHATS, projects: PROJECTS };

function make(storage = memory(), over: { picked?: string | null } = {}) {
  const presets: string[] = [];
  let projects = PROJECTS;
  const store = new LayoutStore({
    storage,
    chatProject: (id) => CHATS.find((c) => c.session.id === id)?.session.projectId ?? null,
    worktreeProject: (id) => (id === 'wt1' ? 'p2' : null),
    composerProject: () => composerProject(PROJECTS, CHATS, over.picked ?? null)?.id ?? null,
    presetProject: (id) => presets.push(id),
    hasProject: (id) => projects.some((p) => p.id === id),
  });
  store.restore(APP);
  /** The app's lists have changed. */
  const change = (lists: Partial<typeof APP>) => {
    projects = lists.projects ?? projects;
    store.follow({ sessions: lists.sessions ?? CHATS, projects });
  };
  return { store, storage, presets, change };
}

const file = (path: string, projectId = 'p1'): TabInput => {
  const target = { scope: { kind: 'project', id: projectId } as const, base: `C:\\src\\${projectId}`, path };
  return { id: targetId('file', target), kind: 'file', title: path, target };
};
const page = (n: number): TabInput => ({ id: `browser:${n}`, kind: 'browser', title: 'A page' });
const ids = (store: LayoutStore) => store.tabs.map((t) => t.id);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('Git', () => {
  it('has a tab of each repository: one picked again shows, the project’s first takes the first', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    // Opened before its repository is known: the first repository asked for is its own.
    store.openGit('p1');
    expect(ids(store)).toEqual([CHAT_TAB, gitId('p1')]);
    store.openGit('p1', { key: 'C:/src/p1/.git', title: '' });
    expect(store.tabs.map((t) => [t.id, t.repo])).toEqual([
      [CHAT_TAB, undefined],
      [gitId('p1'), 'c:/src/p1/.git'],
    ]);
    // Another repository: a tab of its own, named by it, on screen.
    const web = { key: 'c:/src/p1/web/.git', title: 'web' };
    store.openGit('p1', web);
    expect([ids(store), store.active.id, store.active.title]).toEqual([
      [CHAT_TAB, gitId('p1'), gitId('p1', web.key)],
      gitId('p1', web.key),
      'web',
    ]);
    // Asked for again, each shows; without one, the one used last.
    store.openGit('p1', { key: 'c:/src/p1/.git', title: '' });
    expect([ids(store).length, store.active.id]).toEqual([3, gitId('p1')]);
    store.activate(CHAT_TAB);
    store.openGit('p1');
    expect(store.active.id).toBe(gitId('p1'));
    store.openGit('p1', web);
    store.activate(CHAT_TAB);
    store.openGit('p1');
    expect(store.active.id).toBe(gitId('p1', web.key));
  });
});

describe('every project has its own tabs', () => {
  it('starts with New chat; every chat of a project shows the project’s tabs, another project its own', () => {
    const { store } = make();
    expect(ids(store)).toEqual([NEW_TAB]);
    expect(store.setProject).toBe(composerProject(PROJECTS, CHATS, null)?.id);
    expect(store.closable(NEW_TAB)).toBe(false);
    store.showChat('m1', 'p1');
    expect(ids(store)).toEqual([CHAT_TAB]);
    store.open(file('a.rs'));
    const [a, b] = [file('a.rs').id, file('b.rs', 'p2').id];
    // Another project's file is among that project's tabs: they come on screen, at its New chat
    // while no chat of it heads them yet.
    store.open(file('b.rs', 'p2'));
    expect([store.setProject, store.chatId, store.active.id]).toEqual(['p2', null, b]);
    expect(ids(store)).toEqual([NEW_TAB, b]);
    store.showChat('m3', 'p1');
    expect(ids(store)).toEqual([CHAT_TAB, a]);
    expect(store).toMatchObject({ chatId: 'm3', chatOnScreen: 'm3', setProject: 'p1' });
    store.showNew();
    expect(ids(store)).toEqual([NEW_TAB, a]);
    expect(store.setProject).toBe('p1');
    store.showChat('m2', 'p2');
    expect(ids(store)).toEqual([CHAT_TAB, b]);
    expect(store.chatOnScreen).toBe('m2');
    // The other project's tabs wait: still open in the window.
    expect(store.allTabs.map((t) => t.id)).toEqual([b, a]);
    store.showChat('m1', 'p1');
    expect(ids(store)).toEqual([CHAT_TAB, a]);
    expect(store.active.kind).toBe('chat');
  });

  it('a tab of another project opens among that project’s tabs, at their head as it was left', () => {
    const { store, presets } = make();
    store.showChat('m2', 'p2');
    store.open(file('b.rs', 'p2'));
    store.showChat('m1', 'p1');
    store.open(file('a.rs'));
    // Git of p2 asked for from p1's tabs (the rail's menu, the + menu): p2's tabs, with its chat.
    store.openGit('p2');
    expect([store.setProject, store.chatId, store.active.id]).toEqual(['p2', 'm2', gitId('p2')]);
    expect(ids(store)).toEqual([CHAT_TAB, file('b.rs', 'p2').id, gitId('p2')]);
    store.showChat('m1', 'p1');
    expect(ids(store)).toEqual([CHAT_TAB, file('a.rs').id]);
    // Opened in the background it waits there, and nothing on screen changes.
    store.open(file('c.rs', 'p2'), { background: true });
    expect([store.setProject, store.active.id]).toEqual(['p1', CHAT_TAB]);
    expect(ids(store)).toEqual([CHAT_TAB, file('a.rs').id]);
    store.showChat('m2', 'p2');
    expect(ids(store)).toContain(file('c.rs', 'p2').id);
    // A page is of no project: it opens on screen.
    store.open(page(1));
    expect([store.setProject, store.active.id]).toEqual(['p2', 'browser:1']);
    // A project without tabs yet: its New chat, which starts a chat there and never closes.
    const fresh = make();
    fresh.store.showChat('m1', 'p1');
    fresh.store.openUntitled('p2', 'notes.md');
    expect([fresh.store.setProject, fresh.store.chatId, fresh.store.active.title]).toEqual([
      'p2',
      null,
      'notes.md',
    ]);
    expect(fresh.presets.at(-1)).toBe('p2');
    expect(fresh.store.closable(NEW_TAB)).toBe(false);
    fresh.store.showChat('m1', 'p1');
    expect([fresh.store.setProject, fresh.store.chatId]).toEqual(['p1', 'm1']);
    expect(presets).not.toContain('p2');
  });

  it('a tab that closes in one project’s tabs while another project has it leaves the window open', () => {
    const { store } = make();
    const closed: string[] = [];
    const hold = vi.fn(() => []);
    store.closeHooks = { hold, closed: (tabs) => void closed.push(...tabs.map((t) => t.id)) };
    // A page is of no project: one can be among the tabs of two.
    store.showChat('m1', 'p1');
    store.open(page(1));
    store.showChat('m2', 'p2');
    store.open(page(1));
    store.close('browser:1');
    expect(ids(store)).toEqual([CHAT_TAB]);
    expect(hold).not.toHaveBeenCalled();
    expect(closed).toEqual([]);
    store.showChat('m1', 'p1');
    store.close('browser:1');
    expect(closed).toEqual(['browser:1']);
  });

  it('a renamed file and a page that closes itself follow in every project’s tabs', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    store.open(file('a.rs'));
    store.open(page(1));
    store.showChat('m2', 'p2');
    store.retarget(file('a.rs').id, file('z.rs'));
    store.close('browser:1');
    store.showChat('m1', 'p1');
    expect(ids(store)).toEqual([CHAT_TAB, file('z.rs').id]);
  });

  it('keeps the view of the chat before New chat mounted while New chat shows', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    expect(store.keptChat).toBeNull();
    store.showNew();
    expect(store.keptChat).toMatchObject({ id: CHAT_TAB, kind: 'chat', chatId: 'm1' });
    store.showChat('m1', 'p1');
    expect(store.keptChat).toBeNull();
    // One left for good has nothing to keep.
    store.leaveChat('m1');
    expect(store.keptChat).toBeNull();
  });

  it('the chat New chat started takes its place at the head of the project’s tabs', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    store.showNew('p2');
    store.open(file('notes.md', 'p2'));
    store.startChat('fresh', 'p2');
    expect(ids(store)).toEqual([CHAT_TAB, file('notes.md', 'p2').id]);
    expect(store.chatId).toBe('fresh');
    expect(store.active.id).toBe(CHAT_TAB);
    expect(store.projectOfChat('fresh')).toBe('p2');
    // The project's tabs stay with its next New chat too.
    store.showNew();
    expect(ids(store)).toEqual([NEW_TAB, file('notes.md', 'p2').id]);
  });

  it('New chat’s composer moved to another project brings that project’s tabs', () => {
    const { store, presets } = make();
    store.showNew('p1');
    expect(presets.at(-1)).toBe('p1');
    store.open(file('a.rs'));
    store.moveNew('p2');
    expect(ids(store)).toEqual([NEW_TAB]);
    expect(store.setProject).toBe('p2');
    store.moveNew('p1');
    expect(ids(store)).toEqual([NEW_TAB, file('a.rs').id]);
    // While a chat is the head the composer is not on screen: nothing moves.
    store.showChat('m1', 'p1');
    store.moveNew('p2');
    expect(store.setProject).toBe('p1');
    // The UI's composer project is where it moves.
    const ui = new UiStore(store);
    ui.newChat();
    ui.composerProjectId = 'p2';
    expect(store.setProject).toBe('p2');
    expect(store.active.kind).toBe('new');
  });

  it('gives a tab the project of its target: a project, the chat it was opened from, a worktree', () => {
    const { store } = make();
    store.open(file('a.rs', 'p2'));
    expect(store.active.projectId).toBe('p2');
    const target = { scope: { kind: 'chat', id: 'm1' } as const, base: 'C:\\wt\\1', path: 'b.rs' };
    store.open({ id: targetId('file', target), kind: 'file', title: 'b.rs', target });
    expect(store.active.projectId).toBe('p1');
    const tree = { scope: { kind: 'worktree', id: 'wt1' } as const, base: 'C:\\wt\\2', path: 'c.rs' };
    store.open({ id: targetId('file', tree), kind: 'file', title: 'c.rs', target: tree });
    expect(store.active.projectId).toBe('p2');
    store.open(page(1));
    expect(store.active.projectId).toBeNull();
  });

  it('New chat shows at the head and never closes, Inbox only while it shows', () => {
    const { store, presets } = make();
    store.showChat('m1', 'p1');
    store.open(file('a.rs'));
    const at = store.active.id;
    store.showInbox();
    expect(ids(store)).toEqual([CHAT_TAB, at, INBOX_TAB]);
    store.showNew('p2');
    expect(presets.at(-1)).toBe('p2');
    expect(ids(store)).toEqual([NEW_TAB]);
    expect(store.chatId).toBeNull();
    // No close mark: the chat comes back with its project's tabs.
    expect(store.closable(NEW_TAB)).toBe(false);
    store.close(NEW_TAB);
    expect(ids(store)).toEqual([NEW_TAB]);
    store.showChat('m1', 'p1');
    expect(ids(store)).toEqual([CHAT_TAB, at]);
    store.showInbox();
    store.activate(CHAT_TAB);
    expect(ids(store)).toEqual([CHAT_TAB, at]);
  });

  it('a chat the window leaves gives New chat its place; the project’s tabs stay', () => {
    const { store, presets } = make();
    store.showChat('m1', 'p1');
    store.open(file('a.rs'));
    store.openDoc('m1', 'plan', 'Plan');
    expect(store.active).toMatchObject({ kind: 'doc', title: 'Plan', projectId: 'p1' });
    store.showChat('m2', 'p2');
    store.showChat('m1', 'p1');
    store.leaveChat('m1');
    expect(ids(store)).toEqual([NEW_TAB, file('a.rs').id]);
    expect(store.chatId).toBeNull();
    expect(store.active.id).toBe(NEW_TAB);
    // Its composer starts a chat in the chat's project.
    expect(presets.at(-1)).toBe('p1');
    expect(store.closable(NEW_TAB)).toBe(false);
    // An archive's Undo: the documents went, the project's tabs stayed.
    store.showChat('m1', 'p1');
    expect(ids(store)).toEqual([CHAT_TAB, file('a.rs').id]);
  });

  it('a chat that is gone takes its documents along and leaves the project’s tabs alone', () => {
    const { store } = make();
    const closed: string[] = [];
    store.closeHooks = { hold: () => [], closed: (tabs) => void closed.push(...tabs.map((t) => t.id)) };
    store.showChat('m1', 'p1');
    store.open(file('a.rs'));
    store.open(file('b.rs'));
    store.openDoc('m1', 'plan', 'Plan');
    store.dropChat('m1');
    expect(ids(store)).toEqual([NEW_TAB, file('a.rs').id, file('b.rs').id]);
    expect(closed).toEqual(['doc:m1:plan']);
  });

  it('closes the saved tabs on screen, never the head nor one with unsaved edits', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    for (const name of ['a', 'b', 'c']) store.open(file(name));
    store.openGit('p1');
    store.closeHooks = { hold: () => [], closed: () => {}, dirty: (id) => id === file('b').id };
    store.closeSaved();
    expect(ids(store)).toEqual([CHAT_TAB, file('b').id]);
    // Git was on screen: the nearest tab to its left that stays is.
    expect(store.active.id).toBe(file('b').id);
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
    // Another project's Git opens among that project's tabs.
    store.openGit('p2');
    expect([store.setProject, ...ids(store)]).toEqual(['p2', NEW_TAB, gitId('p2')]);
    // From any Git tab back to what is not Git.
    store.toggleGit('p2');
    expect(store.active.id).toBe(NEW_TAB);
  });

  it('toggles between the last browser tab and the tab before; without one it opens one', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    const open = vi.fn(() => store.open(page(1)));
    store.toggleBrowser(open);
    expect(open).toHaveBeenCalledTimes(1);
    expect(store.active.id).toBe('browser:1');
    store.toggleBrowser(open);
    expect(store.active.id).toBe(CHAT_TAB);
    store.toggleBrowser(open);
    expect(store.active.id).toBe('browser:1');
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('goes to tabs of the strip by number, by recency and by place', () => {
    const { store } = make();
    store.showChat('m2', 'p2');
    store.open(file('other.rs', 'p2'));
    store.showChat('m1', 'p1');
    for (const name of ['a', 'b', 'c']) store.open(file(name));
    const [, a, b, c] = ids(store);
    store.goTo(2);
    expect(store.active.id).toBe(a);
    store.goTo(9);
    expect(store.active.id).toBe(a);
    store.cycle(1, 'recent');
    expect(store.active.id).toBe(c);
    store.cycle(-1, 'strip');
    expect(store.active.id).toBe(b);
    // Around the ends of this project's tabs only.
    for (let i = 0; i < 8; i++) {
      store.cycle(1, 'strip');
      expect(ids(store)).toContain(store.active.id);
    }
  });
});

describe('closing asks the guard', () => {
  it('keeps what it holds back, closes the rest and tells it', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    for (const name of ['a', 'b', 'c']) store.open(file(name));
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
    for (const name of names) store.open(file(name));
    expect(store.tabs).toHaveLength(MAX_TABS);
    const dirty = new Set([file('f0').id, file('f1').id]);
    store.closeHooks = { hold: () => [], closed: () => {}, dirty: (id) => dirty.has(id) };
    store.open(file('one more'));
    expect(store.tabs).toHaveLength(MAX_TABS);
    expect(ids(store)).toEqual(expect.arrayContaining([...dirty, file('one more').id]));
    expect(ids(store)).not.toContain(file('f2').id);
  });

  /** A full strip: the chat and 59 files. */
  function full() {
    const made = make();
    made.store.showChat('m1', 'p1');
    for (let i = 1; i < MAX_TABS; i++) made.store.open(file(`f${i}`));
    expect(made.store.tabs).toHaveLength(MAX_TABS);
    return made;
  }

  it('a tab opened in the background stays in a full strip', () => {
    const { store } = full();
    const at = store.active.id;
    for (const name of ['x', 'y', 'z']) {
      store.open(file(name), { background: true });
      expect(store.tabs).toHaveLength(MAX_TABS);
    }
    expect(ids(store)).toEqual(expect.arrayContaining(['x', 'y', 'z'].map((n) => file(n).id)));
    expect(store.active.id).toBe(at);
    // Also where nothing else may give way.
    store.closeHooks = { hold: () => [], closed: () => {}, dirty: (id) => id !== file('w').id };
    store.open(file('w'), { background: true });
    expect(ids(store)).toContain(file('w').id);
  });

  it('a reopened tab counts too, and the key goes on through the closed ones', () => {
    const { store } = full();
    const gone: string[] = [];
    store.closeHooks = { hold: () => [], closed: (tabs) => void gone.push(...tabs.map((t) => t.id)) };
    for (let i = 0; i < 16; i++) store.open(file(`more${i}`));
    expect(store.tabs).toHaveLength(MAX_TABS);
    const waiting = store.closed.map((t) => t.id);
    expect(waiting).toHaveLength(16);
    expect(gone).toHaveLength(16);
    for (const id of waiting) {
      store.reopen();
      expect(store.active.id).toBe(id);
      expect(store.tabs).toHaveLength(MAX_TABS);
    }
    // What gave way to them was closed like any other tab, and is what comes back next.
    expect(gone).toHaveLength(32);
    store.reopen();
    expect(store.active.id).toBe(gone[16]);
  });

  it('a guard that holds back what has to give way leaves the strip as it is', () => {
    const { store } = full();
    store.closeHooks = { hold: (tabs) => tabs.map((t) => t.id), closed: () => {} };
    store.open(file('one more'));
    expect(store.tabs).toHaveLength(MAX_TABS + 1);
    expect(store.active.id).toBe(file('one more').id);
  });

  it('a project that is removed closes its tabs, the held ones stay until they were asked about', () => {
    const { store } = make();
    store.showChat('m2', 'p2');
    store.open(file('b.rs', 'p2'));
    store.open(file('c.rs', 'p2'));
    store.showChat('m1', 'p1');
    store.open(file('a.rs'));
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

  it('a tab of a removed project never comes back, also when the user was asked about it', () => {
    const { store, change } = make();
    store.showChat('m2', 'p2');
    store.open(file('early.rs', 'p2'));
    store.close(file('early.rs', 'p2').id);
    store.open(file('c.rs', 'p2'));
    store.showChat('m1', 'p1');
    const held = file('c.rs', 'p2').id;
    const asked: string[][] = [];
    store.closeHooks = {
      hold: (tabs) => {
        asked.push(tabs.map((t) => t.id));
        return [held];
      },
      closed: () => {},
    };
    change({ projects: [project('p1')] });
    expect(ids(store)).toEqual([CHAT_TAB, held]);
    expect(asked).toEqual([[held]]);
    // The user keeps it: a later change of the lists does not ask again.
    change({ sessions: [...CHATS] });
    expect(asked).toHaveLength(1);
    // And then discards it.
    store.forceClose([held]);
    expect(ids(store)).toEqual([CHAT_TAB]);
    store.reopen();
    expect(ids(store)).toEqual([CHAT_TAB]);
    expect(store.closed).toEqual([]);
  });

  it('asks about a project again when it came back and went again', () => {
    const { store, change } = make();
    store.open(file('c.rs', 'p2'));
    const hold = vi.fn((tabs: readonly { id: string }[]) => tabs.map((t) => t.id));
    store.closeHooks = { hold, closed: () => {} };
    change({ projects: [project('p1')] });
    change({ projects: PROJECTS });
    change({ projects: [project('p1')] });
    expect(hold).toHaveBeenCalledTimes(2);
  });

  it('a chat that is gone leaves with its documents, the closed ones too', () => {
    const { store, change } = make();
    store.showChat('m2', 'p2');
    store.openDoc('m2', 'plan', 'Plan');
    store.openDoc('m2', 'notes', 'Notes');
    store.close('doc:m2:plan');
    store.showChat('m1', 'p1');
    change({ sessions: [chat('m1', 'p1')] });
    expect(store.allTabs).toEqual([]);
    store.showNew('p2');
    expect(ids(store)).toEqual([NEW_TAB]);
    store.reopen();
    expect(ids(store)).toEqual([NEW_TAB]);
    store.showChat('m1', 'p1');
    // An archived one may be open: the user reads it.
    change({ sessions: [chat('m1', 'p1', { archived: true })] });
    expect(store.chatId).toBe('m1');
    change({ sessions: [] });
    expect(ids(store)).toEqual([NEW_TAB]);
  });

  it('a renamed file keeps its tab, its project and its place', () => {
    const { store } = make();
    store.open(file('a.rs'));
    store.open(file('b.rs'));
    store.retarget(file('a.rs').id, file('docs/z.rs'));
    expect(ids(store)).toEqual([NEW_TAB, file('docs/z.rs').id, file('b.rs').id]);
    expect(store.tabs[1]?.projectId).toBe('p1');
  });
});

describe('the project in view', () => {
  it('is the composer’s while nothing is picked', () => {
    const { store } = make();
    expect(store.active.kind).toBe('new');
    const composer = composerProject(PROJECTS, CHATS, null)?.id;
    expect(composer).toBeDefined();
    expect(store.projectId).toBe(composer);
    expect(make(memory(), { picked: 'p1' }).store.projectId).toBe('p1');
    expect(make(memory(), { picked: 'p2' }).store.projectId).toBe('p2');
  });

  it('is the active tab’s, else the project’s whose tabs show, else the last one that had one', () => {
    const { store } = make(memory(), { picked: 'p1' });
    store.showChat('m2', 'p2');
    expect(store.projectId).toBe('p2');
    store.open(page(1));
    expect(store.projectId).toBe('p2');
    store.showInbox();
    expect(store.projectId).toBe('p2');
    store.openGit('p1');
    expect([store.projectId, store.setProject]).toEqual(['p1', 'p1']);
    store.showChat('m2', 'p2');
    store.activate('browser:1');
    expect(store.projectId).toBe('p2');
    // Before the app has loaded, the tabs are of no project yet.
    const early = new LayoutStore({ storage: null });
    early.open(file('a.rs'));
    early.open(page(2));
    expect(early.projectId).toBe('p1');
  });

  it('is remembered over a restart, unless the project is gone', () => {
    const storage = memory();
    const first = make(storage).store;
    first.showChat('m2', 'p2');
    first.open(page(1));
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

describe('the right column', () => {
  it('opens, switches and closes on its button, and Ctrl+Alt+B brings the last one back', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    expect([store.column, store.panelShown]).toEqual([DEFAULT_COLUMN, null]);
    store.togglePanel('files');
    expect(store.panelShown).toBe('files');
    store.togglePanel('changes');
    expect(store.panelShown).toBe('changes');
    store.togglePanel('changes');
    expect([store.panelShown, store.column]).toEqual([null, { id: 'changes', open: false }]);
    store.toggleLastPanel();
    expect(store.panelShown).toBe('changes');
    store.toggleLastPanel();
    expect(store.panelShown).toBeNull();
  });

  it('is one for every tab: switching tabs changes neither its panel nor whether it is open', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    store.openGit('p1');
    // A file opened from Files beside Git: the file comes on screen with Files beside it.
    store.togglePanel('files');
    store.open(file('a.rs'));
    expect([store.active.id, store.panelShown]).toEqual([file('a.rs').id, 'files']);
    for (const go of [() => store.activate(CHAT_TAB), () => store.openGit('p1'), () => store.showNew()]) {
      go();
      expect(store.panelShown, store.active.id).toBe('files');
    }
    // Closed anywhere, it is closed everywhere.
    store.togglePanel('files');
    for (const go of [
      () => store.showChat('m1', 'p1'),
      () => store.openGit('p1'),
      () => store.activate(file('a.rs').id),
    ]) {
      go();
      expect(store.panelShown, store.active.id).toBeNull();
    }
    store.toggleLastPanel();
    store.openGit('p1');
    expect(store.panelShown).toBe('files');
  });

  it('shows Files in place of a panel that has nothing to be about, and the pick comes back with it', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    store.openPanel('context');
    // New chat has no chat: Files stands in, lit, and the pick stays.
    store.showNew();
    expect([store.panelShown, store.panelToggled, store.column]).toEqual([
      'files',
      'files',
      { id: 'context', open: true },
    ]);
    expect(['agents', 'changes', 'files', 'context'].filter((id) => store.fits(id as never))).toEqual([
      'changes',
      'files',
    ]);
    store.showChat('m1', 'p1');
    expect(store.panelShown).toBe('context');
    // Changes outside every repository: the same, and back once there is one.
    let off = true;
    store.panelOff = (id) => off && id === 'changes';
    store.togglePanel('changes');
    expect(store.panelShown).toBe('context');
    off = false;
    store.togglePanel('changes');
    off = true;
    expect([store.available('changes'), store.panelShown, store.column.id]).toEqual([
      false,
      'files',
      'changes',
    ]);
    // Its stand-in closes as a lit button does, and Ctrl+Alt+B brings it again.
    store.togglePanel('files');
    expect([store.panelShown, store.column]).toEqual([null, { id: 'changes', open: false }]);
    store.toggleLastPanel();
    expect(store.panelShown).toBe('files');
    off = false;
    expect(store.panelShown).toBe('changes');
    store.panelOff = null;
  });

  it('never shows beside a page or the Inbox, and is there again after them', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    store.openPanel('agents');
    for (const open of [() => store.open(page(1)), () => store.showInbox()]) {
      open();
      expect([store.place, store.panelShown, store.fits('agents')]).toEqual([null, null, false]);
      store.toggleLastPanel();
      store.togglePanel('files');
      expect(store.column).toEqual({ id: 'agents', open: true });
    }
    store.showChat('m1', 'p1');
    expect(store.panelShown).toBe('agents');
  });

  it('asked for where it cannot show, a panel changes nothing', () => {
    const { store } = make();
    store.open(file('a.rs'));
    store.showNew();
    store.togglePanel('changes');
    store.openPanel('context', { page: 'log' });
    expect([store.active.id, store.panelShown]).toEqual([NEW_TAB, 'changes']);
    expect(store.takePanelFocus('context')).toBeNull();
    expect(store.context.page).toBe('home');
    // A project's panel asked for from a tab without the column: New chat comes on screen with it.
    store.showInbox();
    store.openPanel('files', { find: 'resize' });
    expect([store.active.id, store.panelShown]).toEqual([NEW_TAB, 'files']);
    expect(store.takePanelFocus('files')).toEqual({ find: 'resize' });
    // Without a project nothing can show, and nothing changes.
    const none = new LayoutStore({ storage: null });
    none.restore({ sessions: [], projects: [] });
    expect(none.fits('files')).toBe(false);
    none.togglePanel('files');
    none.toggleLastPanel();
    none.openPanel('changes');
    none.closePanel();
    expect([none.column, none.panelShown]).toEqual([DEFAULT_COLUMN, null]);
  });

  it('a command opens one where the user is: in Git in Git; from a page the last tab with the column comes first', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    store.open(file('a.rs'));
    store.openGit('p1');
    store.openPanel('files', { find: 'resize' });
    expect([store.active.id, store.place, store.panelShown]).toEqual([gitId('p1'), 'git', 'files']);
    // What it was asked for is taken once, by its own panel.
    expect(store.takePanelFocus('context')).toBeNull();
    expect(store.takePanelFocus('files')).toEqual({ find: 'resize' });
    expect(store.takePanelFocus('files')).toBeNull();
    store.activate(file('a.rs').id);
    store.open(page(1));
    store.openPanel('context', { page: 'log' });
    expect([store.active.id, store.panelShown, store.context.page]).toEqual([
      file('a.rs').id,
      'context',
      'log',
    ]);
    store.openGit('p1');
    store.showInbox();
    store.openPanel('agents');
    expect([store.active.id, store.panelShown]).toEqual([gitId('p1'), 'agents']);
  });

  it('in a narrow window floats only when asked for, and a click outside it gives way', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    store.floating = true;
    expect([store.panelShown, store.fits('files')]).toEqual([null, true]);
    store.togglePanel('files');
    expect([store.panelShown, store.floats]).toEqual(['files', true]);
    // A click outside: it gives way, and shows by itself again where it has room.
    store.closePanel();
    expect([store.panelShown, store.column.open]).toEqual([null, null]);
    store.floating = false;
    expect(store.panelShown).toBe('files');
    // The user's own close stays, the window wide or narrow.
    store.togglePanel('files');
    store.floating = true;
    store.floating = false;
    expect(store.panelShown).toBeNull();
    // So does an open: it floats then.
    store.toggleLastPanel();
    store.floating = true;
    expect(store.panelShown).toBe('files');
  });

  it('Send keeps the column as it was beside New chat', () => {
    const { store } = make();
    store.togglePanel('changes');
    store.startChat('fresh', 'p1');
    expect([store.chatId, store.active.kind, store.panelShown]).toEqual(['fresh', 'chat', 'changes']);
    store.showNew();
    store.togglePanel('changes');
    store.startChat('next', 'p1');
    expect(store.panelShown).toBeNull();
  });
});

describe('Git’s graph over the column', () => {
  it('lays the selection’s pane over the user’s while Git shows; back in Git the user’s is there', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    store.openPanel('files');
    store.openGit('p1');
    expect([store.place, store.panelShown]).toEqual(['git', 'files']);
    store.showColumn('commit');
    expect([store.panelShown, store.panelToggled, store.column]).toEqual([
      'commit',
      'commit',
      { id: 'files', open: true },
    ]);
    // Nothing lit while it is laid over: the lit button is the same beside every tab.
    store.showColumn('changes');
    expect([store.panelShown, store.panelLit, store.column.id]).toEqual(['changes', null, 'files']);
    store.activate(CHAT_TAB);
    expect([store.panelShown, store.panelLit]).toEqual(['files', 'files']);
    store.openGit('p1');
    expect([store.panelShown, store.panelLit]).toEqual(['files', 'files']);
  });

  it('a press on a panel’s button takes it away: that panel shows, or the lit one closes the column', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    store.openPanel('changes');
    store.openGit('p1');
    store.showColumn('commit');
    expect([store.panelShown, store.panelLit]).toEqual(['commit', null]);
    store.togglePanel('changes');
    expect([store.panelShown, store.panelLit, store.column]).toEqual([
      'changes',
      'changes',
      { id: 'changes', open: true },
    ]);
    store.showColumn('commit');
    store.togglePanel('files');
    expect([store.panelShown, store.column]).toEqual(['files', { id: 'files', open: true }]);
    // Changes laid over the user's Files lights nothing; its button makes it the user's panel.
    store.showColumn('changes');
    expect([store.panelShown, store.panelLit]).toEqual(['changes', null]);
    store.togglePanel('changes');
    expect([store.panelShown, store.panelLit, store.column]).toEqual([
      'changes',
      'changes',
      { id: 'changes', open: true },
    ]);
    store.togglePanel('changes');
    expect([store.panelShown, store.panelLit, store.column]).toEqual([
      null,
      null,
      { id: 'changes', open: false },
    ]);
  });

  it('laid over a closed column opens it there alone; closing it leaves the column closed', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    store.openGit('p1');
    expect(store.panelShown).toBeNull();
    store.showColumn('commit');
    expect([store.panelShown, store.column.open]).toEqual(['commit', false]);
    store.activate(CHAT_TAB);
    expect(store.panelShown).toBeNull();
    store.openGit('p1');
    store.showColumn('commit');
    store.toggleLastPanel();
    expect([store.panelShown, store.column.open]).toEqual([null, false]);
    // Ctrl+Alt+B opens the user's own.
    store.toggleLastPanel();
    expect(store.panelShown).toBe('files');
    // A command lays Commit details as a click does.
    store.openPanel('commit');
    expect([store.panelShown, store.column]).toEqual(['commit', { id: 'files', open: true }]);
    store.closePanel();
    expect([store.panelShown, store.column.open]).toEqual([null, false]);
  });

  it('follows the selection only while it shows the selection’s own pane', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    store.openPanel('changes');
    store.openGit('p1');
    // The keys: it was mirroring, it follows.
    store.followColumn('changes', 'commit');
    expect([store.panelShown, store.column.id]).toEqual(['commit', 'changes']);
    store.followColumn('commit', 'changes');
    expect(store.panelShown).toBe('changes');
    // On another pane, or closed, it stays as it is.
    store.togglePanel('files');
    store.followColumn('changes', 'commit');
    expect(store.panelShown).toBe('files');
    store.togglePanel('files');
    store.followColumn('files', 'commit');
    expect(store.panelShown).toBeNull();
    // Never beside a chat.
    store.showChat('m1', 'p1');
    store.openPanel('agents');
    store.followColumn('agents', 'changes');
    store.showColumn('changes');
    expect(store.panelShown).toBe('agents');
  });

  it('has its extra only in Git, and Agents and Context only with a chat at the head', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    store.openPanel('agents');
    expect([store.available('commit'), store.fits('commit')]).toEqual([false, false]);
    store.togglePanel('commit');
    store.openPanel('commit');
    store.showColumn('commit');
    expect(store.panelShown).toBe('agents');
    store.showNew();
    store.openGit('p1');
    expect(store.chatId).toBeNull();
    expect(
      ['commit', 'agents', 'changes', 'files', 'context'].filter((id) => store.fits(id as never)),
    ).toEqual(['commit', 'changes', 'files']);
    expect([store.panelShown, store.column.id]).toEqual(['files', 'agents']);
    // Off where it has nothing to be about: the user's column shows.
    store.panelOff = (id) => id === 'commit';
    store.showColumn('commit');
    expect([store.fits('commit'), store.panelShown]).toEqual([false, 'files']);
    store.panelOff = null;
  });

  it('floats where the content has no room for it beside the graph; open or closed as beside a chat', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    store.openPanel('changes');
    store.openGit('p1');
    store.floating = true;
    store.contentWidth = 900;
    // Open, it docks while the graph keeps its room beside it, in a narrow window too.
    expect([GIT_DOCKS_FROM, store.floats, store.panelShown]).toEqual([708, false, 'changes']);
    store.contentWidth = 707;
    expect([store.floats, store.panelShown]).toEqual([true, 'changes']);
    // Closed in a narrow window, docked or not, it gives way: closed beside the chat too, and back by
    // itself once the window is wide.
    store.contentWidth = 900;
    store.closePanel();
    expect([store.panelShown, store.column.open]).toEqual([null, null]);
    store.activate(CHAT_TAB);
    expect([store.floats, store.panelShown]).toEqual([true, null]);
    store.openGit('p1');
    store.contentWidth = 707;
    // A click on a row floats its pane open; a click outside closes it, the column as it was.
    store.showColumn('commit');
    expect(store.panelShown).toBe('commit');
    store.closePanel();
    expect([store.panelShown, store.column.open]).toEqual([null, null]);
    // A button opens the user's, floating; closed by a click outside it gives way.
    store.togglePanel('changes');
    expect([store.floats, store.panelShown]).toEqual([true, 'changes']);
    store.closePanel();
    expect([store.panelShown, store.column.open]).toEqual([null, null]);
    store.contentWidth = 708;
    expect([store.floats, store.panelShown]).toEqual([false, null]);
    store.floating = false;
    expect(store.panelShown).toBe('changes');
    store.activate(CHAT_TAB);
    expect([store.floats, store.panelShown]).toEqual([false, 'changes']);
  });

  it('left open by itself, it is closed beside every tab of a narrow window and open beside every tab of a wide one', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    store.open(file('a.rs'));
    store.openGit('p1');
    store.column = { id: 'files', open: null };
    // Git docks it here, a chat floats it: neither decides whether it shows.
    store.contentWidth = 900;
    for (const floating of [true, false]) {
      store.floating = floating;
      for (const go of [
        () => store.openGit('p1'),
        () => store.activate(file('a.rs').id),
        () => store.activate(CHAT_TAB),
        () => store.openGit('p1'),
      ]) {
        go();
        expect(store.panelShown, `${floating} ${store.active.id}`).toBe(floating ? null : 'files');
      }
    }
  });

  it('is never stored: a reload brings the user’s column back', () => {
    const storage = memory();
    const { store } = make(storage);
    store.showChat('m1', 'p1');
    store.openPanel('files');
    store.openGit('p1');
    store.showColumn('commit');
    store.flush();
    const again = make(storage).store;
    expect([again.active.id, again.column, again.panelShown]).toEqual([
      gitId('p1'),
      { id: 'files', open: true },
      'files',
    ]);
    store.forget();
    expect([store.column, store.panelShown]).toEqual([DEFAULT_COLUMN, null]);
  });
});

describe('the column’s width', () => {
  it('is a fifth of the content by itself, 392 to 480, the same in every place', () => {
    const { store } = make();
    expect([
      store.panelAuto(1440),
      store.panelAuto(1920),
      store.panelAuto(2224),
      store.panelAuto(4000),
    ]).toEqual([392, 392, 445, 480]);
    store.showChat('m1', 'p1');
    store.contentWidth = 2224;
    expect([store.panelWidth, store.panelSize]).toEqual([null, 445]);
    store.openGit('p1');
    expect(store.panelSize).toBe(445);
    store.setPanelWidth(600);
    store.showChat('m1', 'p1');
    expect(store.panelSize).toBe(600);
    store.setPanelWidth(null);
    expect(store.panelSize).toBe(445);
  });

  it('leaves the view a chat’s least width where it docks, the Git graph its least where it floats, and never floats wider than the content', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    store.setPanelWidth(640);
    store.contentWidth = 1168;
    expect(store.panelSize).toBe(640);
    // The centre's 360 and the frame's 8 between the islands.
    store.contentWidth = 828;
    expect(store.panelSize).toBe(460);
    store.contentWidth = 600;
    expect(store.panelSize).toBe(340);
    store.floating = true;
    expect(store.panelSize).toBe(600);
    store.contentWidth = 500;
    expect(store.panelSize).toBe(500);
    // Beside Git the tab gives a floating column its room: the graph keeps 272 and the frame's 8.
    store.openGit('p1');
    store.contentWidth = 700;
    expect([store.floats, store.panelSize]).toEqual([true, 420]);
    store.contentWidth = 644;
    store.setPanelWidth(null);
    expect(store.panelSize).toBe(364);
  });

  it('is stored as dragged; the width it once took by itself reads as by itself', () => {
    const storage = memory();
    const { store } = make(storage);
    store.setPanelWidth(500.4);
    store.flush();
    expect(make(storage).store.panelWidth).toBe(500);
    store.setPanelWidth(null);
    store.flush();
    expect(make(storage).store.panelWidth).toBeNull();
    const old = memory({ [LAYOUT_KEY]: JSON.stringify({ panelWidth: 392 }) });
    expect(make(old).store.panelWidth).toBeNull();
  });
});

describe('a page beside the chat', () => {
  it('shows on a browser tab in a wide window, with the chat on screen', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    store.open(page(1));
    store.setSplit(true);
    expect(store.beside).toBe(false);
    store.contentWidth = 1168;
    expect(store.beside).toBe(true);
    expect(store.chatOnScreen).toBe('m1');
    store.contentWidth = 700;
    expect(store.chatOnScreen).toBeNull();
  });

  it('the chat beside it opened again leaves the page; a chat of another project brings that project’s tabs', () => {
    const { store } = make();
    store.showChat('m1', 'p1');
    store.open(page(1));
    store.contentWidth = 1168;
    store.setSplit(true);
    store.showChat('m1', 'p1');
    expect(store.active.id).toBe('browser:1');
    expect(store.chatOnScreen).toBe('m1');
    store.showChat('m2', 'p2');
    expect(ids(store)).toEqual([CHAT_TAB]);
    expect(store.chatOnScreen).toBe('m2');
    // The page waits among its project's tabs.
    store.showChat('m1', 'p1');
    expect(ids(store)).toEqual([CHAT_TAB, 'browser:1']);
    expect(store.active.id).toBe(CHAT_TAB);
  });
});

describe('storage', () => {
  it('a reload brings back everything the window had, but never a web page or a temporary tab', () => {
    const storage = memory();
    const { store } = make(storage);
    store.showChat('m1', 'p1');
    store.open(file('a.rs'));
    store.openGit('p1');
    store.open(page(1));
    store.close(file('a.rs').id);
    store.open(file('b.rs'));
    store.openPanel('context', { page: 'log' });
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
    expect(again).toMatchObject({
      sideBar: false,
      column: { id: 'context', open: true },
      panelWidth: 500,
      terminalHeight: 300,
    });
    expect(again.split).toBe(true);
    // The open groups stay; the page does not: the panel opens on its home.
    expect(again.context).toEqual({ page: 'home', open: ['mcp'] });
    expect(again.terminalOpen).toBe(false);
    expect(ids(again)).toEqual([NEW_TAB]);
    again.restore(APP);
    expect(ids(again)).toEqual([CHAT_TAB, gitId('p1'), file('b.rs').id]);
    expect(again.chatId).toBe('m1');
    // The Inbox was on screen; the tab before it is.
    expect(again.active.id).toBe(file('b.rs').id);
    again.reopen();
    expect(again.active.id).toBe(file('a.rs').id);
  });

  it('a reload brings back every project’s tabs, and reads once what an earlier version stored', () => {
    const storage = memory();
    const { store } = make(storage);
    store.showChat('m1', 'p1');
    store.open(file('a.rs'));
    store.showChat('m2', 'p2');
    store.openGit('p2');
    store.flush();
    const again = make(storage).store;
    expect(ids(again)).toEqual([CHAT_TAB, gitId('p2')]);
    again.showChat('m1', 'p1');
    expect(ids(again)).toEqual([CHAT_TAB, file('a.rs').id]);
    const old = {
      chatId: 'm1',
      open: [{ ...file('b.rs'), projectId: 'p1' }],
      active: 'chat',
      recent: ['chat'],
    };
    const earlier = make(memory({ [LAYOUT_KEY]: JSON.stringify(old) })).store;
    expect(ids(earlier)).toEqual([CHAT_TAB, file('b.rs').id]);
    // A version with every chat's own tabs: the chats of a project share theirs from here on.
    const perChat = {
      ...old,
      sets: [
        { chatId: 'm2', open: [gitId('p2')].map((id) => ({ id, kind: 'git', projectId: 'p2' })) },
        { chatId: 'm3', open: [file('a.rs'), file('b.rs')].map((t) => ({ ...t, projectId: 'p1' })) },
      ],
    };
    const kept = memory({ [LAYOUT_KEY]: JSON.stringify(perChat) });
    const joined = make(kept).store;
    expect(ids(joined)).toEqual([CHAT_TAB, file('b.rs').id, file('a.rs').id]);
    joined.showChat('m3', 'p1');
    expect(ids(joined)).toEqual([CHAT_TAB, file('b.rs').id, file('a.rs').id]);
    joined.showChat('m2', 'p2');
    expect(ids(joined)).toEqual([CHAT_TAB, gitId('p2')]);
    // Written back as one set per project, and the earlier version's fields are gone.
    joined.flush();
    const raw = kept.getItem(LAYOUT_KEY) ?? 'null';
    const written = JSON.parse(raw) as Record<string, unknown>;
    const sets = (written[SETS_KEY] as { sets: { projectId: string; chatId: string | null }[] }).sets;
    expect(sets.map((x) => [x.projectId, x.chatId])).toEqual([
      ['p2', 'm2'],
      ['p1', 'm3'],
    ]);
    for (const key of ['chatId', 'open', 'active', 'recent', 'closed', 'sets'])
      expect(written, key).not.toHaveProperty(key);
    // Read again, the same tabs come back from the new key alone.
    const read = make(memory({ [LAYOUT_KEY]: raw })).store;
    expect(read.chatId).toBe('m2');
    expect(ids(read)).toEqual([CHAT_TAB, gitId('p2')]);
    read.showChat('m3', 'p1');
    expect(ids(read)).toEqual([CHAT_TAB, file('b.rs').id, file('a.rs').id]);
    // An old field beside the new key is never merged again.
    const both = { ...written, chatId: 'm1', open: [{ ...file('c.rs'), projectId: 'p1' }] };
    const twice = make(memory({ [LAYOUT_KEY]: JSON.stringify(both) })).store;
    expect(ids(twice)).toEqual([CHAT_TAB, gitId('p2')]);
    twice.showChat('m1', 'p1');
    expect(ids(twice)).toEqual([CHAT_TAB, file('b.rs').id, file('a.rs').id]);
  });

  it('a project that is removed takes its own tabs along; only edits the user keeps join the tabs on screen', () => {
    const { store, change } = make();
    store.showChat('m2', 'p2');
    store.open(file('kept.rs', 'p2'));
    store.open(file('x.rs', 'p2'));
    store.openGit('p2');
    store.open(page(1));
    const closed: string[] = [];
    const removed: string[] = [];
    store.closeHooks = {
      hold: (tabs) => tabs.map((t) => t.id).filter((id) => id === file('kept.rs', 'p2').id),
      closed: (tabs) => void closed.push(...tabs.map((t) => t.id)),
      dirty: (id) => id === file('edited.rs').id,
    };
    store.onRemoved = (tabs) => void removed.push(...tabs.map((t) => t.id));
    store.showChat('m1', 'p1');
    store.open(file('edited.rs'));
    change({ projects: [project('p1')], sessions: [chat('m1', 'p1')] });
    expect(ids(store)).toEqual([CHAT_TAB, file('edited.rs').id, file('kept.rs', 'p2').id]);
    // The rest left the window, and the guard and the pages heard it.
    const gone = [file('x.rs', 'p2').id, gitId('p2'), 'browser:1'].sort();
    expect([...closed].sort()).toEqual(gone);
    expect([...removed].sort()).toEqual(gone);
    // None of it comes back with Ctrl+Shift+T among p1's tabs.
    expect(store.closed).toEqual([]);
    // On screen: New chat of a project that is still there takes its place.
    const other = make();
    other.store.showChat('m2', 'p2');
    other.store.open(page(1));
    other.change({ projects: [project('p1')], sessions: [chat('m1', 'p1')] });
    expect(other.store.setProject).toBe('p1');
    expect(ids(other.store)).toEqual([NEW_TAB]);
    expect(other.presets.at(-1)).toBe('p1');
  });

  it('writes one record a little after the last change, and none before the tabs are back', () => {
    const storage = memory();
    const store = new LayoutStore({ storage });
    store.setSideBar(false);
    store.open(file('a.rs'));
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
    store.showChat('m2', 'p2');
    store.open(file('b.rs', 'p2'));
    store.openDoc('m2', 'plan', 'Plan');
    store.showChat('m1', 'p1');
    store.open(file('a.rs'));
    store.flush();
    const back = (lists: Lists) => {
      const next = new LayoutStore({ storage });
      next.follow(lists);
      return next;
    };
    const every = (s: LayoutStore) => s.allTabs.map((t) => t.id);
    const [a, b] = [file('a.rs').id, file('b.rs', 'p2').id];
    expect(ids(back(APP))).toEqual([CHAT_TAB, a]);
    expect(every(back(APP))).toEqual([a, b, 'doc:m2:plan']);
    expect(every(back({ sessions: CHATS, projects: [project('p1')] }))).toEqual([a]);
    const archived = [chat('m1', 'p1', { archived: true }), chat('m2', 'p2')];
    expect(back({ sessions: archived, projects: PROJECTS }).chatId).toBeNull();
    const none = back({ sessions: [], projects: PROJECTS });
    expect([ids(none), every(none)]).toEqual([
      [NEW_TAB, a],
      [a, b],
    ]);
  });

  it('a record with more tabs than a strip holds leaves out files first, never Git, pages or edits', () => {
    const storage = memory();
    const { store } = make(storage);
    store.showChat('m1', 'p1');
    store.closeHooks = { hold: () => [], closed: () => {}, dirty: () => true };
    for (let i = 0; i < 70; i++) store.open(file(`f${i}`));
    const target = { scope: { kind: 'project', id: 'p1' } as const, base: 'C:\\src\\p1', path: 'x.html' };
    const local: TabInput = { id: targetId('browser', target), kind: 'browser', title: 'x', target };
    store.open(local);
    store.open(file('edited'));
    store.openGit('p1');
    expect(store.tabs).toHaveLength(74);
    store.flush();

    const again = new LayoutStore({ storage });
    again.closeHooks = { hold: () => [], closed: () => {}, dirty: (id) => id === file('edited').id };
    again.follow(APP);
    expect(again.tabs).toHaveLength(MAX_TABS);
    expect(again.active.id).toBe(gitId('p1'));
    expect(ids(again)).toEqual(expect.arrayContaining([local.id, file('edited').id, file('f69').id]));
    expect(ids(again)).not.toContain(file('f0').id);
  });

  it('what the user opened while the app loaded stays, and stays on screen', () => {
    const storage = memory();
    const first = make(storage).store;
    first.showChat('m1', 'p1');
    first.open(file('a.rs'));
    first.flush();
    const again = new LayoutStore({ storage });
    again.open(file('early.rs'));
    expect(again.restored).toBe(false);
    again.restore(APP);
    expect(again.restored).toBe(true);
    expect(ids(again)).toEqual([CHAT_TAB, file('a.rs').id, file('early.rs').id]);
    expect(again.active.id).toBe(file('early.rs').id);
    // A chat a notification opened wins over the stored one.
    const clicked = new LayoutStore({ storage });
    clicked.showChat('m2', 'p2');
    clicked.restore(APP);
    expect(clicked.chatId).toBe('m2');
    expect(clicked.active.kind).toBe('chat');
    // New chat the user went to from a chat stays on screen with the project's tabs.
    const fresh = new LayoutStore({ storage });
    fresh.showChat('m2', 'p2');
    fresh.openGit('p2');
    fresh.showNew();
    fresh.restore(APP);
    expect(ids(fresh)).toEqual([NEW_TAB, gitId('p2')]);
    fresh.showChat('m2', 'p2');
    expect(ids(fresh)).toEqual([CHAT_TAB, gitId('p2')]);
    expect(fresh.chatId).toBe('m2');
    // The stored project's tabs wait for it.
    fresh.showChat('m1', 'p1');
    expect(ids(fresh)).toEqual([CHAT_TAB, file('a.rs').id]);
  });

  it('junk in the record reads as an empty window; sizes are kept in their bounds', () => {
    for (const raw of ['', 'null', '[]', '7', '{"open":7,"panel":"todos","context":{"tab":1}}']) {
      const store = make(memory({ [LAYOUT_KEY]: raw })).store;
      expect(ids(store)).toEqual([NEW_TAB]);
      expect(store.column).toEqual(DEFAULT_COLUMN);
      expect(store.context.page).toBe(DEFAULT_CONTEXT.page);
      expect(store.panelWidth).toBeNull();
    }
    const store = make(memory({ [LAYOUT_KEY]: '{"panelWidth":9000,"terminalHeight":2}' })).store;
    expect(store.panelWidth).toBe(PANEL_WIDTH.max);
    expect(store.terminalHeight).toBe(120);
    store.setPanelWidth(1);
    expect(store.panelWidth).toBe(PANEL_WIDTH.min);
  });

  it('reads the column as it was left, and once what an earlier version stored of it', () => {
    const read = (record: unknown) => make(memory({ [LAYOUT_KEY]: JSON.stringify(record) })).store.column;
    expect(read({ column: { id: 'changes', open: null } })).toEqual({ id: 'changes', open: null });
    for (const column of [{ id: 'todos', open: true }, { id: 'commit', open: true }, 'files', 7, { id: 7 }])
      expect(read({ column }), JSON.stringify(column)).toEqual(DEFAULT_COLUMN);
    expect(read({ column: { id: 'agents', open: 'yes' } })).toEqual({ id: 'agents', open: false });
    // Before it was one: the chats' panel, open; closed there, their last one, closed everywhere.
    expect(read({ panel: 'context', lastPanel: 'agents', gitPanel: { id: 'files', open: true } })).toEqual({
      id: 'context',
      open: true,
    });
    expect(read({ panel: null, lastPanel: 'changes', newPanel: { id: 'files', open: true } })).toEqual({
      id: 'changes',
      open: false,
    });
    expect(read({ panel: null, lastPanel: 'commit', gitPanel: { id: 'changes', open: null } })).toEqual(
      DEFAULT_COLUMN,
    );
    expect(read({ panel: 'commit', lastPanel: 'commit' })).toEqual(DEFAULT_COLUMN);
  });

  it('keeps the widths the user gave the parts of views, in their bounds, until one is put back', () => {
    const storage = memory();
    const { store } = make(storage);
    expect(store.paneWidth('settingsList')).toBeNull();
    store.setPaneWidth('settingsList', 300.4);
    store.setPaneWidth('settingsMenu', 9000);
    expect([store.paneWidth('settingsList'), store.paneWidth('settingsMenu')]).toEqual([
      300,
      PANES.settingsMenu.max,
    ]);
    store.setPaneWidth('settingsMenu', 1);
    expect(store.paneWidth('settingsMenu')).toBe(PANES.settingsMenu.min);
    store.setPaneWidth('settingsMenu', null);
    store.flush();
    const again = new LayoutStore({ storage });
    expect(again.panes).toEqual({ settingsList: 300 });
    // What is not a part (the Git tab's commit column and its refs are none any more), or not a
    // width, is left out; what is out of bounds comes back in them.
    const junk = '{"panes":{"settingsList":"wide","settingsMenu":20,"gitColumn":300,"gitRefs":300}}';
    expect(make(memory({ [LAYOUT_KEY]: junk })).store.panes).toEqual({
      settingsMenu: PANES.settingsMenu.min,
    });
    expect(make(memory({ [LAYOUT_KEY]: '{"panes":[300]}' })).store.panes).toEqual({});
    again.forget();
    expect(again.panes).toEqual({});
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
    store.openPanel('context', { page: 'log' });
    store.setPanelWidth(500);
    store.setTerminalHeight(300);
    store.setPaneWidth('settingsList', 300);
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
      column: s.column,
      shown: s.panelShown,
      focus: s.panelFocus('context'),
      width: s.panelWidth,
      terminal: [s.terminalOpen, s.terminalHeight],
      panes: s.panes,
      split: s.split,
      context: s.context,
    });
    expect(all(store)).toEqual(all(fresh));
    // The composer's project again, not the Git tab's.
    store.showInbox();
    expect(store.projectId).toBe('p1');
  });
});

describe('a start that could not read', () => {
  /** What the window had before: a chat, two files and a panel. */
  function stored() {
    const storage = memory();
    const { store } = make(storage);
    store.showChat('m2', 'p2');
    store.open(file('b.rs', 'p2'));
    store.showChat('m1', 'p1');
    store.open(file('a.rs'));
    store.open(file('c.rs'));
    store.openPanel('files');
    store.flush();
    return storage;
  }
  const TABS = [CHAT_TAB, file('a.rs').id, file('c.rs').id];

  const ERROR = { status: 'error', error: { kind: 'storage', message: 'The database is locked' } } as const;
  const refused = async () => ERROR;
  const lost = async () => {
    throw new TypeError('no IPC');
  };
  const good: AppApi = {
    appInfo: refused,
    listSessions: async () => ({ status: 'ok', data: CHATS as SessionListItem_Serialize[] }),
    projectsList: async () => ({ status: 'ok', data: PROJECTS }),
  };

  it.each<[string, Partial<AppApi>]>([
    ['projects answer with an error', { projectsList: refused }],
    ['chats answer with an error', { listSessions: refused }],
    ['core does not answer', { listSessions: lost, projectsList: lost, appInfo: lost }],
  ])('keeps the stored tabs while the %s, and brings them back with a retry', async (_, broken) => {
    const storage = stored();
    const before = storage.map.get(LAYOUT_KEY);
    const api = { ...good, ...broken };
    const app = new AppStore(api);
    const store = new LayoutStore({ storage, hasProject: (id) => app.project(id) !== undefined });
    /** What AppShell does with the lists. */
    const follow = () => {
      if (app.lists) store.follow(app.lists);
    };
    await app.load();
    follow();
    expect(app.lists).toBeNull();
    expect(ids(store)).toEqual([NEW_TAB]);
    // Nothing the user does meanwhile writes over them.
    store.setSideBar(false);
    store.showInbox();
    vi.advanceTimersByTime(10 * SAVE_MS);
    expect(storage.map.get(LAYOUT_KEY)).toBe(before);

    Object.assign(api, good);
    await app.load();
    follow();
    expect(ids(store)).toEqual([...TABS, INBOX_TAB]);
    expect(store.allTabs.map((t) => t.id)).toEqual([...TABS.slice(1), file('b.rs', 'p2').id]);
    expect(store.column).toEqual({ id: 'files', open: true });
    vi.advanceTimersByTime(SAVE_MS);
    const kept = JSON.parse(storage.map.get(LAYOUT_KEY) ?? 'null') as {
      projectTabs: { sets: { chatId: string; open: unknown[] }[] };
    };
    expect(kept).toMatchObject({ sideBar: false, column: { id: 'files', open: true } });
    expect(kept.projectTabs.sets[0]?.chatId).toBe('m1');
    expect(kept.projectTabs.sets[0]?.open).toHaveLength(2);
    // A read that fails later takes nothing away.
    Object.assign(api, broken);
    await Promise.all([app.reloadSessions(), app.reloadProjects()]);
    follow();
    expect(ids(store)).toEqual([...TABS, INBOX_TAB]);
  });
});
