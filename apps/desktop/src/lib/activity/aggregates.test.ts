// W3-01b: background work across chats (roadmap W3-01b "Accept", adapted to W3-13's layout:
// the old header's chip and "Background" pill live on the chat tab in the title bar). The
// sidebar rows, the project sums, the chat tabs and the title bar's popover count exactly
// what each chat's Activity tab counts, from the CLI's live set and the pending jobs, never
// from start and end pairs (brief §8.5); a collapsed project keeps the sum; the popover's
// Stop is W3-01a's, so an agent's asks first and only its answer writes `stop_task`; no
// count names or offers an account (C5). Two chats of two projects work in the background.
import type { Component } from 'svelte';
import { render } from 'svelte/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import ActivityTab from '$lib/components/activity/ActivityTab.svelte';
import { countsText } from '$lib/components/activity/kinds';
import RunningChip from '$lib/components/activity/RunningChip.svelte';
import RunningList from '$lib/components/activity/RunningList.svelte';
import ChatRow from '$lib/components/ChatRow.svelte';
import ChatTab from '$lib/components/layout/ChatTab.svelte';
import ProjectRow from '$lib/components/ProjectRow.svelte';
import TitleBar from '$lib/components/TitleBar.svelte';
import { i18n } from '$lib/i18n/index.svelte';
import type { SessionListItem, Value } from '$lib/ipc/client';
import { notConnected, useRuntime } from '$lib/runtime';
import type { EventsHandler, Runtime } from '$lib/runtime/ports';
import type { Result, SessionEvent } from '$lib/runtime/types';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { app, sessions, ui } from '$lib/stores';
import { chat, project } from '$lib/testing';
import {
  NO_BACKGROUND,
  appBackground,
  chatBackground,
  liveRows,
  runningEntries,
  showsBackground,
  sumBackground,
} from './aggregates';
import { backgroundCounts } from './model';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const show = (component: Component<any>, props: Record<string, unknown> = {}) =>
  render(SlotHarness, { props: { component, props } }).body;
const textOf = (html: string): string =>
  html
    .replace(/<!--[\s\S]*?-->/gu, '')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
const attr = (html: string, name: string): string[] =>
  [...html.matchAll(new RegExp(`${name}="([^"]*)"`, 'gu'))].map((m) => m[1] ?? '');
const t = i18n.t;

let seq = 0;
function ev(sessionId: string, kind: string, payload: Record<string, Value> = {}): SessionEvent {
  seq += 1;
  return {
    seq,
    ts: Date.now() - 60_000 + seq,
    sessionId,
    turnId: null,
    itemId: null,
    kind: { type: 'other', value: kind },
    payload,
    source: 'stream',
    raw: null,
  };
}

const started = (sessionId: string, taskId: string, over: Record<string, Value>) =>
  ev(sessionId, 'taskStarted', { taskId, depth: 1, background: true, ambient: false, ...over });
const liveSet = (sessionId: string, tasks: Record<string, Value>[], ambient = 0) =>
  ev(sessionId, 'backgroundTasksChanged', { tasks, ambient });
const job = (id: string, source: 'wakeup' | 'cron', minutes: number): Record<string, Value> => ({
  id,
  source,
  toolUseId: null,
  humanSchedule: source === 'cron' ? 'every 10 minutes' : null,
  recurring: source === 'cron',
  durable: null,
  nextFireAt: Date.now() + minutes * 60_000,
  expiresAt: Date.now() + (minutes + 5) * 60_000,
});

/** c1 (dardanus): its turn is over; a background agent with a child, a dev server, a wakeup. */
function dardanus(): SessionEvent[] {
  const s = 'c1';
  return [
    ev(s, 'processStarted', { pid: 1, perTaskStopAffordance: true }),
    ev(s, 'statusChanged', { state: 'idle' }),
    ev(s, 'userPrompt', { text: 'map the crates and start the dev server' }),
    ev(s, 'statusChanged', { state: 'working' }),
    ev(s, 'toolCallStarted', {
      toolUseId: 'task1',
      name: 'Agent',
      kind: 'task',
      input: { subagent_type: 'Explore', description: 'Map the crates', run_in_background: true },
    }),
    ev(s, 'subagentStarted', { toolUseId: 'task1', agentType: 'Explore', description: 'Map the crates' }),
    started(s, 'a1', {
      toolUseId: 'task1',
      rootToolUseId: 'task1',
      kind: 'agent',
      subagentType: 'Explore',
      description: 'Map the crates',
    }),
    ev(s, 'toolCallFinished', {
      toolUseId: 'task1',
      result: { text: 'Async agent launched successfully.', truncated: false, bytes: 34 },
      background: { status: 'async_launched', taskId: 'a1' },
    }),
    ev(s, 'subagentBackgrounded', { toolUseId: 'task1', taskId: 'a1', via: 'launch' }),
    started(s, 'a2', {
      parentTaskId: 'a1',
      depth: 2,
      kind: 'agent',
      subagentType: 'Explore',
      description: 'Read the manifests',
    }),
    ev(s, 'toolCallStarted', {
      toolUseId: 'sh1',
      name: 'Bash',
      kind: 'bash',
      input: { command: 'npm run dev', run_in_background: true },
    }),
    started(s, 'bash_1', {
      toolUseId: 'sh1',
      rootToolUseId: 'sh1',
      depth: 0,
      kind: 'shell',
      description: 'npm run dev',
    }),
    ev(s, 'toolCallFinished', { toolUseId: 'sh1', result: { text: 'Command running in background' } }),
    ev(s, 'scheduleChanged', { jobs: [job('wakeup:w1', 'wakeup', 9)], reason: 'scheduled' }),
    liveSet(s, [
      { taskId: 'a1', kind: 'agent', description: 'Map the crates', subagentType: 'Explore' },
      { taskId: 'a2', kind: 'agent', description: 'Read the manifests', parentTaskId: 'a1' },
      { taskId: 'bash_1', kind: 'shell', description: 'npm run dev' },
    ]),
    ev(s, 'turnCompleted', { durationMs: 900, usage: {} }),
    ev(s, 'statusChanged', { state: 'idle' }),
  ];
}

/** c2 (loontail): a turn runs while its watcher (ambient), a command and a cron wait. */
function loontail(): SessionEvent[] {
  const s = 'c2';
  return [
    ev(s, 'processStarted', { pid: 2, perTaskStopAffordance: true }),
    ev(s, 'statusChanged', { state: 'idle' }),
    ev(s, 'userPrompt', { text: 'start the watcher and check the build every 10 minutes' }),
    ev(s, 'statusChanged', { state: 'working' }),
    started(s, 'bash_9', { depth: 0, kind: 'shell', description: 'cargo watch' }),
    started(s, 'mon1', { depth: 0, kind: 'monitor', description: 'housekeeping', ambient: true }),
    ev(s, 'scheduleChanged', { jobs: [job('cron:c9', 'cron', 7)], reason: 'scheduled' }),
    liveSet(s, [{ taskId: 'bash_9', kind: 'shell', description: 'cargo watch' }], 1),
  ];
}

/** The app's own stores on a runtime that records Stop: c1 and c2 opened in this run, c3 not. */
const calls: string[] = [];
const handlers = new Map<string, EventsHandler>();
const items: SessionListItem[] = [
  chat('c1', 'p1', { title: 'Map the crates', status: { state: 'idle' } }, 3_000),
  chat('c2', 'p2', { title: 'Watch the build', status: { state: 'working' } }, 2_000),
  chat('c3', 'p1', { title: 'Nothing runs here', status: { state: 'idle' } }, 1_000),
];
const emit = (id: string, batch: SessionEvent[]) => handlers.get(id)?.(batch);

beforeAll(async () => {
  const ok = <T>(data: T) => ({ status: 'ok', data }) as Result<T>;
  const rt: Runtime = {
    ...notConnected,
    available: true,
    sessions: {
      ...notConnected.sessions,
      attachEvents: vi.fn(async (id, _after, onEvents) => {
        handlers.set(id, onEvents);
        return ok(true);
      }),
      stopTask: vi.fn(async (_id, taskId) => {
        calls.push(`stopTask:${taskId}`);
        return ok(null);
      }),
    },
    interactions: { ...notConnected.interactions, open: vi.fn(async () => ok([])) },
  };
  useRuntime(rt);
  app.projects = [project('p1', 'dardanus'), project('p2', 'loontail')];
  app.sessions = items.map((i) => ({ ...i, session: { ...i.session } }));
  await sessions.open('c1');
  await sessions.open('c2');
  emit('c1', dardanus());
  emit('c2', loontail());
});

describe('the counts (pure)', () => {
  it('a chat counts its live set and its pending jobs, as the Activity tab does', () => {
    const live = [
      {
        taskId: 'a',
        runId: null,
        kind: 'agent' as const,
        description: '',
        subagentType: null,
        parentTaskId: null,
      },
      {
        taskId: 's',
        runId: null,
        kind: 'shell' as const,
        description: '',
        subagentType: null,
        parentTaskId: null,
      },
    ];
    const schedule = [
      {
        id: 'w',
        source: 'wakeup' as const,
        toolUseId: null,
        humanSchedule: null,
        recurring: false,
        nextFireAt: 1,
        expiresAt: 2,
      },
    ];
    const b = chatBackground({ liveTasks: live, schedule });
    expect(b).toEqual({ running: 2, scheduled: 1, total: 3, counts: backgroundCounts(live, schedule) });
    expect(chatBackground({ liveTasks: [], schedule: [] })).toBe(NO_BACKGROUND);
    expect(chatBackground(null)).toBe(NO_BACKGROUND);
    // Sums keep the kinds in the line's order.
    const sum = sumBackground([b, chatBackground({ liveTasks: live.slice(1), schedule: [] })]);
    expect(sum).toMatchObject({ running: 3, scheduled: 1, total: 4 });
    expect(sum.counts).toEqual([
      { kind: 'agent', count: 1 },
      { kind: 'shell', count: 2 },
      { kind: 'scheduled', count: 1 },
    ]);
    expect(sumBackground([])).toBe(NO_BACKGROUND);
    expect(appBackground([['x', { liveTasks: [], schedule: [] }]]).chats).toEqual([]);
  });

  it('"Background" replaces only an idle state', () => {
    const some = chatBackground({
      liveTasks: [
        { taskId: 'a', runId: null, kind: 'agent', description: '', subagentType: null, parentTaskId: null },
      ],
      schedule: [],
    });
    expect(showsBackground('idle', some)).toBe(true);
    for (const state of ['working', 'attention', 'error', 'interrupted', 'result'])
      expect(showsBackground(state, some)).toBe(false);
    expect(showsBackground('idle', NO_BACKGROUND)).toBe(false);
  });
});

describe('every aggregate matches the Activity tab and comes from the CLI set (brief §8.5)', () => {
  it('per chat: the row, the tab and the Activity tab say the same counts', () => {
    for (const id of ['c1', 'c2']) {
      const session = sessions.get(id);
      if (!session) throw new Error(`${id} is not open`);
      const b = sessions.activity.backgroundOf(id);
      const tab = render(ActivityTab, { props: { session, cwd: null } }).body;
      const summary = textOf(/data-activity-summary[^>]*>([\s\S]*?)<\/span>/u.exec(tab)?.[1] ?? '');
      expect(summary).toBe(countsText(b.counts, t));
      const item = app.chat(id) as SessionListItem;
      const row = show(ChatRow, { item });
      const tabRef = { id: `chat:${id}`, kind: 'chat' as const, title: '', chatId: id };
      const chatTab = show(ChatTab, {
        tab: tabRef,
        chat: item,
        session,
        active: true,
        alone: false,
        onactivate: () => {},
      });
      for (const html of [row, chatTab]) {
        expect(attr(html, 'data-running-chip')).toEqual([String(b.total)]);
        expect(html).toContain(`aria-label="In the background: ${summary}"`);
      }
    }
    expect(sessions.activity.backgroundOf('c1')).toMatchObject({ running: 3, scheduled: 1, total: 4 });
    // The ambient watcher is not in the set: c2 counts its command and its cron.
    expect(sessions.activity.backgroundOf('c2')).toMatchObject({ running: 1, scheduled: 1, total: 2 });
    // A chat with nothing in the background has no chip.
    expect(show(ChatRow, { item: app.chat('c3') })).not.toContain('data-running-chip');
  });

  it('the title bar sums every chat, and its list counts each chat as its row does', () => {
    const work = sessions.activity.appWide;
    expect(work.total).toMatchObject({ running: 4, scheduled: 2, total: 6 });
    expect(work.chats.map((c) => [c.sessionId, c.background.total])).toEqual([
      ['c1', 4],
      ['c2', 2],
    ]);
    const bar = show(TitleBar);
    expect(attr(bar, 'data-running-trigger')).toEqual(['6']);
    expect(bar).toContain(`aria-label="Background work: ${countsText(work.total.counts, t)}"`);
    const entries = runningEntries(
      work,
      (id) => app.chat(id),
      (id) => sessions.get(id),
    );
    // Most recently active first, as the sidebar lists them (c2's events came last).
    expect(entries.map((e) => e.chat.session.id)).toEqual(['c2', 'c1']);
    const list = render(RunningList, { props: { entries, total: work.total, now: Date.now() } }).body;
    expect(attr(list, 'data-running-total')).toEqual(['2', '4']);
    expect(textOf(list)).toContain('6 in 2 chats');
    // The rows are the live set's tasks, as a tree, then the jobs.
    expect(attr(list, 'data-running-task')).toEqual(['bash_9', 'a1', 'a2', 'bash_1']);
    expect(list).toMatch(/data-running-task="a2"[^>]*data-level="1"/u);
    expect(attr(list, 'data-running-job')).toEqual(['cron:c9', 'wakeup:w1']);
    expect(textOf(list)).toContain('Every 10 minutes next');
  });

  it('counts follow the CLI set, never task starts and ends', () => {
    const before = sessions.activity.backgroundOf('c2').total;
    // A start the set does not list yet is not counted; an end the set still lists is.
    emit('c2', [started('c2', 'late', { depth: 0, kind: 'shell', description: 'later' })]);
    expect(sessions.activity.backgroundOf('c2').total).toBe(before);
    emit('c2', [ev('c2', 'taskEnded', { taskId: 'bash_9', status: 'completed', summary: 'done' })]);
    expect(sessions.activity.backgroundOf('c2').total).toBe(before);
    emit('c2', [liveSet('c2', [{ taskId: 'late', kind: 'shell', description: 'later' }], 1)]);
    expect(sessions.activity.backgroundOf('c2')).toMatchObject({ running: 1, total: 2 });
    // A task of the set the registry does not know running is listed without a Stop.
    const rows = liveRows(
      [
        {
          taskId: 'x',
          runId: null,
          kind: 'shell',
          description: 'unknown',
          subagentType: null,
          parentTaskId: null,
        },
      ],
      new Map(),
    );
    expect(rows.map((r) => [r.node.task.title, r.known])).toEqual([['unknown', false]]);
  });
});

describe('the chat tab and the sidebar (W3-13 layout)', () => {
  it('an idle chat with background work reads "Background" on its tab; a working one stays working', () => {
    const tabOf = (id: string) => {
      const item = app.chat(id) as SessionListItem;
      const tab = { id: `chat:${id}`, kind: 'chat' as const, title: '', chatId: id };
      return show(ChatTab, {
        tab,
        chat: item,
        session: sessions.get(id),
        active: true,
        alone: false,
        onactivate: () => {},
      });
    };
    // c1's turn ended while it was not on screen: a result not yet seen says more.
    expect(ui.unseen.has('c1')).toBe(true);
    expect(attr(tabOf('c1'), 'data-state')).toContain('result');
    // Seen, its turn is over and its work runs on: "Background", not "Idle".
    ui.openChat('c1', 'p1');
    const idle = tabOf('c1');
    expect(attr(idle, 'data-state')).toContain('background');
    expect(idle).toContain('aria-label="Background"');
    expect(idle).not.toContain('aria-label="Idle"');
    expect(attr(tabOf('c2'), 'data-state')).toContain('working');
    expect(attr(tabOf('c3'), 'data-state')).toContain('idle');
    // Its sidebar row says the same, in its icon and its accessible name.
    const row = show(ChatRow, { item: app.chat('c1') });
    expect(attr(row, 'data-state')[0]).toBe('background');
    expect(row).toContain('Map the crates, Work, Background');
    expect(attr(show(ChatRow, { item: app.chat('c3') }), 'data-state')[0]).toBe('idle');
  });

  it('a collapsed project shows its chats summed, and the sum survives a collapse', () => {
    const chats = (p: string) => app.sessions.filter((c) => c.session.projectId === p);
    const rowOf = (p: string) =>
      show(ProjectRow, {
        project: app.projects.find((x) => x.id === p),
        chats: chats(p),
        totalChats: chats(p).length,
      });
    ui.expanded.delete('p1');
    ui.expanded.delete('p2');
    expect(attr(rowOf('p1'), 'data-project-running')).toEqual(['4']);
    expect(rowOf('p1')).toContain('4 in the background');
    expect(attr(rowOf('p2'), 'data-project-running')).toEqual([
      String(sessions.activity.backgroundOf('c2').total),
    ]);
    // Expanded, the rows carry the numbers; collapsed again, the sum is back.
    ui.toggleExpanded('p1');
    const open = rowOf('p1');
    expect(open).not.toContain('data-project-running');
    expect(attr(open, 'data-running-chip')).toEqual(['4']);
    ui.toggleExpanded('p1');
    expect(attr(rowOf('p1'), 'data-project-running')).toEqual(['4']);
    // Another chat on screen changes nothing.
    ui.openChat('c3', 'p1');
    ui.toggleExpanded('p1');
    expect(attr(rowOf('p1'), 'data-project-running')).toEqual(['4']);
  });
});

describe("the popover's Stop is W3-01a's (C4)", () => {
  it('an agent asks on its row first; only its Stop there writes stop_task; a command stops at once', async () => {
    const session = sessions.get('c1');
    if (!session) throw new Error('c1 is not open');
    const work = sessions.activity.appWide;
    const entries = runningEntries(
      work,
      (id) => app.chat(id),
      (id) => sessions.get(id),
    );
    const list = () => render(RunningList, { props: { entries, total: work.total, now: Date.now() } }).body;
    expect(list()).toContain('data-running-stop');
    expect(list()).not.toContain('data-running-confirm');
    // The row's Stop: the question, nothing written.
    expect(await sessions.activity.stopFromRow(session, 'a1')).toBe('asked');
    expect(calls).toEqual([]);
    const asked = list();
    expect(asked).toContain('data-running-confirm');
    expect(textOf(asked)).toContain('Stop this agent? What it did so far stays in the chat.');
    expect(textOf(asked)).toContain('The agent it started stops too.');
    // Cancel writes nothing; then "Stop" in the question does.
    sessions.activity.cancelRowStop(session);
    expect(list()).not.toContain('data-running-confirm');
    expect(await sessions.activity.stopFromRow(session, 'a1', true)).toBe('asked');
    expect(await sessions.activity.stopFromRow(session, 'a1', true)).toBe('stopped');
    expect(calls).toEqual(['stopTask:a1']);
    expect(await sessions.activity.stopFromRow(session, 'bash_1')).toBe('stopped');
    expect(calls).toEqual(['stopTask:a1', 'stopTask:bash_1']);
  });

  it('the popover reaches Stop only through the row Stop, and its clicks only open chats', () => {
    const sources = import.meta.glob('../components/activity/Running*.svelte', {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>;
    expect(Object.keys(sources).sort()).toEqual([
      '../components/activity/RunningChip.svelte',
      '../components/activity/RunningList.svelte',
      '../components/activity/RunningPopover.svelte',
    ]);
    for (const [path, source] of Object.entries(sources)) {
      expect(source, path).not.toMatch(/\.stopTask\(|confirmStop|stopAll|\.interrupt\(|\.send\(|sendText/u);
      expect(source, path).not.toMatch(/setInterval\([^)]*stop|setTimeout/u);
    }
    expect(sources['../components/activity/RunningList.svelte']).toMatch(
      /sessions\.activity\.stopFromRow\(/u,
    );
  });
});

describe('C5: no count names or offers an account', () => {
  const ACCOUNT_ACTIONS =
    /another account|other account|switch account|switch to|move to|continue in|use account|add an account|sign in with|log in/iu;

  it('the chip, the project sum, the title bar and its list', () => {
    const work = sessions.activity.appWide;
    const entries = runningEntries(
      work,
      (id) => app.chat(id),
      (id) => sessions.get(id),
    );
    const html = [
      show(RunningChip, { item: app.chat('c1') }),
      show(ProjectRow, { project: app.projects[0], chats: app.sessions.slice(0, 1), totalChats: 1 }),
      render(RunningList, { props: { entries, total: work.total, now: Date.now() } }).body,
    ].join('\n');
    expect(textOf(html)).not.toMatch(ACCOUNT_ACTIONS);
    expect(html).not.toMatch(ACCOUNT_ACTIONS);
    // The chats' own account ("Work") is not shown either: the list names chats and projects.
    expect(app.chat('c1')?.profileLabel).toBe('Work');
    expect(textOf(html)).not.toMatch(/\bWork\b/u);
  });
});
