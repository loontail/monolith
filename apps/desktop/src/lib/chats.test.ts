import { describe, expect, it } from 'vitest';
import {
  chatCounts,
  chatsByProject,
  chatState,
  composerProject,
  defaultProfile,
  inkOn,
  initials,
  projectChatCount,
  rowState,
  safeColor,
  visibleChats,
  VISIBLE_CHATS,
  waitingProjects,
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

  it('shows five chats, then the rest on request', () => {
    const many = Array.from({ length: 8 }, (_, i) => i);
    expect(VISIBLE_CHATS).toBe(5);
    expect(visibleChats(many, false)).toEqual({ shown: [0, 1, 2, 3, 4], hidden: 3 });
    expect(visibleChats(many, true)).toEqual({ shown: many, hidden: 0 });
    expect(visibleChats([1, 2], false)).toEqual({ shown: [1, 2], hidden: 0 });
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

  it('lists the projects with a waiting chat', () => {
    const items = [
      chat('a', 'p1', { status: { state: 'blocked', kind: 'question' } }),
      chat('b', 'p2', {}, 0, { openInteractions: 2 }),
      chat('c', 'p3', { status: { state: 'blocked', kind: 'question' }, archived: true }),
      chat('d', 'p4', { status: { state: 'working' } }),
    ];
    expect([...waitingProjects(items)].sort()).toEqual(['p1', 'p2']);
    expect(waitingProjects([]).size).toBe(0);
  });
});

describe('profiles', () => {
  it('derives initials for avatars', () => {
    expect(initials('Work')).toBe('W');
    expect(initials('home lab')).toBe('HL');
    expect(initials('  side-project  x ')).toBe('SP');
    expect(initials('Серёжа')).toBe('С');
    expect(initials('   ')).toBe('?');
  });

  it('only lets #rrggbb colours through and picks readable ink', () => {
    expect(safeColor('#4F9FD5')).toBe('#4F9FD5');
    expect(safeColor('red; background: url(https://x)')).toBe('var(--faint)');
    expect(safeColor('url(x)', '#000000')).toBe('#000000');
    expect(inkOn('#ffffff')).toBe('#0a0a0a');
    expect(inkOn('#f5a524')).toBe('#0a0a0a');
    expect(inkOn('#1f2937')).toBe('#fafafa');
    expect(inkOn('nope')).toBe('#fafafa');
  });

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
