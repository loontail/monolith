// W2-07b: the sidebar's states and counts, the expand-once rule, the "•" for a result not
// yet seen, and honest account rows (roadmap W2-07b "Accept").
import type { Component } from 'svelte';
import { render } from 'svelte/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { rowSignIn } from '$lib/accounts/model';
import { rowState, waitingProjects } from '$lib/chats';
import AccountMenu from '$lib/components/AccountMenu.svelte';
import ChatRow from '$lib/components/ChatRow.svelte';
import Composer from '$lib/components/Composer.svelte';
import Home from '$lib/components/Home.svelte';
import ProjectRow from '$lib/components/ProjectRow.svelte';
import { installDevMocks } from '$lib/dev/mocks';
import type { SessionListItem, Value } from '$lib/ipc/client';
import { notConnected } from '$lib/runtime';
import type { EventsHandler, Runtime } from '$lib/runtime/ports';
import type { ProfileView, Result, SessionEvent } from '$lib/runtime/types';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { accounts, app, settings, ui } from '$lib/stores';
import { SessionsStore } from '$lib/stores/sessions.svelte';
import { UiStore } from '$lib/stores/ui.svelte';
import { chat, project } from '$lib/testing';
import { PROJECT_COUNTS, projectCounts } from './slots';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const show = (component: Component<any>, props: Record<string, unknown> = {}) =>
  render(SlotHarness, { props: { component, props } }).body;
const stateOf = (html: string) => /data-state="([a-z]+)"/.exec(html)?.[1];
const markOf = (html: string) => /data-mark="([a-zA-Z]+)"/.exec(html)?.[1];

const working = { status: { state: 'working' as const } };
const blocked = { status: { state: 'blocked' as const, kind: 'permission' as const } };
const failed = { status: { state: 'failed' as const } };
const exited = { status: { state: 'exited' as const } };

describe('project counts (W2-07b)', () => {
  const chats = [
    chat('w1', 'p1', working),
    chat('w2', 'p1', { status: { state: 'starting' } }),
    chat('n1', 'p1', blocked),
    chat('n2', 'p1', working, 0, { openInteractions: 1 }),
    chat('f1', 'p1', failed),
    chat('x1', 'p1', exited),
    chat('i1', 'p1', exited, 0, { interrupted: true }),
    chat('d1', 'p1'),
  ];

  it('count working, needs-you and failed chats in that list order', () => {
    // W3-01b adds the background sum after them (tested in lib/activity/aggregates.test.ts).
    expect(PROJECT_COUNTS.map((c) => c.id)).toEqual(['waiting', 'working', 'failed', 'background']);
    expect(projectCounts(chats).map((c) => [c.id, c.value])).toEqual([
      ['waiting', 2],
      ['working', 2],
      ['failed', 1],
    ]);
  });

  it('match the chats states with the project collapsed', () => {
    expect(ui.expanded.has('p1')).toBe(false);
    const html = show(ProjectRow, { project: project('p1', 'proj'), chats, totalChats: chats.length });
    expect(html).toContain('data-project-counts');
    // Each count is the number of rows that show that state.
    const rows = chats.map((c) => rowState(c));
    const count = (s: string) => rows.filter((r) => r === s).length;
    expect(html).toContain(`${count('attention')} need you`);
    expect(html).toContain(`${count('working')} working`);
    expect(html).toContain(`${count('error')} failed`);
    // A count hides when it is zero.
    const calm = show(ProjectRow, {
      project: project('p1', 'proj'),
      chats: [chat('w1', 'p1', working)],
      totalChats: 1,
    });
    expect(calm).toContain('1 working');
    expect(calm).not.toContain('need you');
    expect(calm).not.toContain('failed');
  });
});

describe('chat row states (UX-P1-done, ux-audit P1-5)', () => {
  it('has one mark per state (design-system.md 2.10), an idle chat none', () => {
    const marks = [working, blocked, failed, {}].map((extra, n) =>
      markOf(show(ChatRow, { item: chat(`m${n}`, 'p1', extra) })),
    );
    expect(marks).toEqual(['working', 'needsYou', 'failed', 'none']);
  });

  it('shows an exited chat as idle, not done', () => {
    const html = show(ChatRow, { item: chat('x1', 'p1', exited) });
    expect(stateOf(html)).toBe('idle');
    expect(markOf(html)).toBe('none');
    // No mark, so its state is in the row's name only.
    expect(html).toContain('Chat x1, Work, Idle');
    expect(html).not.toContain('Done');
  });

  it('shows a chat an app exit cut as interrupted', () => {
    const html = show(ChatRow, { item: chat('i1', 'p1', exited, 0, { interrupted: true }) });
    expect(stateOf(html)).toBe('interrupted');
    expect(markOf(html)).toBe('failed');
    expect(html).toContain('aria-label="Interrupted: Monolith closed during its turn.');
  });

  it('marks a result not yet seen until the chat opens', () => {
    const item = chat('r1', 'p1');
    expect(stateOf(show(ChatRow, { item }))).toBe('idle');
    ui.resultArrived('r1');
    const html = show(ChatRow, { item });
    expect(stateOf(html)).toBe('result');
    expect(markOf(html)).toBe('result');
    expect(html).toContain('aria-label="New result"');
    ui.openChat('r1', 'p1');
    expect(stateOf(show(ChatRow, { item }))).toBe('idle');
    // The open chat's own result is seen already.
    ui.resultArrived('r1');
    expect(ui.unseen.has('r1')).toBe(false);
    ui.newChat();
  });
});

describe('a waiting chat expands its project once (ux-audit P0-6)', () => {
  it('expands on the start of a waiting episode; a user collapse then stays', () => {
    const store = new UiStore();
    const calm = [chat('a', 'p1'), chat('b', 'p1'), chat('c', 'p2')];
    expect(store.expandWaiting(waitingProjects(calm))).toEqual([]);
    expect(store.expanded.has('p1')).toBe(false);

    // Chat a starts waiting: its collapsed project opens itself.
    const waiting = [chat('a', 'p1', blocked), chat('b', 'p1'), chat('c', 'p2')];
    expect(store.expandWaiting(waitingProjects(waiting))).toEqual(['p1']);
    expect(store.expanded.has('p1')).toBe(true);

    // The user collapses it while a still waits: it stays collapsed, also when b waits too.
    store.toggleExpanded('p1');
    expect(store.expandWaiting(waitingProjects(waiting))).toEqual([]);
    const both = [chat('a', 'p1', blocked), chat('b', 'p1', {}, 0, { openInteractions: 1 }), chat('c', 'p2')];
    expect(store.expandWaiting(waitingProjects(both))).toEqual([]);
    expect(store.expanded.has('p1')).toBe(false);

    // The episode ends when nothing waits; the next wait opens it once more.
    store.expandWaiting(waitingProjects(calm));
    expect(store.expandWaiting(waitingProjects(waiting))).toEqual(['p1']);
    expect(store.expanded.has('p1')).toBe(true);
    expect(store.expanded.has('p2')).toBe(false);
  });

  it('leaves an expanded project as it is', () => {
    const store = new UiStore();
    store.toggleExpanded('p1');
    expect(store.expandWaiting(new Set(['p1']))).toEqual(['p1']);
    expect([...store.expanded]).toEqual(['p1']);
  });
});

describe('a result not yet seen (ux-patterns 1 item 5)', () => {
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
    view.openChat('s1', 'p1');
    expect(view.unseen.has('s1')).toBe(false);
  });

  it('is not set while the user looks at the chat', async () => {
    const { store, view, emit } = setup(true);
    await store.open('s1');
    emit([turn()]);
    expect(view.unseen.has('s1')).toBe(false);
  });
});

describe('honest account rows (profiles.md T2-T4)', () => {
  let views: ProfileView[] = [];
  beforeAll(async () => {
    // The dev mocks' accounts in every sign-in state, removed "Retired" included; their
    // `list_profiles` lists the removed account too, as the real one does.
    await installDevMocks('accounts');
    await app.load();
    await accounts.load();
    views = accounts.views;
  });
  const label = (id: string) => views.find((v) => v.profile.id === id)?.profile.label ?? id;

  it('never lists a removed account or makes it the default', () => {
    expect(app.profiles.some((p) => p.id === 'mockgone')).toBe(true);
    expect(accounts.live.map((v) => v.profile.id)).not.toContain('mockgone');
    expect(accounts.defaultView('mockgone')?.profile.id).toBe('mockwork');
    settings.defaultProfile = 'mockgone';
    const footer = show(AccountMenu);
    expect(footer).toContain('Default for new chats');
    expect(footer).toContain(label('mockwork'));
    expect(footer).not.toContain(label('mockgone'));
    expect(show(Composer)).not.toContain(label('mockgone'));
  });

  it('reads an expired or signed-out account as "Sign in", from the live view', () => {
    // The pinned "Old laptop" is signed out now: its pin does not make it "Signed in".
    const old = views.find((v) => v.profile.id === 'mockold1');
    expect(old?.profile.identityPin).not.toBeNull();
    settings.defaultProfile = 'mockold1';
    const footer = show(AccountMenu);
    expect(footer).toContain(label('mockold1'));
    expect(footer).toContain('data-sign-in="signIn"');
    expect(footer).toContain('>Sign in<');
    expect(footer).not.toContain('Signed in');
    for (const state of ['needsSignIn', 'signedOut', 'mismatch', 'identityChanged'] as const)
      expect(rowSignIn({ signIn: state, removed: false })).toBe('signIn');
    expect(rowSignIn({ signIn: 'signedIn', removed: false })).toBe('signedIn');
    settings.defaultProfile = 'mockwork';
    expect(show(AccountMenu)).toContain('data-sign-in="signedIn"');
  });

  it('names no other account on a state', () => {
    settings.defaultProfile = 'mockold1';
    const footer = show(AccountMenu);
    for (const other of views.filter((v) => v.profile.id !== 'mockold1'))
      expect(footer).not.toContain(other.profile.label);
    const items: SessionListItem[] = [
      chat('n1', 'p1', blocked, 0, { profileLabel: 'Work' }),
      chat('f1', 'p1', failed, 0, { profileLabel: 'Work' }),
    ];
    const row = show(ProjectRow, { project: project('p1'), chats: items, totalChats: 2 });
    for (const other of views.filter((v) => v.profile.label !== 'Work'))
      expect(row).not.toContain(other.profile.label);
  });

  it('shows "Add an account" when only removed accounts remain', () => {
    expect(show(Home)).not.toContain('Add an account to start');
    accounts.views = views.map((v) => ({ ...v, removed: true }));
    try {
      expect(show(Home)).toContain('Add an account to start');
      expect(show(AccountMenu)).toContain('Add account');
      expect(show(AccountMenu)).not.toContain('Default for new chats');
    } finally {
      accounts.views = views;
    }
  });
});
