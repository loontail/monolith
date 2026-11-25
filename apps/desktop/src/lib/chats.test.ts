import { describe, expect, it } from 'vitest';
import {
  chatCounts,
  chatsByProject,
  chatState,
  composerProject,
  defaultProfile,
  LISTED_CHATS,
  listedChats,
  projectChatCount,
  rowState,
} from './chats';
import { viewFromProfile } from './accounts/model';
import type { ProfileView } from './runtime/types';
import { nextPrerequisite } from './prerequisites';
import { chat, profile, project } from './testing';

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

  it('counts the inbox, background and archived chats', () => {
    const items = [
      chat('a', 'p', { status: { state: 'blocked', kind: 'permission' } }, 1, { openInteractions: 2 }),
      chat('b', 'p', { status: { state: 'background' } }),
      chat('c', 'p', { archived: true }, 1, { openInteractions: 5 }),
      chat('d', 'q'),
    ];
    expect(chatCounts(items)).toEqual({ inbox: 2, background: 1, archived: 1 });
    expect(chatCounts([])).toEqual({ inbox: 0, background: 0, archived: 0 });
    // Removing a project is refused while any chat, archived or not, belongs to it.
    expect(projectChatCount(items, 'p')).toBe(3);
    expect(projectChatCount(items, 'none')).toBe(0);
  });
});

describe('chatState', () => {
  it('maps session states to what they mean to the user', () => {
    expect(chatState({ state: 'starting' })).toBe('working');
    expect(chatState({ state: 'working' })).toBe('working');
    expect(chatState({ state: 'background' })).toBe('working');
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

describe('profiles', () => {
  it('starts new chats with the saved account unless it was removed (T4)', () => {
    const view = (id: string, signIn: ProfileView['signIn'], removed = false): ProfileView => ({
      ...viewFromProfile(profile(id, id)),
      signIn,
      removed,
    });
    const work = view('work1234', 'signedIn');
    const home = view('home1234', 'signedIn');
    const old = view('old12345', 'signedOut');
    const gone = view('gone5678', 'signedIn', true);
    expect(defaultProfile([work, home], 'home1234')).toBe(home);
    expect(defaultProfile([work, home], null)).toBe(work);
    // A removed account is never the default, saved or not.
    expect(defaultProfile([gone, work], 'gone5678')).toBe(work);
    expect(defaultProfile([gone, work], null)).toBe(work);
    expect(defaultProfile([gone], 'gone5678')).toBeNull();
    // Without a usable saved choice, a signed-in account comes first; a signed-out choice stays.
    expect(defaultProfile([old, home], 'missing1')).toBe(home);
    expect(defaultProfile([old, home], 'old12345')).toBe(old);
    expect(defaultProfile([old], null)).toBe(old);
    expect(defaultProfile([], 'home1234')).toBeNull();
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

describe('nextPrerequisite', () => {
  it('asks for one thing at a time: an account, then a project', () => {
    const live = { removed: false };
    expect(nextPrerequisite([], 0)).toBe('account');
    expect(nextPrerequisite([], 3)).toBe('account');
    expect(nextPrerequisite([live], 0)).toBe('project');
    expect(nextPrerequisite([live, live], 1)).toBeNull();
  });

  it('asks for an account when only removed ones remain (T4)', () => {
    expect(nextPrerequisite([{ removed: true }, { removed: true }], 2)).toBe('account');
    expect(nextPrerequisite([{ removed: true }, { removed: false }], 2)).toBeNull();
  });
});
