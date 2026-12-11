// The Inbox in a page: what waits and what works over every
// chat, a row that opens its chat at its card or its agent, the keys, the states of both groups, and
// "Stop all": it asks first and writes nothing before the click, then interrupts each turn that runs
// and stops each agent, children first, and never a background command or a schedule.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, press, settle, show } from '@monolith/design-system/dom';
import type { Value } from '$lib/ipc/client';
import { notConnected, useRuntime } from '$lib/runtime';
import type { EventsHandler, Runtime } from '$lib/runtime/ports';
import type { Result, SessionEvent } from '$lib/runtime/types';
import { app, layout, sessions, ui } from '$lib/stores';
import { chat, project } from '$lib/testing';
import type { Component } from 'svelte';
import type { TabViewProps } from '../shell/registry';
import InboxView from './InboxView.svelte';

let seq = 0;
const ev = (sessionId: string, kind: string, payload: Record<string, Value> = {}): SessionEvent => ({
  seq: ++seq,
  ts: Date.now() - 30_000 + seq,
  sessionId,
  turnId: null,
  itemId: null,
  kind: { type: 'other', value: kind },
  payload,
  source: 'stream',
  raw: null,
});

/** A turn that runs with two agents (one started the other), a dev server and a cron. */
function agents(id: string): SessionEvent[] {
  const e = (kind: string, payload: Record<string, Value> = {}) => ev(id, kind, payload);
  const agent = (call: string, taskId: string, description: string, parent: string | null) => [
    e('toolCallStarted', {
      toolUseId: call,
      name: 'Agent',
      kind: 'task',
      input: { description, prompt: `Please ${description.toLowerCase()}.`, run_in_background: true },
      ...(parent ? { parentToolUseId: parent } : {}),
    }),
    e('subagentStarted', { toolUseId: call, agentType: 'Explore', description }),
    e('taskStarted', {
      taskId,
      toolUseId: call,
      rootToolUseId: call,
      parentTaskId: parent ? 'a1' : null,
      kind: 'agent',
      subagentType: 'Explore',
      description,
      background: true,
    }),
  ];
  return [
    e('processStarted', { pid: 1, perTaskStopAffordance: true }),
    e('userPrompt', { text: 'map it' }),
    e('statusChanged', { state: 'working' }),
    ...agent('c1', 'a1', 'Trace how a session starts', null),
    ...agent('c2', 'a2', 'Read the manifests', 'c1'),
    e('toolCallStarted', {
      toolUseId: 'sh',
      name: 'Bash',
      kind: 'bash',
      input: { command: 'npm run dev', run_in_background: true },
    }),
    e('taskStarted', {
      taskId: 'b1',
      toolUseId: 'sh',
      kind: 'shell',
      description: 'npm run dev',
      background: true,
    }),
    e('scheduleChanged', {
      jobs: [
        {
          id: 'cron:x',
          source: 'cron',
          toolUseId: null,
          humanSchedule: 'every 5 minutes',
          recurring: true,
          nextFireAt: Date.now() + 300_000,
        },
      ],
      reason: 'scheduled',
    }),
    e('backgroundTasksChanged', {
      tasks: [
        { taskId: 'a1', kind: 'agent', description: 'Trace how a session starts' },
        { taskId: 'a2', kind: 'agent', description: 'Read the manifests', parentTaskId: 'a1' },
        { taskId: 'b1', kind: 'shell', description: 'npm run dev' },
      ],
      ambient: 0,
    }),
  ];
}

/** A turn that runs, nothing else. */
const turn = (id: string): SessionEvent[] => [
  ev(id, 'processStarted', { pid: 2, perTaskStopAffordance: true }),
  ev(id, 'userPrompt', { text: 'port it' }),
  ev(id, 'statusChanged', { state: 'working' }),
];

/** A chat that waits on a command. */
const waits = (id: string): SessionEvent[] => [
  ev(id, 'processStarted', { pid: 3, perTaskStopAffordance: true }),
  ev(id, 'userPrompt', { text: 'test it' }),
  ev(id, 'statusChanged', { state: 'working' }),
  ev(id, 'interactionOpened', {
    request: {
      id: `${id}-r1`,
      sessionId: id,
      itemId: null,
      kind: { type: 'permission' },
      title: 'Bash',
      payload: { toolName: 'Bash', toolInput: { command: 'cargo test -p bridge -- --nocapture' } },
      options: [
        { id: 'allow-once', label: 'Allow once', kind: 'allowOnce', scope: null, detail: null, scopes: [] },
      ],
      form: null,
      expiresAt: null,
    },
  }),
  ev(id, 'statusChanged', { state: 'blocked', kind: 'permission' }),
];

const calls: string[] = [];
const handlers = new Map<string, EventsHandler>();

const runtime: Runtime = {
  ...notConnected,
  available: true,
  sessions: {
    ...notConnected.sessions,
    attachEvents: vi.fn(async (id, _after, onEvents) => {
      handlers.set(id, onEvents);
      return { status: 'ok', data: true } as Result<boolean>;
    }),
    stopTask: vi.fn(async (_id, taskId) => {
      calls.push(`stopTask:${taskId}`);
      return { status: 'ok', data: null } as Result<null>;
    }),
    interrupt: vi.fn(async (id) => {
      calls.push(`interrupt:${id}`);
      return { status: 'ok', data: null } as Result<null>;
    }),
  },
  interactions: { open: vi.fn(async () => ({ status: 'ok', data: [] }) as never), answer: vi.fn() },
};

let n = 0;
/** Three projects; a chat that waits, one whose agents work, one whose turn runs, one at rest. */
async function inbox() {
  const id = (name: string) => `${name}${++n}`;
  const ids = { waits: id('waits'), agents: id('agents'), turn: id('turn'), rest: id('rest') };
  app.projects = [project('p1', 'atlas'), project('p2', 'billing-api')];
  app.sessions = [
    chat(
      ids.waits,
      'p2',
      { title: 'Review hook responses', status: { state: 'blocked', kind: 'permission' } },
      50,
    ),
    chat(ids.agents, 'p1', { title: 'Map the session runtime', status: { state: 'working' } }, 40),
    chat(ids.turn, 'p2', { title: 'Nightly audit', status: { state: 'working' } }, 30),
    chat(ids.rest, 'p1', { title: 'Sketch the usage pane' }, 20),
  ];
  app.loaded = true;
  app.chatsRead = true;
  for (const chatId of [ids.waits, ids.agents, ids.turn]) void sessions.open(chatId);
  await settle();
  handlers.get(ids.waits)?.(waits(ids.waits));
  handlers.get(ids.agents)?.(agents(ids.agents));
  handlers.get(ids.turn)?.(turn(ids.turn));
  page();
  await settle();
  return ids;
}

type Page = { tab: TabViewProps['tab']; visible: boolean };
/** The Inbox on screen, as its tab shows it. */
const page = () =>
  show(InboxView as unknown as Component<Page, Record<string, unknown>, ''>, {
    tab: { id: 'inbox', kind: 'inbox', title: '', projectId: null },
    visible: true,
  });

/** "Try again" reads by hand: the read is on its way until `end` says how it went. */
function readsByHand() {
  let done = () => {};
  load = vi.spyOn(app, 'load').mockImplementation(() => {
    app.loading = true;
    return new Promise<void>((resolve) => (done = resolve));
  });
  return {
    async end(ok: boolean, chats: typeof app.sessions = [], projects?: typeof app.projects) {
      if (ok) {
        app.sessions = chats;
        if (projects) app.projects = projects;
        app.chatsRead = app.projectsRead = true;
      }
      app.loading = false;
      done();
      await settle();
    },
  };
}
let load: { mockRestore(): void } | null = null;

const text = (selector: string) => $(selector).textContent?.replace(/\s+/gu, ' ').trim() ?? '';
const rows = (selector: string) => all(selector).map((el) => el.textContent?.replace(/\s+/gu, ' ').trim());

beforeEach(() => {
  useRuntime(runtime);
  calls.length = 0;
});
afterEach(async () => {
  await cleanup();
  load?.mockRestore();
  load = null;
  ui.agentKey = null;
  app.sessions = [];
  app.projects = [];
  app.loading = false;
});

describe('the Inbox', () => {
  it('lists what waits and what works, and a row opens its chat at its card or its agent', async () => {
    const ids = await inbox();
    expect(rows('[data-inbox-row]')).toEqual(['Run cargo test -p bridge? Review hook responses']);
    // In the side bar's order: atlas, then billing-api; the chat at rest is not there.
    expect(all('[data-inbox-run]').map((el) => el.dataset.inboxRun)).toEqual([ids.agents, ids.turn]);
    expect(text(`[data-inbox-run="${ids.agents}"]`)).toContain('atlas');
    // Its agents at the top level hang under it; what they started, the command and the cron do not.
    expect(rows('[data-inbox-agent]')).toEqual(['Trace how a session starts']);
    await click('[data-inbox-row]');
    expect(layout.chatId).toBe(ids.waits);
    expect(sessions.cards.focusRequest).toBe(`${ids.waits}-r1`);
    expect(calls).toEqual([]);
  });

  it('shows a row’s account letter only under the pointer or the keys, over the row’s end, its name kept', async () => {
    const ids = await inbox();
    const row = $('[data-inbox-row]');
    const account = $('[data-inbox-row] [data-inbox-account]');
    // No part of the row's line: it stands over its end, so nothing in the row moves or is cut again
    // as the pointer comes. At rest it is clipped away whole (never only made clear, which would draw
    // it in a layer of its own), but read out: the row's name still says the account.
    const classes = account.className.split(' ');
    for (const cls of [
      'absolute',
      'right-(--row-side)',
      '[clip-path:inset(50%)]',
      'group-hover/inbox:[clip-path:none]',
      'group-focus-visible/inbox:[clip-path:none]',
    ])
      expect(classes).toContain(cls);
    expect(account.className).not.toMatch(/(?:^|\s)(?:opacity-0|invisible|hidden|tucked)(?:\s|$)/);
    expect(row.className).toContain('group/inbox');
    expect(account.querySelector('[role="img"]')?.getAttribute('aria-label')).toBeTruthy();
    expect(all('[data-inbox-account]')).toHaveLength(
      all('[data-inbox-row], [data-inbox-run], [data-inbox-chat]').length,
    );
    // What stands where it shows gives way: the words fade out before it, from as far as it reaches
    // over them, unless they end before the fade (`data-over-clear`: a mask takes their sharpness);
    // a working chat's tokens go unseen under it (the scene picks-hover-inbox).
    const FADES = [
      'hover:[&_[data-item-text]:not([data-over-clear])]:fade-under',
      'focus-visible:[&_[data-item-text]:not([data-over-clear])]:fade-under',
    ];
    for (const cls of [...FADES, '[--over:20px]']) expect(row.className.split(' ')).toContain(cls);
    expect(row.className).not.toContain('[&_[data-item-text]]:fade-under');
    expect(row.querySelector('[data-item-text]')).not.toBeNull();
    // A working chat with no tokens yet: its words end at the empty value's gap, 10 px under it.
    const run = $(`[data-inbox-run="${ids.agents}"]`);
    expect(run.querySelector('[data-value]')?.textContent).toBe('');
    for (const cls of [...FADES, '[--over:10px]']) expect(run.className.split(' ')).toContain(cls);
    expect(run.className).not.toContain('[data-value]]:opacity-0');
    // The pointer and the keys read whether the words reach the fade; the mark goes with them.
    const words = row.querySelector('[data-item-text]');
    row.dispatchEvent(new PointerEvent('pointerenter'));
    expect(words?.hasAttribute('data-over-clear')).toBe(true);
    row.dispatchEvent(new PointerEvent('pointerleave'));
    expect(words?.hasAttribute('data-over-clear')).toBe(false);
  });

  it('lists what stopped and what finished unread, the most recent first; a row opens its chat', async () => {
    app.projects = [project('p1', 'atlas'), project('p2', 'billing-api')];
    const resetsAt = Date.now() + 2 * 60 * 60_000;
    app.sessions = [
      chat('crash', 'p1', { title: 'Fix flaky migration', status: { state: 'failed' } }, 30),
      chat('limit', 'p2', { title: 'Port the tray menu' }, 40, {
        limitStop: { resetsAt, window: 'five_hour' },
      }),
      chat('fresh', 'p2', { title: 'Draft the notes' }, 20),
      chat('old', 'p1', { title: 'Old answer', archived: true }, 10),
      chat('calm', 'p1', { title: 'Sketch the usage pane' }, 5),
    ];
    ui.unseen.add('fresh');
    ui.unseen.add('old');
    app.loaded = true;
    app.chatsRead = true;
    page();
    await settle();
    expect(all('[data-inbox-group]').map((el) => el.dataset.inboxGroup)).toEqual([
      'needsYou',
      'running',
      'stopped',
      'unread',
    ]);
    expect(all('[data-inbox-group="stopped"] [data-inbox-chat]').map((el) => el.dataset.inboxChat)).toEqual([
      'limit',
      'crash',
    ]);
    expect(text('[data-inbox-chat="limit"]')).toContain('billing-api');
    expect(text('[data-inbox-chat="crash"]')).toContain('Failed · atlas');
    expect($('[data-inbox-chat="crash"] [data-mark]').dataset.mark).toBe('failed');
    expect(all('[data-inbox-group="unread"] [data-inbox-chat]').map((el) => el.dataset.inboxChat)).toEqual([
      'fresh',
    ]);
    // The keys go along them too.
    $('[data-inbox-chat="limit"]').focus();
    await press('ArrowDown');
    expect(document.activeElement?.getAttribute('data-inbox-chat')).toBe('crash');
    await click('[data-inbox-chat="fresh"]');
    expect(layout.chatId).toBe('fresh');
    ui.unseen.delete('fresh');
    ui.unseen.delete('old');
    // Nothing stopped or unread: those groups are not there.
    app.sessions = [chat('calm', 'p1', {}, 5)];
    await settle();
    expect(all('[data-inbox-group]').map((el) => el.dataset.inboxGroup)).toEqual(['needsYou', 'running']);
  });

  it('opens a row’s chat as the mouse’s button goes down; its click opens nothing more, a key’s does', async () => {
    const ids = await inbox();
    const opened = vi.spyOn(ui, 'openChat');
    const row = $(`[data-inbox-run="${ids.turn}"]`);
    const down = new PointerEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      button: 0,
      pointerType: 'mouse',
    });
    row.dispatchEvent(down);
    await settle();
    expect([layout.chatId, down.defaultPrevented]).toEqual([ids.turn, true]);
    row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    await settle();
    expect(opened).toHaveBeenCalledTimes(1);
    row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
    await settle();
    expect(opened).toHaveBeenCalledTimes(2);
    opened.mockRestore();
  });

  it('opens the chat of an agent with that agent in the Agents panel', async () => {
    const ids = await inbox();
    await click('[data-inbox-agent="a1"]');
    expect(layout.chatId).toBe(ids.agents);
    expect(ui.agentKey).toEqual({ chatId: ids.agents, key: 'a1' });
    expect(layout.panelShown).toBe('agents');
  });

  it('moves along every row with Up and Down', async () => {
    const ids = await inbox();
    $('[data-inbox-row]').focus();
    await press('ArrowDown');
    expect(document.activeElement?.getAttribute('data-inbox-run')).toBe(ids.agents);
    await press('ArrowDown');
    expect(document.activeElement?.getAttribute('data-inbox-agent')).toBe('a1');
    await press('ArrowDown');
    await press('ArrowDown');
    expect(document.activeElement?.getAttribute('data-inbox-run')).toBe(ids.turn);
    await press('ArrowUp');
    expect(document.activeElement?.getAttribute('data-inbox-agent')).toBe('a1');
  });

  it('says what each group holds while the chats are read, when they cannot be, and when empty', async () => {
    app.projects = [project('p1', 'atlas')];
    app.sessions = [chat('quiet', 'p1')];
    app.loaded = false;
    app.chatsRead = false;
    page();
    await settle();
    expect(rows('[data-inbox-group] [data-card]')).toEqual(['Loading…', 'Loading…']);
    app.loaded = true;
    await settle();
    expect(rows('[data-inbox-group] [data-card]')).toEqual([
      'The chats did not load Try again',
      'The chats did not load',
    ]);
    // Told once: only the first group's row is an alert.
    expect(rows('[data-inbox] [role="alert"]')).toEqual(['The chats did not load Try again']);
    // Read again: both groups load, and nothing else spins.
    const label = '[data-inbox-group="needsYou"] > :first-child .spinner';
    app.loading = true;
    await settle();
    expect(rows('[data-inbox-group] [data-card]')).toEqual(['Loading…', 'Loading…']);
    expect(all('[data-inbox] [role="status"]')).toHaveLength(1);
    expect(document.querySelector(label)).toBeNull();
    app.chatsRead = true;
    app.loading = false;
    await settle();
    expect(rows('[data-inbox-group] [data-card]')).toEqual(['No chat needs you', 'Nothing is running']);
    expect(document.querySelector('[data-inbox-stop-all]')).toBeNull();
    expect(document.querySelector(label)).toBeNull();
    // A read while the lists show: the label of Needs you spins.
    app.loading = true;
    await settle();
    expect(document.querySelector(label)).not.toBeNull();
  });

  it('keeps the focus on a row that moves', async () => {
    app.projects = [project('p1', 'atlas')];
    const waitsSince = (a: number, b: number) => {
      const status = { state: 'blocked', kind: 'permission' } as const;
      app.sessions = [chat('a', 'p1', { title: 'A', status }, a), chat('b', 'p1', { title: 'B', status }, b)];
    };
    waitsSince(10, 20);
    app.loaded = app.chatsRead = true;
    page();
    await settle();
    const order = () => all('[data-inbox-row]').map((el) => el.dataset.inboxRow);
    expect(order()).toEqual(['a', 'b']);
    for (const [focus, a, b] of [
      ['a', 30, 20],
      ['a', 10, 20],
      ['b', 30, 20],
      ['b', 10, 20],
    ] as const) {
      $(`[data-inbox-row="${focus}"]`).focus();
      waitsSince(a, b);
      await settle();
      expect(order()).toEqual(a < b ? ['a', 'b'] : ['b', 'a']);
      expect(document.activeElement?.getAttribute('data-inbox-row')).toBe(focus);
    }
  });

  it('keeps the focus of Try again while the chats are read, and gives it to the first row', async () => {
    const reads = readsByHand();
    app.projects = [project('p1', 'atlas')];
    app.sessions = [];
    app.loaded = true;
    app.chatsRead = false;
    page();
    await settle();
    const retry = () => $('[data-inbox-group="needsYou"] button');
    retry().focus();
    await click(retry());
    // While it reads, the focus is on what the first group says.
    expect(document.activeElement?.textContent?.trim()).toBe('Loading…');
    expect(document.activeElement?.closest('[data-inbox-group]')?.getAttribute('data-inbox-group')).toBe(
      'needsYou',
    );
    // It fails again: Try again has it again.
    await reads.end(false);
    expect(document.activeElement).toBe(retry());
    await click(retry());
    await reads.end(true, [
      chat(
        'waits',
        'p1',
        { title: 'Review hook responses', status: { state: 'blocked', kind: 'permission' } },
        5,
      ),
    ]);
    expect(document.activeElement?.getAttribute('data-inbox-row')).toBe('waits');
  });
});

describe('"Stop all"', () => {
  it('asks first, then interrupts each turn and stops each agent, never the dev server', async () => {
    const ids = await inbox();
    await click('[data-inbox-stop-all]');
    // As the Agents panel lists them; the Stops below go to what an agent started first.
    expect(rows('[data-stop-all-rows] > *')).toEqual([
      'Map the session runtime atlas',
      'Trace how a session starts atlas',
      'Read the manifests atlas',
      'Nightly audit billing-api',
    ]);
    expect(calls).toEqual([]);
    await press('Escape');
    expect(document.querySelector('[data-stop-all]')).toBeNull();
    expect(calls).toEqual([]);
    await click('[data-inbox-stop-all]');
    await click('[data-stop-all-confirm]');
    expect(calls).toEqual([`interrupt:${ids.agents}`, 'stopTask:a2', 'stopTask:a1', `interrupt:${ids.turn}`]);
    expect(document.querySelector('[data-stop-all]')).toBeNull();
    // Each agent reads "Stopping…" until its end, and a second question leaves it out.
    expect(text('[data-inbox-agent="a1"]')).toContain('Stopping…');
    await click('[data-inbox-stop-all]');
    expect(rows('[data-stop-all-rows] > *')).toEqual([
      'Map the session runtime atlas',
      'Nightly audit billing-api',
    ]);
  });

  it('keeps the focus in the Inbox when Stop all goes', async () => {
    const ids = await inbox();
    const idle = (id: string) => handlers.get(id)?.([ev(id, 'statusChanged', { state: 'idle' })]);
    // Both turns end; the agents work on.
    idle(ids.agents);
    idle(ids.turn);
    await settle();
    expect(all('[data-inbox-run]').map((el) => el.dataset.inboxRun)).toEqual([ids.agents]);
    $('[data-inbox-stop-all]').focus();
    await click('[data-inbox-stop-all]');
    expect(rows('[data-stop-all-rows] > *')).toEqual([
      'Trace how a session starts atlas',
      'Read the manifests atlas',
    ]);
    await click('[data-stop-all-confirm]');
    expect(calls).toEqual(['stopTask:a2', 'stopTask:a1']);
    // All of it stops: Stop all is gone, and the focus is on the chat whose agents stop.
    expect(document.querySelector('[data-inbox-stop-all]')).toBeNull();
    expect(document.activeElement?.getAttribute('data-inbox-run')).toBe(ids.agents);
  });

  it('gives the focus of a row that goes to the row in its place', async () => {
    const ids = await inbox();
    $(`[data-inbox-run="${ids.turn}"]`).focus();
    handlers.get(ids.turn)?.([ev(ids.turn, 'statusChanged', { state: 'idle' })]);
    await settle();
    expect(document.querySelector(`[data-inbox-run="${ids.turn}"]`)).toBeNull();
    // It was the last row: the one before it takes the focus.
    expect(document.activeElement?.getAttribute('data-inbox-agent')).toBe('a1');
  });
});
