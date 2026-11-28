// The side bar: which chats it lists, what their marks and names
// say, and its states. Rendered on the server: what the markup holds.

import { render } from 'svelte/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatMark } from '$lib/attention/marks';
import { commands } from '$lib/ipc/bindings';
import type { SessionListItem, Value } from '$lib/ipc/client';
import { notConnected } from '$lib/runtime';
import type { EventsHandler, Runtime } from '$lib/runtime/ports';
import type { Result, SessionEvent } from '$lib/runtime/types';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { app, keymap, layout, ui } from '$lib/stores';
import { SessionsStore } from '$lib/stores/sessions.svelte';
import { UiStore } from '$lib/stores/ui.svelte';
import { chat, project } from '$lib/testing';
import SideBar from './SideBar.svelte';
import { ROW_PX, rowsInView, sideGroups, sideRows } from './side';

const working = { status: { state: 'working' as const } };
const blocked = { status: { state: 'blocked' as const, kind: 'permission' as const } };
const failed = { status: { state: 'failed' as const } };
const exited = { status: { state: 'exited' as const } };

const show = () => render(SlotHarness, { props: { component: SideBar } }).body;
const textOf = (html: string) =>
  html
    .replace(/<!--[\s\S]*?-->/gu, '')
    .replace(/<(?:[^>"]|"[^"]*")+>/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
const all = (html: string, name: string) =>
  [...html.matchAll(new RegExp(`${name}="([^"]*)"`, 'gu'))].map((m) => m[1] ?? '');
/** The markup of one row, as a button or a plain line. */
function row(html: string, name: string): string {
  const found = [...html.matchAll(/<button\b[\s\S]*?<\/button>/gu)].find((m) =>
    m[0].includes(`data-side-row="${name}"`),
  );
  if (!found) throw new Error(`no row ${name}`);
  return found[0];
}

const groups = (
  chats: readonly SessionListItem[],
  options: {
    expanded?: string[];
    all?: string[];
    openId?: string | null;
    marks?: Record<string, ChatMark>;
  } = {},
) =>
  sideGroups({
    projects: [project('p1', 'atlas'), project('p2', 'billing', { missing: true })],
    chats,
    openId: options.openId ?? null,
    expanded: new Set(options.expanded ?? ['p1', 'p2']),
    allShown: new Set(options.all ?? []),
    mark: (c) => options.marks?.[c.session.id] ?? null,
  });

/** Chats of p1, c1 the most recent. */
const many = (n: number) => Array.from({ length: n }, (_, i) => chat(`c${i + 1}`, 'p1', {}, 1000 - i));

describe('what the side bar lists', () => {
  it('is the five most recent chats, and every one that needs the user, works or is open', () => {
    const marks = { c7: 'needsYou', c9: 'working', c8: 'result', c11: 'failed' } as const;
    const [atlas] = groups(many(12), { marks, openId: 'c10' });
    expect(atlas?.shown.map((c) => c.session.id)).toEqual(['c1', 'c2', 'c3', 'c4', 'c5', 'c7', 'c9', 'c10']);
    expect(atlas?.more).toBe('all');
  });

  it('lists a sixth chat that waits', () => {
    const [atlas] = groups(many(6), { marks: { c6: 'needsYou' } });
    expect(atlas?.shown).toHaveLength(6);
    expect(atlas?.more).toBeNull();
  });

  it('folds the rest away again, unless nothing would be hidden', () => {
    expect(groups(many(7), { all: ['p1'] })[0]).toMatchObject({ more: 'fewer' });
    expect(groups(many(5), { all: ['p1'] })[0]?.more).toBeNull();
    const marks = { c6: 'working', c7: 'needsYou' } as const;
    expect(groups(many(7), { all: ['p1'], marks })[0]?.more).toBeNull();
  });

  it('shows the strongest mark of a collapsed project, and of an expanded one none', () => {
    const marks = { c1: 'result', c2: 'failed', c3: 'working' } as const;
    expect(groups(many(6), { expanded: [], marks })[0]).toMatchObject({ mark: 'working', shown: [] });
    expect(groups(many(6), { expanded: [], marks: { ...marks, c6: 'needsYou' } })[0]?.mark).toBe('needsYou');
    expect(groups(many(6), { marks })[0]?.mark).toBeNull();
  });

  it('leaves archived chats out', () => {
    const chats = [...many(2), chat('gone', 'p1', { archived: true }, 2000)];
    expect(groups(chats)[0]?.shown.map((c) => c.session.id)).toEqual(['c1', 'c2']);
    expect(groups([chat('gone', 'p1', { archived: true })])[0]?.empty).toBe(true);
  });

  it('is rows of one height, in the order they stand', () => {
    const ids = (list: ReturnType<typeof groups>) => sideRows(list).map((row) => row.id);
    expect(ids(groups(many(6)))).toEqual([
      'project:p1',
      'chat:c1',
      'chat:c2',
      'chat:c3',
      'chat:c4',
      'chat:c5',
      'more:p1',
      'project:p2',
      'missing:p2',
      'empty:p2',
    ]);
    expect(ids(groups(many(6), { expanded: [] }))).toEqual(['project:p1', 'project:p2']);
  });

  it('draws the rows in view and a few around them', () => {
    expect(rowsInView(400, 0, 620)).toEqual([0, 28]);
    expect(rowsInView(400, 100 * ROW_PX, 620)).toEqual([92, 128]);
    expect(rowsInView(400, 399 * ROW_PX, 620)).toEqual([391, 400]);
    expect(rowsInView(3, 0, 620)).toEqual([0, 3]);
    // A list that became shorter than it was scrolled.
    expect(rowsInView(3, 100 * ROW_PX, 620)).toEqual([3, 3]);
    expect(rowsInView(0, 0, 620)).toEqual([0, 0]);
  });
});

describe('the side bar', () => {
  beforeEach(() => {
    app.projects = [project('p1', 'atlas')];
    app.sessions = [];
    app.loaded = true;
    app.chatsRead = app.projectsRead = true;
    ui.expanded.clear();
    ui.expanded.add('p1');
    ui.unseen.clear();
  });
  afterEach(() => {
    if (layout.chatId) layout.dropChat(layout.chatId);
    app.projects = [];
    app.sessions = [];
    app.loaded = app.chatsRead = app.projectsRead = false;
    ui.expanded.clear();
    ui.allShown.clear();
    vi.restoreAllMocks();
  });

  it('counts the chats that need the user beside Inbox, in its name too', () => {
    app.sessions = [chat('n1', 'p1', blocked), chat('n2', 'p1', working, 0, { openInteractions: 3 })];
    expect(row(show(), 'inbox')).toContain('aria-label="Inbox, 2 chats need you"');
    expect(textOf(row(show(), 'inbox'))).toBe('Inbox 2');
    app.sessions = [chat('n1', 'p1', blocked)];
    expect(row(show(), 'inbox')).toContain('aria-label="Inbox, 1 chat needs you"');
    app.sessions = [chat('n1', 'p1', { ...blocked, archived: true })];
    expect(row(show(), 'inbox')).toContain('aria-label="Inbox"');
    expect(textOf(row(show(), 'inbox'))).toBe('Inbox');
    app.sessions = Array.from({ length: 120 }, (_, i) => chat(`n${i}`, 'p1', blocked));
    expect(textOf(row(show(), 'inbox'))).toBe('Inbox 99+');
  });

  it('shows the keys of Search as they are bound', async () => {
    // A core that keeps the keys: what it does not keep goes back.
    const kept = vi.spyOn(commands, 'settingsSet').mockResolvedValue({ status: 'ok', data: null });
    vi.spyOn(commands, 'settingsGetAll').mockResolvedValue({ status: 'ok', data: {} });
    expect(textOf(row(show(), 'search'))).toBe('Search Ctrl K');
    await keymap.put({ search: null });
    expect(kept).toHaveBeenLastCalledWith('ui.keymap', { search: null });
    expect(textOf(row(show(), 'search'))).toBe('Search');
    await keymap.reset();
    expect(textOf(row(show(), 'search'))).toBe('Search Ctrl K');
  });

  it('has one mark per state, with its name; an idle chat has none', () => {
    app.sessions = [
      chat('w', 'p1', working, 5),
      chat('n', 'p1', blocked, 4),
      chat('f', 'p1', failed, 3),
      chat('x', 'p1', exited, 2),
      chat('i', 'p1', exited, 1, { interrupted: true }),
    ];
    const html = show();
    const markOf = (id: string) => all(row(html, `chat:${id}`), 'data-mark')[0];
    expect(['w', 'n', 'f', 'x', 'i'].map(markOf)).toEqual([
      'working',
      'needsYou',
      'failed',
      'none',
      'failed',
    ]);
    expect(row(html, 'chat:w')).toContain('aria-label="Working"');
    expect(row(html, 'chat:n')).toContain('aria-label="Needs you"');
    expect(row(html, 'chat:f')).toContain('aria-label="Failed"');
    expect(row(html, 'chat:i')).toContain('aria-label="Interrupted: Monolith closed during its turn"');
  });

  it('lists a fork right under its parent, deeper, with the fork’s sign and a name of its own', () => {
    const origin = {
      parent: 'a',
      parentProfile: 'work1234',
      parentVendorSession: '00000000-0000-4000-8000-000000000000',
      forkPointSeq: 1,
      parentTitle: 'Review notes',
      kind: 'branch' as const,
      at: 0,
      failed: false,
    };
    app.sessions = [
      chat('b', 'p1', { title: 'Other work' }, 9),
      chat('f', 'p1', { title: 'Review notes', fork: origin, parentSessionId: 'a', createdAt: 8 }, 8),
      chat('g', 'p1', { title: 'Review notes', fork: origin, parentSessionId: 'a', createdAt: 9 }, 7),
      chat('a', 'p1', { title: 'Review notes' }, 1),
    ];
    const html = show();
    expect(all(html, 'data-side-row').filter((id) => id.startsWith('chat:'))).toEqual([
      'chat:b',
      'chat:a',
      'chat:f',
      'chat:g',
    ]);
    expect(textOf(row(html, 'chat:a'))).toBe('Review notes');
    expect(textOf(row(html, 'chat:f'))).toBe('Fork of Review notes');
    expect(textOf(row(html, 'chat:g'))).toBe('Fork 2 of Review notes');
    expect(row(html, 'chat:f')).toContain('data-chat-fork="true"');
    expect(row(html, 'chat:f')).toContain('padding-left: 44px');
    expect(row(html, 'chat:a')).not.toContain('data-chat-fork');
  });

  it('marks a result not yet seen until the user leaves its chat', () => {
    app.sessions = [chat('r1', 'p1')];
    const mark = () => all(row(show(), 'chat:r1'), 'data-mark')[0];
    expect(mark()).toBe('none');
    ui.resultArrived('r1');
    expect(mark()).toBe('result');
    expect(row(show(), 'chat:r1')).toContain('aria-label="New result"');
    ui.openChat('r1', 'p1');
    ui.look('r1', true);
    expect(mark()).toBe('result');
    ui.look(null, true);
    expect(mark()).toBe('none');
  });

  it('shows every chat’s account and nothing to act on it with', () => {
    app.sessions = [
      chat('a', 'p1', { title: 'Review' }, 1, { profileLabel: 'Claude Work' }),
      chat('b', 'p1', { title: ' ' }),
    ];
    const html = show();
    const name = row(html, 'chat:a');
    expect(name).toContain('aria-label="Claude Work"');
    expect(name).toContain('data-letters="W"');
    // A chat without a title reads as one.
    expect(textOf(row(html, 'chat:b'))).toBe('New chat');
    // Two rows of chats, and none has a button in it.
    expect(all(html, 'data-chat-row')).toEqual(['a', 'b']);
    for (const id of ['a', 'b']) expect(row(html, `chat:${id}`).match(/<button/gu)).toHaveLength(1);
    expect(html).not.toMatch(/aria-haspopup/u);
  });

  it('selects the row of the chat on screen, not of one behind another tab', () => {
    app.sessions = [chat('a', 'p1'), chat('b', 'p1')];
    // The window has its tabs.
    layout.restore({ sessions: app.sessions, projects: app.projects });
    ui.openChat('a', 'p1');
    expect(row(show(), 'chat:a')).toContain('aria-current="page"');
    expect(row(show(), 'chat:b')).not.toContain('aria-current');
    layout.openGit('p1');
    expect(row(show(), 'chat:a')).not.toContain('aria-current');
    layout.close('git:p1');
    layout.showInbox();
    expect(row(show(), 'chat:a')).not.toContain('aria-current');
    expect(row(show(), 'inbox')).toContain('aria-current="page"');
    layout.showNew();
    expect(row(show(), 'new')).toContain('aria-current="page"');
    layout.forget();
  });

  it('is one tab stop in its list: the chat on screen, else the first row', () => {
    app.sessions = [chat('a', 'p1', {}, 2), chat('b', 'p1', {}, 1)];
    const stops = () =>
      [...show().matchAll(/<button\b[^>]*>/gu)]
        .filter((m) => /data-side-row="(?:project|chat):/u.test(m[0]) && m[0].includes('tabindex="0"'))
        .map((m) => all(m[0], 'data-side-row')[0]);
    expect(stops()).toEqual(['project:p1']);
    ui.openChat('b', 'p1');
    expect(stops()).toEqual(['chat:b']);
  });

  it('says what is the case: loading, failed, no project, no chat, no folder', () => {
    app.loaded = false;
    expect(textOf(show())).toContain('Projects Loading…');
    // Nothing is on screen yet, so no row says it is.
    expect(show()).not.toContain('aria-current');
    app.loaded = true;
    app.projectsRead = false;
    expect(textOf(show())).toContain('Chats and projects could not be read Try again');
    // A core that never answered is the centre's to say, with its own Try again.
    app.unreachable = true;
    expect(textOf(show())).not.toMatch(/could not be read|Try again|Loading/u);
    expect(textOf(show())).toContain('Projects');
    app.unreachable = false;
    app.projectsRead = true;
    app.projects = [];
    expect(textOf(row(show(), 'add'))).toBe('Add project');
    app.projects = [project('p1', 'atlas')];
    expect(textOf(show())).toContain('atlas No chats yet');
    app.projects = [project('p1', 'atlas', { missing: true })];
    app.sessions = [chat('a', 'p1')];
    expect(textOf(show())).toContain('atlas Folder not found Chat a');
  });

  it('shows names that files and chats gave themselves as plain text', () => {
    app.projects = [project('p1', `at${String.fromCodePoint(0x202e)}las`)];
    app.sessions = [chat('a', 'p1', { title: '<b>x</b>\n' })];
    const html = show();
    expect(textOf(row(html, 'project:p1'))).toBe('at las');
    expect(row(html, 'chat:a')).toContain('&lt;b>x&lt;/b>');
  });
});

describe('a result not yet seen', () => {
  let seq = 0;
  const ev = (kind: string, payload: Record<string, Value> = {}, extra: Partial<SessionEvent> = {}) => {
    seq += 1;
    return {
      seq,
      ts: 1_000 + seq,
      sessionId: 's1',
      turnId: null,
      itemId: null,
      kind: { type: 'other', value: kind },
      payload,
      source: 'stream',
      raw: null,
      ...extra,
    } as SessionEvent;
  };
  const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });
  const turn = () => ev('turnCompleted', { durationMs: 10, numTurns: 1, usage: {} });

  function setup(isOpen: boolean) {
    let handler: EventsHandler = () => {};
    const rt: Runtime = {
      ...notConnected,
      available: true,
      replayMarker: true,
      sessions: {
        ...notConnected.sessions,
        attachEvents: vi.fn(async (_id, _after, onEvents) => {
          handler = onEvents;
          // The stored history replays first: its finished turn is not news.
          onEvents([ev('statusChanged', { state: 'idle' }), turn()]);
          onEvents([
            ev('replayDone', { lastSeq: 0, running: true, options: null }, { seq: 0, source: 'app' }),
          ]);
          return ok(true);
        }),
      },
      interactions: { ...notConnected.interactions, open: vi.fn(async () => ok([])) },
    };
    const view = new UiStore();
    if (isOpen) view.openChat('s1', 'p1');
    const store = new SessionsStore(
      () => rt,
      {
        reloadSessions: vi.fn(async () => {}),
        patchSession: vi.fn(),
        projectOf: () => 'p1',
        resultArrived: (id) => view.resultArrived(id),
      },
      (run) => void run,
    );
    return { store, view, emit: (batch: SessionEvent[]) => handler(batch) };
  }

  it('comes from a live finished turn of a chat that is not open', async () => {
    const { store, view, emit } = setup(false);
    await store.open('s1');
    expect(view.unseen.has('s1')).toBe(false);
    emit([ev('statusChanged', { state: 'working' }), turn(), ev('statusChanged', { state: 'idle' })]);
    expect(view.unseen.has('s1')).toBe(true);
    // Opened, it keeps its dot until the user leaves it.
    view.openChat('s1', 'p1');
    view.look('s1', true);
    expect(view.unseen.has('s1')).toBe(true);
    view.look(null, true);
    expect(view.unseen.has('s1')).toBe(false);
  });

  it('is not set while the user looks at the chat', async () => {
    const { store, view, emit } = setup(true);
    await store.open('s1');
    emit([turn()]);
    expect(view.unseen.has('s1')).toBe(false);
  });
});
