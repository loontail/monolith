// W3-11 Accept (roadmap): a notification click only opens the chat or the card; the UI sends
// W3-11 Accept (roadmap): a notification click only opens the chat or the card; the UI sends
// no text for a notification (the core builds it from ids); "finished" is not sent while an agent
// runs, and is sent while a dev server does; the sign-in warning starts 10 days before
// `loginExpiresAt` and escalates after the earlier date. AI-4: the core is told how many chats
// wait, whether something works and what is not saved; it alone decides whether the user is at the
// window, so a limit's reset is a notice exactly when Windows did not say it; a click without a
// chat opens the Inbox. Plus the W3-01b follow-up: after a reload the chats that still run are
// attached, with reads only.

import { describe, expect, it, vi } from 'vitest';
import { chatEvent, type ChatEvent } from '$lib/chat/events';
import type { Value } from '$lib/ipc/client';
import { notConnected } from '$lib/runtime';
import type { EventsHandler, Runtime } from '$lib/runtime/ports';
import type { LimitReset, NotifyKind, Result, SessionEvent } from '$lib/runtime/types';
import { AttentionStore, type AttentionDeps } from '$lib/stores/attention.svelte';
import { LiveSession, SessionsStore } from '$lib/stores/sessions.svelte';
import { chat } from '$lib/testing';
import { needsYouChats } from './inbox';
import {
  LOGIN_EARLY_MS,
  LOGIN_WARN_MS,
  anyWorking,
  headlineWindow,
  loginExpiry,
  warns,
  windowShort,
} from './model';

const ok = <T>(data: T) => ({ status: 'ok', data }) as Result<T>;
const DAY = 24 * 60 * 60 * 1000;

let seq = 0;
function ev(sessionId: string, kind: string, payload: Record<string, Value> = {}): SessionEvent {
  seq += 1;
  return {
    seq,
    ts: 1_000 + seq,
    sessionId,
    turnId: null,
    itemId: null,
    kind: { type: 'other', value: kind },
    payload,
    source: 'stream',
    raw: null,
  };
}

/** A permission card whose input holds a command, a path and the user's words. */
const card = (sessionId: string, id: string): Record<string, Value> => ({
  request: {
    id,
    sessionId,
    itemId: null,
    kind: { type: 'permission' },
    title: 'Bash',
    payload: {
      toolName: 'Bash',
      toolInput: { command: 'rm -rf C:\\Users\\<user>\\secrets', description: 'wipe my secret notes' },
    },
    options: [
      { id: 'allow-once', label: 'Allow once', kind: 'allowOnce', scope: null, detail: null, scopes: [] },
    ],
    form: null,
    expiresAt: null,
  },
});
const turn = (sessionId: string, extra: Record<string, Value> = {}) =>
  ev(sessionId, 'turnCompleted', { durationMs: 10, usage: {}, ...extra });
const status = (sessionId: string, state: string) => ev(sessionId, 'statusChanged', { state });
const taskStarted = (sessionId: string, taskId: string, kind = 'agent') =>
  ev(sessionId, 'taskStarted', { taskId, kind, depth: 1, background: true, ambient: false });
const liveSet = (sessionId: string, ids: string[], kind = 'agent', ambient = 0) =>
  ev(sessionId, 'backgroundTasksChanged', {
    tasks: ids.map((taskId) => ({ taskId, kind, description: taskId })),
    ambient,
  });

/**
 * A session store on a runtime that records every call by name (so a test sees that nothing
 * else ran), with an attention store observing it.
 */
function world(over: Partial<AttentionDeps> = {}) {
  const calls: string[] = [];
  const handlers = new Map<string, EventsHandler>();
  const notified: { kind: NotifyKind; sessionId: string; requestId: string | null; args: unknown[] }[] = [];
  const record = (name: string) => async () => {
    calls.push(name);
    return ok(null);
  };
  let activated: ((t: { sessionId: string | null; requestId: string | null }) => void) | null = null;
  let limitReset: ((r: LimitReset) => void) | null = null;
  let openInbox: (() => void) | null = null;
  const rt: Runtime = {
    ...notConnected,
    available: true,
    replayMarker: false,
    sessions: {
      ...Object.fromEntries(Object.keys(notConnected.sessions).map((k) => [k, record(`sessions.${k}`)])),
      attachEvents: vi.fn(async (id: string, _after: number, onEvents: EventsHandler) => {
        calls.push(`sessions.attachEvents:${id}`);
        handlers.set(id, onEvents);
        return ok(true);
      }),
      options: vi.fn(async () => {
        calls.push('sessions.options');
        return { status: 'error', error: { kind: 'notFound', code: null, message: '' } } as Result<never>;
      }),
    } as unknown as Runtime['sessions'],
    interactions: {
      open: vi.fn(async () => {
        calls.push('interactions.open');
        return ok([]);
      }),
      answer: vi.fn(async () => {
        calls.push('interactions.answer');
        return ok(null);
      }),
    },
    attention: {
      notify: vi.fn(
        async (kind: NotifyKind, sessionId: string, requestId: string | null, ...rest: unknown[]) => {
          calls.push(`attention.notify:${kind}`);
          notified.push({ kind, sessionId, requestId, args: [kind, sessionId, requestId, ...rest] });
          return ok('shown' as const);
        },
      ),
      state: vi.fn(async (needsYou: number, working: boolean, unsaved: number) => {
        calls.push(`attention.state:${needsYou},${working},${unsaved}`);
        return ok(null);
      }),
      onActivated: (handler: NonNullable<typeof activated>) => {
        activated = handler;
        return () => (activated = null);
      },
      onLimitReset: (handler: NonNullable<typeof limitReset>) => {
        limitReset = handler;
        return () => (limitReset = null);
      },
      onOpenInbox: (handler: NonNullable<typeof openInbox>) => {
        openInbox = handler;
        return () => (openInbox = null);
      },
    } as unknown as Runtime['attention'],
  };
  const store = new SessionsStore(
    () => rt,
    { reloadSessions: vi.fn(async () => {}), patchSession: vi.fn(), projectOf: () => 'p1' },
    (run) => run(),
  );
  const opened: string[] = [];
  const shown: string[] = [];
  const inbox: string[] = [];
  const limitNotices: LimitReset[] = [];
  const deps: AttentionDeps = {
    rt: () => rt,
    enabled: () => true,
    agentsRunning: (id) => store.activity.agentsRunning(id),
    openChat: (id) => id !== 'gone' && opened.push(id) > 0,
    showCard: (id) => shown.push(id),
    nextWaiting: () => null,
    openInbox: () => inbox.push('inbox'),
    limitNotice: (reset) => limitNotices.push(reset),
    ...over,
  };
  const attention = new AttentionStore(deps);
  store.observe(attention);
  const emit = (id: string, ...batch: SessionEvent[]) => handlers.get(id)?.(batch);
  return {
    rt,
    calls,
    notified,
    store,
    attention,
    opened,
    shown,
    inbox,
    limitNotices,
    emit,
    click: (sessionId: string | null, requestId: string | null) => activated?.({ sessionId, requestId }),
    limitReset: (reset: LimitReset) => limitReset?.(reset),
    trayInbox: () => openInbox?.(),
  };
}

async function running(w: ReturnType<typeof world>, id: string) {
  await w.store.open(id);
  w.emit(id, ev(id, 'processStarted', { pid: 1 }), status(id, 'idle'));
}

describe('notifications: needs you and finished (W3-11)', () => {
  it('a card that opens notifies once, by ids only', async () => {
    const w = world();
    await running(w, 's1');
    w.emit('s1', status('s1', 'working'), ev('s1', 'interactionOpened', card('s1', 'r1')));
    w.emit('s1', ev('s1', 'interactionOpened', card('s1', 'r1')));
    await Promise.resolve();
    expect(w.notified.map((n) => [n.kind, n.sessionId, n.requestId])).toEqual([['needsYou', 's1', 'r1']]);
    // The UI sends no text: only the kind and the ids reach the core, which builds the text
    // (notifications.rs: the chat's name and the tool, never a command, path or prompt).
    for (const n of w.notified) {
      expect(n.args).toEqual(['needsYou', 's1', 'r1']);
      expect(JSON.stringify(n.args)).not.toMatch(/rm -rf|secrets|wipe|<user>|Bash/u);
    }
  });

  it('asks whatever the page thinks of its focus: the core answers for the window', async () => {
    // A page that starts behind another window holds its focus, and one whose preview frame or
    // browser pane was clicked has lost it: neither says where the user is.
    const page = { hasFocus: () => true, visibilityState: 'visible' };
    vi.stubGlobal('document', page);
    try {
      const w = world();
      await running(w, 's1');
      for (const focus of [true, false]) {
        page.hasFocus = () => focus;
        w.emit('s1', ev('s1', 'interactionOpened', card('s1', `r-${focus}`)));
      }
      await Promise.resolve();
      expect(w.notified.map((n) => n.requestId)).toEqual(['r-true', 'r-false']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('nothing while a switch is off, or from a replay', async () => {
    const off = world({ enabled: () => false });
    await running(off, 's2');
    off.emit('s2', ev('s2', 'interactionOpened', card('s2', 'r2')), turn('s2'), status('s2', 'idle'));
    // A chat whose history replays: history, not news.
    const replay = world();
    const session = new LiveSession('s3');
    session.replaying = true;
    for (const raw of [ev('s3', 'interactionOpened', card('s3', 'r3')), turn('s3'), status('s3', 'idle')])
      replay.attention.onEvent(session, chatEvent(raw) as ChatEvent);
    await Promise.resolve();
    expect([...off.notified, ...replay.notified]).toEqual([]);
  });

  it('"finished" waits while an agent runs, and comes when the last one ends', async () => {
    const w = world();
    await running(w, 's1');
    w.emit(
      's1',
      status('s1', 'working'),
      taskStarted('s1', 'a1'),
      liveSet('s1', ['a1']),
      turn('s1'),
      status('s1', 'idle'),
    );
    await Promise.resolve();
    expect(w.notified).toEqual([]);
    // The agent ends: the live set is empty, the chat is idle: now it finished.
    w.emit('s1', ev('s1', 'taskEnded', { taskId: 'a1', status: 'completed' }), liveSet('s1', []));
    await Promise.resolve();
    expect(w.notified.map((n) => [n.kind, n.requestId])).toEqual([['finished', null]]);
    // Once per turn.
    w.emit('s1', liveSet('s1', []));
    await Promise.resolve();
    expect(w.notified).toHaveLength(1);
  });

  it('"finished" comes while a dev server, a watcher or a schedule goes on', async () => {
    const w = world();
    await running(w, 's1');
    w.emit(
      's1',
      status('s1', 'working'),
      taskStarted('s1', 'bash_1', 'shell'),
      liveSet('s1', ['bash_1'], 'shell'),
      turn('s1'),
      status('s1', 'idle'),
    );
    await Promise.resolve();
    expect(w.notified.map((n) => n.kind)).toEqual(['finished']);
    // The next turn with the server still there, a watcher of the CLI's own and a cron.
    w.emit(
      's1',
      status('s1', 'working'),
      taskStarted('s1', 'mon_1', 'monitor'),
      liveSet('s1', ['bash_1', 'mon_1'], 'monitor', 1),
      ev('s1', 'scheduleChanged', { reason: 'scheduled', jobs: [{ id: 'cron:1', source: 'cron' }] }),
      turn('s1'),
      status('s1', 'idle'),
    );
    await Promise.resolve();
    expect(w.notified.map((n) => n.kind)).toEqual(['finished', 'finished']);
    expect(w.store.activity.backgroundOf('s1').running).toBe(2);
  });

  it('"finished" waits for every other kind of work', async () => {
    for (const kind of ['agent', 'workflow', 'mcp', 'remote', 'other']) {
      const w = world();
      await running(w, 's1');
      w.emit(
        's1',
        status('s1', 'working'),
        taskStarted('s1', 't1', kind),
        liveSet('s1', ['t1'], kind),
        turn('s1'),
        status('s1', 'idle'),
      );
      await Promise.resolve();
      expect(w.notified, kind).toEqual([]);
      w.emit('s1', ev('s1', 'taskEnded', { taskId: 't1', status: 'completed' }), liveSet('s1', []));
      await Promise.resolve();
      expect(
        w.notified.map((n) => n.kind),
        kind,
      ).toEqual(['finished']);
    }
  });

  it('"finished" waits for the turn that delivers a background result, then comes once', async () => {
    const w = world();
    await running(w, 's1');
    const cli = (state: string) => ev('s1', 'sessionStateChanged', { state });
    w.emit(
      's1',
      cli('running'),
      status('s1', 'working'),
      taskStarted('s1', 'a1'),
      liveSet('s1', ['a1']),
      turn('s1'),
      status('s1', 'idle'),
    );
    // The agent ends; the CLI is still running: it delivers the result in a turn of its own.
    w.emit('s1', ev('s1', 'taskEnded', { taskId: 'a1', status: 'completed' }), liveSet('s1', []));
    await Promise.resolve();
    expect(w.notified).toEqual([]);
    w.emit(
      's1',
      status('s1', 'working'),
      turn('s1', { origin: { kind: 'task-notification' } }),
      status('s1', 'idle'),
      cli('idle'),
    );
    await Promise.resolve();
    expect(w.notified.map((n) => n.kind)).toEqual(['finished']);
  });

  it('"finished" waits for a queued turn and is not sent for a failed one or a waiting card', async () => {
    const w = world();
    await running(w, 's1');
    // A queued message keeps the chat working after the first result.
    w.emit('s1', status('s1', 'working'), turn('s1', { queuedTurns: 1 }));
    await Promise.resolve();
    expect(w.notified).toEqual([]);
    w.emit('s1', turn('s1'), status('s1', 'idle'));
    await Promise.resolve();
    expect(w.notified.map((n) => n.kind)).toEqual(['finished']);
    // A failed turn is not "finished"; a turn that ends on an open card says "needs you" only.
    w.emit('s1', status('s1', 'working'), ev('s1', 'turnFailed', { subtype: 'error' }), status('s1', 'idle'));
    w.emit('s1', status('s1', 'working'), ev('s1', 'interactionOpened', card('s1', 'r9')), turn('s1'));
    w.emit('s1', status('s1', 'idle'));
    await Promise.resolve();
    expect(w.notified.map((n) => n.kind)).toEqual(['finished', 'needsYou']);
  });
});

describe('a notification click only opens (brief 8.4, C4)', () => {
  it('opens the chat and shows the card; no answer, send or other call is reachable', async () => {
    const w = world();
    await running(w, 's1');
    w.emit('s1', ev('s1', 'interactionOpened', card('s1', 'r1')));
    w.attention.listen();
    const before = w.calls.length;
    w.click('s1', 'r1');
    w.click('s2', null);
    await Promise.resolve();
    expect(w.opened).toEqual(['s1', 's2']);
    expect(w.shown).toEqual(['r1']);
    expect(w.inbox).toEqual([]);
    // Without a chat (a limit's reset, the chat is not known), with one that is gone, and from the
    // tray: the Inbox.
    w.click(null, null);
    w.click('gone', 'r9');
    w.trayInbox();
    expect(w.inbox).toHaveLength(3);
    expect(w.shown).toEqual(['r1']);
    expect(w.calls.slice(before)).toEqual([]);
    expect(w.calls).not.toContain('interactions.answer');
    expect(w.store.get('s1')?.openCards.map((c) => c.status)).toEqual(['open']);
    w.attention.stop();
    w.click('s1', 'r1');
    w.trayInbox();
    expect(w.opened).toHaveLength(2);
    expect(w.inbox).toHaveLength(3);
  });

  it('the attention sources hold no answer or send path', () => {
    const sources = import.meta.glob<string>(['../stores/attention.svelte.ts', './model.ts'], {
      query: '?raw',
      import: 'default',
      eager: true,
    });
    expect(Object.keys(sources)).toHaveLength(2);
    for (const [file, text] of Object.entries(sources)) {
      const code = text
        .split('\n')
        .filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*'))
        .join('\n');
      for (const forbidden of [
        '.answer(',
        'interactions.',
        '.send(',
        'sendText',
        'interrupt',
        'stopTask',
        'setting',
      ]) {
        expect(code.includes(forbidden), `${file}: ${forbidden}`).toBe(false);
      }
    }
  });
});

describe('what the core is told (W3-11, AI-4)', () => {
  it('counts the chats that need the user, as the Inbox lists them, not their cards', async () => {
    const w = world();
    await running(w, 's1');
    w.emit(
      's1',
      ev('s1', 'interactionOpened', card('s1', 'r1')),
      ev('s1', 'interactionOpened', card('s1', 'r2')),
    );
    const chats = [
      chat('s1', 'p1', {}, 0, { openInteractions: 2 }),
      chat('s2', 'p1', { status: { state: 'blocked', kind: 'question' } }),
      chat('s3', 'p1', { archived: true }, 0, { openInteractions: 4 }),
      chat('s4', 'p1', { status: { state: 'working' } }),
    ];
    // Two cards of one chat are one chat; an archived chat never counts.
    expect(needsYouChats(chats, (id) => w.store.get(id)).map((c) => c.session.id)).toEqual(['s2', 's1']);
  });

  it('something works while a turn or an agent runs; a command or a watcher alone does not', () => {
    const at = (state: string) => chat('s1', 'p1', { status: { state } as never });
    const agents = (n: number) => () => n;
    expect(anyWorking([], agents(1))).toBe(false);
    expect(anyWorking([at('idle'), at('exited'), at('blocked')] as never, agents(0))).toBe(false);
    expect(anyWorking([at('idle'), at('working')] as never, agents(0))).toBe(true);
    expect(anyWorking([at('starting')] as never, agents(0))).toBe(true);
    expect(anyWorking([at('idle')] as never, agents(1))).toBe(true);
  });

  it('is told once per change, with whole numbers', async () => {
    const w = world();
    await running(w, 's1');
    w.emit(
      's1',
      ev('s1', 'interactionOpened', card('s1', 'r1')),
      ev('s1', 'interactionOpened', card('s1', 'r2')),
    );
    const count = () => {
      const open = w.store.get('s1')?.openCards.length ?? 0;
      const listed = chat('s1', 'p1', {}, 0, { openInteractions: open });
      return needsYouChats([listed], (id) => w.store.get(id)).length;
    };
    w.attention.sync(count(), false, 0);
    w.attention.sync(count(), false, 0);
    // One card answered: the chat still waits, nothing changed.
    w.emit('s1', ev('s1', 'interactionAnswered', { requestId: 'r1', optionId: 'allow-once' }));
    w.attention.sync(count(), false, 0);
    w.emit('s1', ev('s1', 'interactionAnswered', { requestId: 'r2', optionId: 'allow-once' }));
    w.attention.sync(count(), true, 0);
    w.attention.sync(count(), true, 2);
    w.attention.sync(-1, true, 2.9);
    await Promise.resolve();
    expect(w.calls.filter((c) => c.startsWith('attention.state'))).toEqual([
      'attention.state:1,false,0',
      'attention.state:0,true,0',
      'attention.state:0,true,2',
    ]);
  });

  it('is told again when the core did not hear it', async () => {
    const w = world();
    const state = vi.mocked(w.rt.attention.state);
    state.mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'platform', code: null, message: 'no window' },
    });
    const settled = () => new Promise((r) => setTimeout(r));
    for (let i = 0; i < 3; i++) {
      w.attention.sync(1, false, 0);
      await settled();
    }
    expect(state.mock.calls).toEqual([
      [1, false, 0],
      [1, false, 0],
    ]);
  });
});

describe('a limit that has reset (AI-4, C5)', () => {
  const reset: LimitReset = {
    profileId: 'work1234',
    label: 'Claude Work',
    window: null,
    sessionId: 's1',
    notice: false,
  };

  it('is a notice exactly when the core says that Windows did not say it', () => {
    // The page's own focus, its visibility and its copy of the switch play no part.
    const w = world({ enabled: () => false });
    w.attention.listen();
    w.limitReset(reset);
    expect(w.limitNotices).toEqual([]);
    w.limitReset({ ...reset, window: 'Opus', notice: true });
    expect(w.limitNotices).toEqual([{ ...reset, window: 'Opus', notice: true }]);
    expect(w.calls).toEqual([]);
    expect([...w.opened, ...w.inbox]).toEqual([]);
  });
});

describe('the next chat that needs you (Ctrl+J)', () => {
  it('opens the chat and shows its card, or the Inbox when none waits; it answers nothing', () => {
    let next: { id: string; requestId: string | null } | null = { id: 's1', requestId: 'r1' };
    const w = world({ nextWaiting: () => next });
    w.attention.openNext();
    expect(w.opened).toEqual(['s1']);
    expect(w.shown).toEqual(['r1']);
    // Its card is not known here yet: the chat opens.
    next = { id: 's2', requestId: null };
    w.attention.openNext();
    expect(w.opened).toEqual(['s1', 's2']);
    expect(w.shown).toEqual(['r1']);
    next = null;
    w.attention.openNext();
    expect(w.inbox).toEqual(['inbox']);
    // The chat is gone meanwhile: the Inbox, as for a notification of one.
    next = { id: 'gone', requestId: 'r9' };
    w.attention.openNext();
    expect(w.inbox).toEqual(['inbox', 'inbox']);
    expect(w.shown).toEqual(['r1']);
    expect(w.calls).toEqual([]);
  });
});

describe('sign-in expiry (B2 CLN-13)', () => {
  const at = 1_000 * DAY;
  const view = (loginExpiresAt: number | null, signIn: 'signedIn' | 'signedOut' = 'signedIn') => ({
    loginExpiresAt,
    signIn,
    removed: false,
  });

  it('warns from 10 days before, escalates after the earlier date, unknown without a value', () => {
    expect(loginExpiry(view(at), at - LOGIN_WARN_MS - 1).level).toBe('ok');
    expect(loginExpiry(view(at), at - LOGIN_WARN_MS).level).toBe('warning');
    expect(loginExpiry(view(at), at - LOGIN_EARLY_MS - 1).level).toBe('warning');
    expect(loginExpiry(view(at), at - LOGIN_EARLY_MS).level).toBe('urgent');
    expect(loginExpiry(view(at), at - 1).level).toBe('urgent');
    expect(loginExpiry(view(at), at).level).toBe('expired');
    expect(loginExpiry(view(at), at - 5 * DAY)).toEqual({
      level: 'warning',
      earliest: at - 3 * DAY,
      latest: at,
    });
    // Null or absent: unknown, never a warning; not signed in: the sign-in state says it.
    expect(loginExpiry(view(null), at).level).toBe('unknown');
    expect(loginExpiry({ signIn: 'signedIn', removed: false } as never, at).level).toBe('unknown');
    expect(loginExpiry(view(at, 'signedOut'), at - DAY).level).toBe('unknown');
    expect(loginExpiry({ ...view(at), removed: true }, at - DAY).level).toBe('unknown');
    expect(['ok', 'unknown'].map((l) => warns(l as never))).toEqual([false, false]);
    expect(['warning', 'urgent', 'expired'].map((l) => warns(l as never))).toEqual([true, true, true]);
  });

  it("re-reads a result's expiry, and only for the chat whose result said it", async () => {
    const reported: [string, number][] = [];
    const w = world({ expiryReported: (id, when) => reported.push([id, when]) });
    await running(w, 's1');
    w.emit('s1', turn('s1', { credentialExpiresAt: at }), turn('s1'));
    w.emit('s1', ev('s1', 'turnFailed', { subtype: 'error', credentialExpiresAt: at + 1 }));
    expect(reported).toEqual([
      ['s1', at],
      ['s1', at + 1],
    ]);
  });
});

describe('the CLI version (W2-04)', () => {
  it("a chat's live cliVersionChanged reads the CLI facts again", async () => {
    const changed = vi.fn();
    const w = world({ cliChanged: changed });
    await running(w, 's1');
    w.emit('s1', ev('s1', 'cliVersionChanged', { profileId: 'p', version: '2.1.400', previous: '2.1.330' }));
    expect(changed).toHaveBeenCalledTimes(1);
  });
});

describe('the status bar limit (W3-05 record)', () => {
  const w = (window: string, usedPercent: number | null, extra = {}) => ({
    window,
    label: null,
    usedPercent,
    resetsAt: 10_000,
    status: null as string | null,
    at: 1,
    ...extra,
  });

  it('names a refused window first, else the fullest one that has not reset', () => {
    expect(headlineWindow(null, 0)).toBeNull();
    expect(headlineWindow([w('five_hour', null)], 0)).toBeNull();
    expect(headlineWindow([w('five_hour', 30), w('seven_day', 91)], 0)?.window).toBe('seven_day');
    expect(headlineWindow([w('five_hour', 30), w('seven_day', 91, { resetsAt: 5 })], 6)?.window).toBe(
      'five_hour',
    );
    expect(
      headlineWindow([w('seven_day', 91), w('five_hour', null, { status: 'rejected' })], 0)?.window,
    ).toBe('five_hour');
    expect(windowShort({ window: 'model_scoped', label: 'Fable' })).toBe('7d Fable');
  });
});

describe('after a reload the chats that still run are attached (W3-01b follow-up)', () => {
  it('attaches only chats with a live status, the open one first, and writes nothing', async () => {
    const w = world();
    const chats = [
      chat('a', 'p1', { status: { state: 'exited' } }),
      chat('b', 'p1', { status: { state: 'idle' } }),
      chat('c', 'p1', { status: { state: 'working' } }),
      chat('d', 'p1', { status: { state: 'failed' } }),
      chat('e', 'p1', { status: { state: 'blocked', kind: 'permission' } }),
    ];
    const attached = await w.store.attachRunning(chats, 'c');
    expect(attached).toEqual(['c', 'b', 'e']);
    expect(w.calls.filter((c) => c.startsWith('sessions.attachEvents'))).toEqual([
      'sessions.attachEvents:c',
      'sessions.attachEvents:b',
      'sessions.attachEvents:e',
    ]);
    // Reads only: the attach, the stored options and the open cards; nothing reaches a CLI.
    expect(new Set(w.calls.map((c) => c.split(':')[0]))).toEqual(
      new Set(['sessions.attachEvents', 'sessions.options', 'interactions.open']),
    );
    // A second pass attaches nothing again.
    expect(await w.store.attachRunning(chats, 'c')).toEqual([]);
  });

  it('a background count shows for a chat that was not opened', async () => {
    const w = world();
    await w.store.attachRunning([chat('b', 'p1', { status: { state: 'idle' } })]);
    w.emit('b', taskStarted('b', 'a1'), liveSet('b', ['a1']));
    expect(w.store.activity.backgroundOf('b').running).toBe(1);
    expect(w.store.activity.appWide.total.total).toBe(1);
  });
});
