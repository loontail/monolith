import { describe, expect, it } from 'vitest';
import {
  chatsByProject,
  chatState,
  composerProject,
  chatName,
  forkNumber,
  forkParent,
  LISTED_CHATS,
  listedChats,
  nestForks,
  rowState,
} from './chats';
import { chat, project } from './testing';

describe('chatsByProject', () => {
  it('groups live chats by project, most recent activity first', () => {
    const items = [
      chat('a', 'zeta', {}, 10),
      chat('b', 'alpha', {}, 5),
      chat('c', 'zeta', {}, 20),
      chat('d', 'alpha', { archived: true }, 30),
      chat('e', 'alpha', { createdAt: 7 }, null),
    ];
    const groups = chatsByProject(items);
    expect([...groups.keys()].sort()).toEqual(['alpha', 'zeta']);
    expect(groups.get('zeta')?.map((i) => i.session.id)).toEqual(['c', 'a']);
    // Archived chats never show in the tree; a chat with no events sorts by creation.
    expect(groups.get('alpha')?.map((i) => i.session.id)).toEqual(['e', 'b']);
    expect(chatsByProject([]).size).toBe(0);
  });

  it('lists the five most recent chats, and every one that waits, works or is open', () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      chat(`c${i}`, 'p', { status: { state: 'idle' } }, 100 - i),
    );
    const waiting = chat('old-wait', 'p', { status: { state: 'blocked', kind: 'permission' } }, 2);
    const working = chat('old-work', 'p', { status: { state: 'working' } }, 1);
    const chats = [...many, waiting, working];
    const marks = (c: (typeof chats)[number]) =>
      c === waiting ? ('needsYou' as const) : c === working ? ('working' as const) : null;
    expect(LISTED_CHATS).toBe(5);
    const listed = listedChats(chats, { all: false, openId: 'c8', marks });
    expect(listed.shown.map((c) => c.session.id)).toEqual([
      'c0',
      'c1',
      'c2',
      'c3',
      'c4',
      'c8',
      'old-wait',
      'old-work',
    ]);
    expect(listed.hidden).toBe(6);
    // A new result or a failure is no reason to list an old chat.
    const failed = listedChats(chats, { all: false, openId: null, marks: () => 'failed' });
    expect(failed).toEqual({ shown: chats.slice(0, 5), hidden: 9 });
    expect(listedChats(chats, { all: true, openId: null, marks })).toEqual({ shown: chats, hidden: 0 });
    expect(listedChats(many.slice(0, 2), { all: false, openId: null, marks }).hidden).toBe(0);
  });
});

describe('chatState', () => {
  it('maps session states to what they mean to the user', () => {
    expect(chatState({ state: 'starting' })).toBe('working');
    expect(chatState({ state: 'working' })).toBe('working');
    expect(chatState({ state: 'blocked', kind: 'question' })).toBe('attention');
    expect(chatState({ state: 'failed' })).toBe('error');
    // A chat without a process is idle, not done: its next message resumes it (UX-P1-done).
    expect(chatState({ state: 'exited' })).toBe('idle');
    expect(chatState({ state: 'idle' })).toBe('idle');
  });

  it('gives each row one state, in order of what the user must do', () => {
    const exited = { status: { state: 'exited' as const } };
    expect(rowState(chat('a', 'p', { status: { state: 'working' } }))).toBe('working');
    expect(rowState(chat('a', 'p', { status: { state: 'blocked', kind: 'question' } }))).toBe('attention');
    // An open card needs the user even before the status says so.
    expect(rowState(chat('a', 'p', { status: { state: 'working' } }, 0, { openInteractions: 1 }))).toBe(
      'attention',
    );
    expect(rowState(chat('a', 'p', { status: { state: 'failed' } }, 0, { openInteractions: 1 }))).toBe(
      'error',
    );
    expect(rowState(chat('a', 'p', exited))).toBe('idle');
    expect(rowState(chat('a', 'p', exited, 0, { interrupted: true }))).toBe('interrupted');
    // Only an exited chat can be interrupted (a later run clears it).
    expect(rowState(chat('a', 'p', {}, 0, { interrupted: true }))).toBe('idle');
    expect(rowState(chat('a', 'p'), true)).toBe('result');
    expect(rowState(chat('a', 'p', exited), true)).toBe('result');
    expect(rowState(chat('a', 'p', exited, 0, { interrupted: true }), true)).toBe('interrupted');
    expect(rowState(chat('a', 'p', { status: { state: 'working' } }), true)).toBe('working');
  });
});

describe('composerProject', () => {
  const projects = [project('a', 'a'), project('b', 'b'), project('c', 'c', { missing: true })];

  it('prefers the chosen project, then the most recent chat, then an existing folder', () => {
    const chats = [chat('x', 'b', {}, 50), chat('y', 'a', {}, 10), chat('z', 'c', { archived: true }, 99)];
    expect(composerProject(projects, chats, 'c')?.id).toBe('c');
    expect(composerProject(projects, chats, null)?.id).toBe('b');
    expect(composerProject(projects, chats, 'gone')?.id).toBe('b');
    expect(composerProject(projects, [], null)?.id).toBe('a');
    expect(composerProject([project('m', 'm', { missing: true }), project('n')], [], null)?.id).toBe('n');
    expect(composerProject([], chats, null)).toBeNull();
  });
});

describe('forks', () => {
  const origin = (parent: string, kind: 'branch' | 'handOff' = 'branch', failed = false) => ({
    parent,
    parentProfile: 'work1234',
    parentVendorSession: '00000000-0000-4000-8000-000000000000',
    forkPointSeq: 1,
    parentTitle: `Chat ${parent}`,
    kind,
    at: 0,
    failed,
  });
  const fork = (id: string, parent: string, at: number, extra = {}) =>
    chat(
      id,
      'p1',
      { fork: origin(parent), parentSessionId: parent, createdAt: at, title: `Chat ${parent}`, ...extra },
      at,
    );

  it('are the chats Fork made, not hand-offs nor forks that failed', () => {
    expect(forkParent(fork('f', 'a', 1))).toBe('a');
    expect(forkParent(chat('a', 'p1'))).toBeNull();
    expect(forkParent(chat('h', 'p1', { fork: origin('a', 'handOff') }))).toBeNull();
    expect(forkParent(chat('x', 'p1', { fork: origin('a', 'branch', true) }))).toBeNull();
  });

  it('are numbered among their parent’s forks while they keep its title', () => {
    const first = fork('f1', 'a', 10);
    const second = fork('f2', 'a', 20);
    const other = fork('g', 'b', 5);
    const all = [chat('a', 'p1'), second, first, other];
    expect(forkNumber(first, 'Chat a', all)).toBe(1);
    expect(forkNumber(second, 'Chat a', all)).toBe(2);
    expect(forkNumber(other, 'Chat b', all)).toBe(1);
    // Renamed, or no fork: its own name says enough.
    expect(forkNumber(second, 'Try the other way', all)).toBeNull();
    expect(forkNumber(chat('a', 'p1'), 'Chat a', all)).toBeNull();
  });

  it('are named after their parent as the parent is named, a fork of a fork too', () => {
    const t = (key: string, params?: Record<string, unknown>) =>
      key === 'shell.chat.fork'
        ? `Fork of ${String(params?.title)}`
        : key === 'shell.chat.forkNumber'
          ? `Fork ${String(params?.n)} of ${String(params?.title)}`
          : 'New chat';
    const titles = new Map<string, string>();
    const raw = (c: { session: { id: string; title: string } }) =>
      titles.get(c.session.id) ?? c.session.title;
    const first = fork('f1', 'a', 10);
    const second = fork('f2', 'a', 20);
    // Forked from f1 while f1 still had a's title: its own title and its parent's are a's too.
    const deeper = fork('ff', 'f1', 30, {
      fork: { ...origin('f1'), parentTitle: 'Chat a' },
      title: 'Chat a',
    });
    const all = [chat('a', 'p1', { title: 'Chat a' }), first, second, deeper];
    const name = (c: (typeof all)[number]) => chatName(c, all, raw, t);
    expect(all.map(name)).toEqual(['Chat a', 'Fork of Chat a', 'Fork 2 of Chat a', 'Fork of Fork of Chat a']);
    // A renamed fork names its own forks after its new name; a renamed parent likewise.
    titles.set('f1', 'Try the cache');
    expect(name(first)).toBe('Try the cache');
    expect(name(deeper)).toBe('Fork of Try the cache');
    titles.set('a', 'Login bug');
    expect(name(second)).toBe('Fork 2 of Login bug');
    // A parent the window does not know any more: the title the fork kept.
    expect(chatName(deeper, [deeper], raw, t)).toBe('Fork of Chat a');
    // Chats that fork each other (never made so) still have a name.
    const loop = [fork('x', 'y', 1), fork('y', 'x', 2)];
    expect(loop.map((c) => chatName(c, loop, raw, t))).toEqual([
      'Fork of Fork of Chat x',
      'Fork of Fork of Chat y',
    ]);
    expect(chatName(chat('u', 'p1', { title: ' ' }), [], raw, t)).toBe('New chat');
  });

  it('stand right under their parent, deeper for a fork’s fork; a family stands where its newest is', () => {
    const list = [
      chat('new', 'p1', {}, 50),
      fork('f2', 'a', 40),
      chat('b', 'p1', {}, 30),
      fork('ff', 'f1', 25),
      fork('f1', 'a', 20),
      chat('a', 'p1', {}, 10),
      fork('lost', 'gone', 5),
    ];
    expect(nestForks(list).map(({ chat: c, depth }) => `${c.session.id}:${depth}`)).toEqual([
      'new:0',
      'a:0',
      'f2:1',
      'f1:1',
      'ff:2',
      'b:0',
      'lost:0',
    ]);
    expect(nestForks([])).toEqual([]);
  });
});
