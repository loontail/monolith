// The side bar: which projects its switcher lists, which chats its list shows and in which order,
// what their marks and names say, and its states. Rendered on the server: what the markup holds.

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
import {
  inboxCount,
  inboxRows,
  projectMarks,
  rowHeight,
  rowsInView,
  rowTops,
  shownProject,
  sideRows,
  switchProjects,
  waitingByProject,
  type SideRow,
} from './side';
import { side } from './sideState.svelte';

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
/** The markup of one row, as a button. */
function row(html: string, name: string): string {
  const found = [...html.matchAll(/<button\b[\s\S]*?<\/button>/gu)].find((m) =>
    m[0].includes(`data-side-row="${name}"`),
  );
  if (!found) throw new Error(`no row ${name}`);
  return found[0];
}

const ATLAS = project('p1', 'atlas');
const rows = (
  chats: readonly SessionListItem[],
  options: { pinned?: string[]; marks?: Record<string, ChatMark>; missing?: boolean } = {},
) =>
  sideRows({
    project: options.missing ? { ...ATLAS, missing: true } : ATLAS,
    chats,
    pinned: options.pinned ?? [],
    mark: (c) => options.marks?.[c.session.id] ?? null,
  });
const ids = (list: readonly { readonly id: string }[]) => list.map((r) => r.id);

/** Chats of p1, c1 the most recent. */
const many = (n: number) => Array.from({ length: n }, (_, i) => chat(`c${i + 1}`, 'p1', {}, 1000 - i));

describe('the projects', () => {
  const projects = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id) => project(id, id));
  const used = (order: string[]) => order.map((id, i) => chat(`${id}-chat`, id, {}, 100 - i));

  it('in the switcher: the pinned ones in their order, then every other one by use', () => {
    const listed = switchProjects({ projects, pinned: ['g', 'b'], chats: used(['c', 'a', 'h']) });
    expect(ids(listed.pinned)).toEqual(['g', 'b']);
    // Then the ones without chats, in the core's order.
    expect(ids(listed.recent)).toEqual(['c', 'a', 'h', 'd', 'e', 'f']);
    // A pin of a project there is not is none.
    expect(switchProjects({ projects, pinned: ['gone'], chats: [] }).pinned).toEqual([]);
  });

  it('finds every project by what is typed of its name, in the same order', () => {
    const named = [project('w', 'web-admin'), project('x', 'atlas'), project('y', 'Admin tools')];
    const listed = switchProjects({ projects: named, pinned: ['y'], chats: [], query: ' ADMIN ' });
    expect([ids(listed.pinned), ids(listed.recent)]).toEqual([['y'], ['w']]);
    expect(switchProjects({ projects: named, pinned: [], chats: [], query: 'zzz' }).recent).toEqual([]);
  });

  it('archived chats say nothing of when a project was used', () => {
    const chats = [chat('x', 'h', { archived: true }, 999), chat('y', 'b', {}, 5)];
    expect(switchProjects({ projects, pinned: [], chats }).recent[0]?.id).toBe('b');
  });

  it('counts the chats that need the user by project', () => {
    const waiting = [chat('n1', 'a'), chat('n2', 'b'), chat('n3', 'a')];
    expect(Object.fromEntries(waitingByProject(waiting))).toEqual({ a: 2, b: 1 });
  });

  it('marks a project with the strongest of its chats: needs you, failed, works, a new result', () => {
    const chats = [
      chat('w', 'a'),
      chat('f', 'a'),
      chat('r', 'b'),
      chat('w2', 'b'),
      chat('n', 'c'),
      chat('f2', 'c'),
      chat('gone', 'd', { archived: true }),
    ];
    const marks: Record<string, ChatMark> = {
      w: 'working',
      f: 'failed',
      r: 'result',
      w2: 'working',
      n: 'needsYou',
      f2: 'failed',
      gone: 'needsYou',
    };
    const got = projectMarks(chats, (c) => marks[c.session.id] ?? null);
    // A failure outranks work for a project (a tab puts work first).
    expect(Object.fromEntries(got)).toEqual({ a: 'failed', b: 'working', c: 'needsYou' });
  });

  it('lists the project picked, else the one in view, else the first pinned, else the first', () => {
    expect(shownProject(projects, 'c', 'd', ['e'])?.id).toBe('c');
    expect(shownProject(projects, 'gone', 'd', ['e'])?.id).toBe('d');
    expect(shownProject(projects, null, null, ['e'])?.id).toBe('e');
    expect(shownProject(projects, null, null, [])?.id).toBe('a');
    expect(shownProject([], null, null, [])).toBeNull();
  });
});

describe('the Inbox', () => {
  const marks: Record<string, ChatMark> = {
    f: 'failed',
    r: 'result',
    r2: 'result',
    w: 'working',
    n: 'needsYou',
  };
  const inbox = (chats: readonly SessionListItem[], waiting: readonly SessionListItem[]) =>
    inboxRows({ chats, waiting, mark: (c) => marks[c.session.id] ?? null });

  it('lists what needs the user, what stopped and what finished unread, over every project', () => {
    const n = chat('n', 'p1', {}, 1);
    const chats = [
      chat('w', 'p1', {}, 9),
      chat('r', 'p2', {}, 5),
      chat('f', 'p1', {}, 3),
      chat('r2', 'p1', {}, 7),
      chat('old', 'p2', { archived: true }, 99),
      n,
    ];
    const list = inbox(chats, [n]);
    expect(ids(list)).toEqual([
      'label:needsYou:inbox',
      'chat:n',
      'label:stopped:inbox',
      'chat:f',
      'label:unread:inbox',
      'chat:r2',
      'chat:r',
    ]);
    // Every tile has its second line and its project's square.
    expect(list.filter((r) => r.kind === 'chat').every((r) => r.kind === 'chat' && r.inbox && r.reason)).toBe(
      true,
    );
    expect(rowHeight(list[1] as SideRow)).toBe(46);
    expect(inboxCount(list)).toEqual({ chats: 4, projects: 2 });
  });

  it('says that nothing needs the user, and leaves out the groups that have nothing', () => {
    expect(ids(inbox([chat('w', 'p1')], []))).toEqual(['calm:inbox']);
    expect(ids(inbox([chat('f', 'p1')], []))).toEqual(['label:stopped:inbox', 'chat:f']);
    expect(inboxCount(inbox([], []))).toEqual({ chats: 0, projects: 0 });
  });
});

describe('the list', () => {
  it('is every chat of the project, the most recent first, archived ones under Archived N', () => {
    const chats = [
      ...many(12),
      chat('gone', 'p1', { archived: true }, 2000),
      chat('older', 'p1', { archived: true }, 10),
      chat('theirs', 'p2', { archived: true }, 10),
      chat('other', 'p2', {}, 3000),
    ];
    const list = rows(chats);
    expect(ids(list)).toEqual([
      'label:chats:p1',
      ...many(12).map((c) => `chat:${c.session.id}`),
      'archived:p1',
    ]);
    expect(list.at(-1)).toMatchObject({ kind: 'archived', count: 2, open: false });
    // Open, they stand under it, the most recent first.
    const open = sideRows({ project: ATLAS, chats, pinned: [], mark: () => null, archived: true });
    expect(ids(open).slice(-3)).toEqual(['archived:p1', 'chat:gone', 'chat:older']);
    expect(ids(rows([chat('gone', 'p1', { archived: true })]))).toEqual([
      'label:chats:p1',
      'empty:p1',
      'archived:p1',
    ]);
    // Without archived chats there is no such row.
    expect(ids(rows(many(1)))).toEqual(['label:chats:p1', 'chat:c1']);
  });

  it('puts the pinned chats first, in their order, under Pinned, and the others under Chats', () => {
    expect(ids(rows(many(4), { pinned: ['c3', 'gone', 'c1'] }))).toEqual([
      'label:pinned:p1',
      'chat:c3',
      'chat:c1',
      'label:chats:p1',
      'chat:c2',
      'chat:c4',
    ]);
    // Every chat pinned: no "Chats".
    expect(ids(rows(many(1), { pinned: ['c1'] }))).toEqual(['label:pinned:p1', 'chat:c1']);
  });

  it('says first that the folder is gone', () => {
    expect(ids(rows(many(1), { missing: true }))).toEqual(['missing:p1', 'label:chats:p1', 'chat:c1']);
  });

  it('has a second line only for a chat that needs the user or stopped', () => {
    const marks = { c1: 'needsYou', c2: 'failed', c3: 'working', c4: 'result' } as const;
    const list = rows(many(5), { marks });
    const chats = list.filter((r) => r.kind === 'chat');
    expect(chats.map((r) => [r.id, r.reason])).toEqual([
      ['chat:c1', true],
      ['chat:c2', true],
      ['chat:c3', false],
      ['chat:c4', false],
      ['chat:c5', false],
    ]);
    expect(list.map(rowHeight)).toEqual([26, 46, 46, 30, 30, 30]);
  });

  it('draws the rows in view and a few around them', () => {
    const { tops, total } = rowTops(rows(many(400)).filter((r) => r.kind === 'chat'));
    expect(total).toBe(400 * 32 - 2);
    expect(rowsInView(tops, 0, 620)).toEqual([0, 28]);
    expect(rowsInView(tops, 100 * 32, 620)).toEqual([92, 128]);
    expect(rowsInView(tops, 399 * 32, 620)).toEqual([391, 400]);
    expect(rowsInView(tops.slice(0, 3), 0, 620)).toEqual([0, 3]);
    expect(rowsInView([], 0, 620)).toEqual([0, 0]);
    // Rows of two heights: the second line moves what comes after it.
    const two = rowTops(rows(many(3), { marks: { c1: 'needsYou' } }).filter((r) => r.kind === 'chat'));
    expect(two.tops).toEqual([0, 48, 80]);
  });
});

describe('the side bar', () => {
  beforeEach(() => {
    app.projects = [project('p1', 'atlas')];
    app.sessions = [];
    app.loaded = true;
    app.chatsRead = app.projectsRead = true;
    ui.unseen.clear();
    side.picked = null;
  });
  afterEach(() => {
    if (layout.chatId) layout.dropChat(layout.chatId);
    app.projects = [];
    app.sessions = [];
    app.loaded = app.chatsRead = app.projectsRead = false;
    side.picked = null;
    layout.setSideBar(true);
    vi.restoreAllMocks();
  });

  it('counts the chats that need the user beside Inbox, in its name too', () => {
    app.sessions = [chat('n1', 'p1', blocked), chat('n2', 'p1', working, 0, { openInteractions: 3 })];
    expect(row(show(), 'inbox')).toContain('aria-label="Inbox, 2 chats need you"');
    expect(show()).toContain('aria-label="2"');
    app.sessions = [chat('n1', 'p1', blocked)];
    expect(row(show(), 'inbox')).toContain('aria-label="Inbox, 1 chat needs you"');
    app.sessions = [chat('n1', 'p1', { ...blocked, archived: true })];
    expect(row(show(), 'inbox')).toContain('aria-label="Inbox"');
    app.sessions = Array.from({ length: 120 }, (_, i) => chat(`n${i}`, 'p1', blocked));
    expect(textOf(show())).toContain('99+');
  });

  it('shows the keys of Search as they are bound', async () => {
    // A core that keeps the keys: what it does not keep goes back.
    const kept = vi.spyOn(commands, 'settingsSet').mockResolvedValue({ status: 'ok', data: null });
    vi.spyOn(commands, 'settingsGetAll').mockResolvedValue({ status: 'ok', data: {} });
    expect(row(show(), 'search')).toContain('aria-keyshortcuts="Control+K"');
    await keymap.put({ search: null });
    expect(kept).toHaveBeenLastCalledWith('ui.keymap', { search: null });
    expect(row(show(), 'search')).not.toContain('aria-keyshortcuts');
    await keymap.reset();
    expect(row(show(), 'search')).toContain('aria-keyshortcuts="Control+K"');
  });

  it('starts every chat’s tile with its status, with its name; an idle chat’s slot is empty', () => {
    app.sessions = [
      chat('w', 'p1', working, 5),
      chat('n', 'p1', blocked, 4),
      chat('f', 'p1', failed, 3),
      chat('x', 'p1', exited, 2),
      chat('i', 'p1', exited, 1, { interrupted: true }),
    ];
    const html = show();
    const statusOf = (id: string) => all(row(html, `chat:${id}`), 'data-chat-status')[0];
    const drawnOf = (id: string) => all(row(html, `chat:${id}`), 'data-mark');
    expect(['w', 'n', 'f', 'x', 'i'].map(statusOf)).toEqual([
      'working',
      'needsYou',
      'failed',
      'none',
      'failed',
    ]);
    // A spinner, an amber dot, a red dot; nothing at rest.
    expect(['w', 'n', 'f', 'x', 'i'].map(drawnOf)).toEqual([
      ['working'],
      ['needsYou'],
      ['failed'],
      [],
      ['failed'],
    ]);
    expect(row(html, 'chat:w')).toContain('aria-label="Working"');
    expect(row(html, 'chat:n')).toContain('aria-label="Needs you"');
    expect(row(html, 'chat:f')).toContain('aria-label="Failed"');
    expect(row(html, 'chat:i')).toContain('aria-label="Interrupted: Monolith closed during its turn"');
    // The account is no ring of the status any more.
    expect(html).not.toContain('data-ring');
  });

  it('says why a chat needs the user or stopped, on a second line, and of the others nothing: no time', () => {
    app.sessions = [
      chat('n', 'p1', blocked, 4),
      chat('i', 'p1', exited, 3, { interrupted: true }),
      chat('w', 'p1', working, 2),
    ];
    const html = show();
    const reason = (id: string) =>
      textOf(row(html, `chat:${id}`).match(/data-chat-reason[^>]*>([^<]*)</u)?.[1] ?? '');
    // Its cards are not read here: what it asks stands in general words.
    expect(reason('n')).toBe('Needs you');
    expect(reason('i')).toBe('Interrupted: Monolith closed during its turn');
    expect(row(html, 'chat:w')).not.toContain('data-chat-reason');
    // Its title alone: the tile says no time.
    expect(textOf(row(html, 'chat:w'))).toBe('Chat w');
    for (const id of ['n', 'i', 'w'])
      expect(textOf(row(html, `chat:${id}`))).not.toMatch(/\d+(m|h|d|w|mo|y)\b|\bnow\b/u);
  });

  it('lists a fork right under its parent, with the fork’s sign and a name of its own', () => {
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
    const title = (id: string) => textOf(row(html, `chat:${id}`));
    expect(title('a')).toBe('Review notes');
    expect(title('f')).toBe('Fork of Review notes');
    expect(title('g')).toBe('Fork 2 of Review notes');
    expect(row(html, 'chat:f')).toContain('data-chat-fork="true"');
    expect(row(html, 'chat:a')).not.toContain('data-chat-fork');
    // The sign stands after the status (which stays in its column), before the title.
    const fork = row(html, 'chat:f');
    const sign = fork.indexOf('aria-hidden="true"><svg');
    expect(sign).toBeGreaterThan(fork.indexOf('data-chat-status'));
    expect(sign).toBeLessThan(fork.search(/>\s*Fork of Review notes\s*</u));
    expect(row(html, 'chat:a')).not.toContain('aria-hidden="true"><svg');
  });

  it('marks a result not yet seen until the user leaves its chat: amber news, named a new result', () => {
    app.sessions = [chat('r1', 'p1')];
    const mark = () => all(row(show(), 'chat:r1'), 'data-chat-mark')[0];
    const status = () => all(row(show(), 'chat:r1'), 'data-chat-status')[0];
    expect([mark(), status()]).toEqual([undefined, 'none']);
    ui.resultArrived('r1');
    expect([mark(), status()]).toEqual(['result', 'needsYou']);
    expect(row(show(), 'chat:r1')).toContain('aria-label="New result"');
    expect(row(show(), 'chat:r1')).not.toContain('aria-label="Needs you"');
    ui.openChat('r1', 'p1');
    ui.look('r1', true);
    expect(mark()).toBe('result');
    ui.look(null, true);
    expect([mark(), status()]).toEqual([undefined, 'none']);
  });

  it('ends every chat’s tile with its account, and has nothing to act on it with until the pointer is on it', () => {
    app.sessions = [
      chat('a', 'p1', { title: 'Review' }, 1, { profileLabel: 'Claude Work' }),
      chat('b', 'p1', { title: ' ' }),
      chat('c', 'p1', { title: 'Home', profileId: 'home1234' }, 2, { profileLabel: 'Home' }),
    ];
    const html = show();
    const name = row(html, 'chat:a');
    expect(name).toContain('aria-label="Claude Work"');
    expect(name).toContain('data-letters="W"');
    // Each tile's own account, after its title, also where it is the one the others share.
    expect(['a', 'b', 'c'].map((id) => all(row(html, `chat:${id}`), 'data-account-avatar'))).toEqual([
      ['work1234'],
      ['work1234'],
      ['home1234'],
    ]);
    expect(name.indexOf('data-account-avatar')).toBeGreaterThan(name.indexOf('Review'));
    // A chat without a title reads as one.
    expect(textOf(row(html, 'chat:b'))).toBe('New chat');
    expect(all(html, 'data-chat-row')).toEqual(['c', 'a', 'b']);
    // The tile is one button; its menu comes beside it under the pointer (side.dom.test.ts).
    for (const id of ['a', 'b', 'c']) expect(row(html, `chat:${id}`).match(/<button/gu)).toHaveLength(1);
    expect(all(html, 'data-chat-menu')).toEqual([]);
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
        .filter((m) => /data-side-row="chat:/u.test(m[0]) && m[0].includes('tabindex="0"'))
        .map((m) => all(m[0], 'data-side-row')[0]);
    expect(stops()).toEqual(['chat:a']);
    ui.openChat('b', 'p1');
    expect(stops()).toEqual(['chat:b']);
  });

  it('heads the list with the switcher of its project, and how many chats of the others need the user', () => {
    app.projects = [project('p1', 'atlas'), project('p2', 'billing-api')];
    app.sessions = [chat('a', 'p1', working, 2), chat('b', 'p2', blocked, 1)];
    const html = show();
    // One project: the switcher's, no rail.
    expect(all(html, 'data-project-head')).toHaveLength(1);
    expect(all(html, 'data-rail-project')).toEqual([]);
    const head = row(html, 'project');
    expect(all(head, 'data-project-head')).toEqual(['p1']);
    expect(head).toContain('aria-label="atlas"');
    expect(head).toContain('aria-haspopup="dialog"');
    expect(head).toContain('data-letters="A"');
    expect(head).toContain('aria-label="1 chat in another project needs you"');
    // Under it New chat, Search and Inbox, then the chats; Settings at the foot.
    expect(all(html, 'data-side-row').filter((id) => !id.startsWith('chat:'))).toEqual([
      'toggle',
      'project',
      'new',
      'search',
      'inbox',
      'settings',
    ]);
    // The list is the project's in view, or the one picked.
    expect(html).toContain('data-chat-row="a"');
    side.picked = 'p2';
    const other = show();
    expect(all(row(other, 'project'), 'data-project-head')).toEqual(['p2']);
    expect(other).toContain('data-chat-row="b"');
    expect(other).not.toContain('data-chat-row="a"');
    // Its own chat that needs the user is no other project's.
    expect(other).not.toContain('in another project');
  });

  it('folded, is gone: no rail, no toggle of its own, no brand', () => {
    app.projects = [project('p1', 'atlas'), project('p2', 'billing-api')];
    app.sessions = [chat('a', 'p1', working, 2), chat('b', 'p2', blocked, 1)];
    layout.setSideBar(false);
    const html = show();
    expect(html).not.toContain('data-side-bar');
    expect(html).not.toContain('data-side-toggle');
    expect(html).not.toContain('data-brand');
    expect(all(html, 'data-side-row')).toEqual([]);
  });

  it('says what is the case: loading, failed, no project, no chat, no folder', () => {
    app.loaded = false;
    expect(textOf(show())).toContain('Loading…');
    // Nothing is on screen yet, so no row says it is.
    expect(show()).not.toContain('aria-current');
    app.loaded = true;
    app.projectsRead = false;
    expect(textOf(show())).toContain('Chats and projects could not be read Try again');
    // A core that never answered is the centre's to say, with its own Try again.
    app.unreachable = true;
    expect(textOf(show())).not.toMatch(/could not be read|Try again|Loading/u);
    app.unreachable = false;
    app.projectsRead = true;
    app.projects = [];
    expect(textOf(row(show(), 'add'))).toBe('Add project');
    app.projects = [project('p1', 'atlas')];
    expect(textOf(show())).toContain('atlas C:\\src\\p1 New chat');
    expect(textOf(show())).toContain('No chats yet');
    app.projects = [project('p1', 'atlas', { missing: true })];
    app.sessions = [chat('a', 'p1')];
    expect(textOf(show())).toContain('Folder not found Chats Chat a');
  });

  it('shows names that files and chats gave themselves as plain text', () => {
    app.projects = [project('p1', `at${String.fromCodePoint(0x202e)}las`)];
    app.sessions = [chat('a', 'p1', { title: '<b>x</b>\n' })];
    const html = show();
    expect(html).toContain('aria-label="at las"');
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
    const hooks = {
      reloadSessions: vi.fn(async () => {}),
      patchSession: vi.fn(),
      projectOf: () => 'p1',
      resultArrived: (id: string) => view.resultArrived(id),
    };
    const store = new SessionsStore(
      () => rt,
      hooks,
      (run) => void run,
    );
    return { store, view, hooks, emit: (batch: SessionEvent[]) => handler(batch) };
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

  it('comes from a background agent or command that ended, not one the user stopped', async () => {
    const { store, view, emit } = setup(false);
    await store.open('s1');
    const ended = (status: string, more: Record<string, unknown> = {}) =>
      ev('taskEnded', { taskId: 'b1', status, summary: 'done', ...more });
    emit([ended('stopped')]);
    emit([ended('completed', { ambient: true })]);
    expect(view.unseen.has('s1')).toBe(false);
    emit([ended('completed')]);
    expect(view.unseen.has('s1')).toBe(true);
  });

  it('is not set while the user looks at the chat', async () => {
    const { store, view, emit } = setup(true);
    await store.open('s1');
    emit([turn()]);
    expect(view.unseen.has('s1')).toBe(false);
  });

  it('gives way to a live turn refused at a limit, which the next prompt or turn end clears', async () => {
    const { store, hooks, emit } = setup(false);
    await store.open('s1');
    const stops = () =>
      hooks.patchSession.mock.calls.flatMap(([, patch]) => ('limitStop' in patch ? [patch.limitStop] : []));
    // The replay is history: the core's list already says it.
    expect(stops()).toEqual([]);
    const limit = { resetsAt: 1_800_000_000_000, window: 'five_hour' };
    emit([ev('turnFailed', { subtype: 'success', cause: 'limit', limit, message: '', interrupted: false })]);
    emit([ev('userPrompt', { text: 'go on', attachments: [] })]);
    emit([ev('turnFailed', { subtype: 'success', cause: 'limit', limit: null, message: '' })]);
    emit([turn()]);
    emit([ev('turnFailed', { subtype: 'error_during_execution', interrupted: true, message: '' })]);
    expect(stops()).toEqual([limit, null, { resetsAt: null, window: null }, null, null]);
  });
});
