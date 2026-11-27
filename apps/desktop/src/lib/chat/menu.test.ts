// The chat menu (docs/design/redesign/chat.md 2.3; plan R29), what archiving would stop (2.15), the
// path menu (2.8) and the web links of a chat, which all go through the link dialog.

import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '$lib/runtime/types';
import { LiveSession } from '$lib/stores/sessions.svelte';
import { chatMenu, chatWork, hasConversation, refusedWork, type ChatMenuFacts } from './menu';
import type { ChatTimeline } from './timeline.svelte';
import { chatEvent, type ChatEvent } from './events';

const facts = (patch: Partial<ChatMenuFacts> = {}): ChatMenuFacts => ({
  archived: false,
  available: true,
  started: true,
  working: false,
  ...patch,
});
const ids = (f: ChatMenuFacts) => chatMenu(f).map((e) => e.id);
const why = (f: ChatMenuFacts, id: string) => chatMenu(f).find((e) => e.id === id)?.why ?? null;

let seq = 0;
function ev(kind: string, payload: Record<string, unknown> = {}): SessionEvent {
  seq += 1;
  return {
    seq,
    ts: 1_000 * seq,
    sessionId: 's1',
    turnId: null,
    itemId: kind === 'userPrompt' ? `u${seq}` : null,
    kind: kind === 'userPrompt' ? { type: 'userPrompt' } : { type: 'other', value: kind },
    payload: payload as SessionEvent['payload'],
    source: 'app',
    raw: null,
  };
}
const apply = (t: ChatTimeline, ...list: SessionEvent[]) =>
  t.apply(list.map(chatEvent).filter((e): e is ChatEvent => e !== null));

describe('the chat menu (chat.md 2.3)', () => {
  it('has four items, an archived chat four too, and nothing of a terminal', () => {
    expect(ids(facts())).toEqual(['rename', 'branch', 'export', 'archive']);
    expect(ids(facts({ archived: true }))).toEqual(['rename', 'export', 'unarchive', 'delete']);
    const archived = chatMenu(facts({ archived: true }));
    expect(archived.find((e) => e.id === 'delete')).toMatchObject({ divider: true, danger: true });
    expect(archived.filter((e) => e.danger).map((e) => e.id)).toEqual(['delete']);
  });

  it('says why an item cannot run now', () => {
    expect(chatMenu(facts()).every((e) => e.why === null)).toBe(true);
    const fresh = facts({ started: false });
    expect([why(fresh, 'branch'), why(fresh, 'export')]).toEqual([
      'lifecycle.why.notStarted',
      'lifecycle.why.empty',
    ]);
    expect(why(fresh, 'rename')).toBeNull();
    expect(why(fresh, 'archive')).toBeNull();
    expect(why(facts({ working: true }), 'branch')).toBe('lifecycle.why.working');
    expect(why(facts({ working: true }), 'archive')).toBeNull();
    const offline = facts({ available: false });
    expect(chatMenu(offline).every((e) => e.why === 'lifecycle.why.offline')).toBe(true);
  });
});

describe('what archiving would stop', () => {
  it('lists the turn, the agents and commands, the watchers and the schedule', () => {
    const live = new LiveSession('s1', (run) => run());
    expect(chatWork(live)).toEqual([]);
    live.running = true;
    live.state = 'working';
    live.parts.activity.put({
      taskId: 't1',
      kind: 'agent',
      status: 'running',
      background: true,
      ambient: false,
      title: 'Check resize callers',
    } as never);
    live.parts.activity.put({
      taskId: 't2',
      kind: 'shell',
      status: 'running',
      background: true,
      ambient: false,
      title: 'npm run dev',
    } as never);
    // Ambient tasks are not listed one by one: the CLI's count of them is.
    live.parts.activity.put({ taskId: 't3', kind: 'monitor', status: 'running', ambient: true } as never);
    live.parts.activity.live = { ids: ['t1', 't2'], ambient: 2 };
    live.parts.activity.schedule = [
      {
        id: 'j1',
        source: 'cron',
        toolUseId: null,
        humanSchedule: 'Every 5 minutes',
        recurring: true,
        nextFireAt: 5_000,
        expiresAt: null,
      },
      {
        id: 'j2',
        source: 'wakeup',
        toolUseId: null,
        humanSchedule: null,
        recurring: false,
        nextFireAt: 9_000,
        expiresAt: null,
      },
    ];
    expect(chatWork(live)).toEqual([
      { key: 'turn', kind: 'turn', title: null },
      { key: 'task:t1', kind: 'agent', title: 'Check resize callers' },
      { key: 'task:t2', kind: 'command', title: 'npm run dev' },
      { key: 'watcher', kind: 'watcher', count: 2 },
      { key: 'job:j1', kind: 'schedule', title: 'Every 5 minutes', at: 5_000 },
      { key: 'job:j2', kind: 'schedule', title: null, at: 9_000 },
    ]);
    // An ended process holds nothing.
    live.running = false;
    expect(chatWork(live)).toEqual([]);
  });

  it('counts a message on its way, a card that waits and the CLI saying it runs as the turn', () => {
    const live = new LiveSession('s1', (run) => run());
    const turn = [{ key: 'turn', kind: 'turn', title: null }];
    // A send that still launches the CLI: no process is there yet.
    live.sending = true;
    live.state = 'starting';
    expect(chatWork(live)).toEqual(turn);
    live.sending = false;
    expect(chatWork(live)).toEqual([]);
    live.running = true;
    live.state = 'idle';
    expect(chatWork(live)).toEqual([]);
    live.parts.activity.cliState = 'running';
    expect(chatWork(live)).toEqual(turn);
    live.parts.activity.cliState = 'idle';
    expect(chatWork(live)).toEqual([]);
  });

  it('never asks with an empty list after the core refused', () => {
    const live = new LiveSession('s1', (run) => run());
    live.running = true;
    live.state = 'idle';
    expect(refusedWork(live)).toEqual([{ key: 'other', kind: 'other' }]);
    expect(refusedWork(undefined)).toEqual([{ key: 'other', kind: 'other' }]);
    live.state = 'working';
    expect(refusedWork(live)).toEqual([{ key: 'turn', kind: 'turn', title: null }]);
  });

  it('knows whether the chat has a conversation', () => {
    const live = new LiveSession('s1', (run) => run());
    expect(hasConversation(undefined, 'Fix the build')).toBe(true);
    expect(hasConversation(undefined, '')).toBe(false);
    live.loaded = true;
    expect(hasConversation(live, 'Fix the build')).toBe(false);
    apply(live.timeline, ev('userPrompt', { text: 'hello', attachments: [] }));
    expect(hasConversation(live, '')).toBe(true);
  });
});

const CHAT_UI = {
  ...import.meta.glob(
    [
      '../components/chat/**/*.svelte',
      '../components/markdown/**/*.svelte',
      '../components/cards/**/*.svelte',
      '../components/ExternalLink.svelte',
    ],
    { query: '?raw', import: 'default', eager: true },
  ),
} as Record<string, string>;

describe('what a chat opens (chat.md 2.8)', () => {
  it('opens every web address through the link dialog, nothing by itself', () => {
    expect(Object.keys(CHAT_UI).length).toBeGreaterThan(40);
    for (const [file, text] of Object.entries(CHAT_UI))
      expect(text, file).not.toMatch(/openExternalUrl|window\.open|target="_blank"|location\.href\s*=/u);
    const callers = Object.entries(CHAT_UI)
      .filter(([, text]) => /(links|linkDialog)\.request\(/u.test(text))
      .map(([file]) => file.split('/').pop());
    for (const name of [
      'Inlines.svelte',
      'StepDetails.svelte',
      'ResourceLinks.svelte',
      'ExternalLink.svelte',
    ])
      expect(callers).toContain(name);
  });

  it('has the path menu of the design: open, browser, message, Explorer, copies', () => {
    const menu = CHAT_UI['../components/chat/PathMenu.svelte'] ?? '';
    const words = [...menu.matchAll(/t\('([a-zA-Z.]+)'\)/gu)].map((m) => m[1]);
    expect(words).toEqual([
      'paths.menu.open',
      'browser.openFile',
      'paths.menu.attach',
      'paths.menu.explorer',
      'paths.menu.copyPath',
      'paths.menu.copyRelative',
      'paths.menu.copyPath',
    ]);
    expect(menu).toContain('<Menu.Root kind="action"');
  });
});

const SOURCES = import.meta.glob(['../**/*.ts', '../**/*.svelte', '!../**/*.test.ts', '!../dev/**'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

describe('only the user archives a chat (plan R29)', () => {
  it('archives only through the actions of a click; nothing archives a chat by itself', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThan(300);
    const archiving = Object.entries(SOURCES)
      .filter(([, text]) => /sessions\.archive\(/u.test(text))
      .map(([file]) => file);
    expect(archiving).toEqual(['../stores/chatActions.svelte.ts']);
    const actions = SOURCES['../stores/chatActions.svelte.ts'] ?? '';
    // Archive and Unarchive, each from the user's click (the menu, the bar, Undo); no timer, no event.
    expect(actions.match(/sessions\.archive\(/gu)).toHaveLength(2);
    expect(actions).not.toMatch(/setTimeout|setInterval|\.listen\(|on[A-Z][a-zA-Z]*\(\(/u);
  });
});

describe('an archived chat takes no message (2.15)', () => {
  it('offers Add to message only in a chat that is not archived; its composer is the Archived bar', () => {
    const writers = Object.entries(SOURCES)
      .filter(([file, text]) => /sessions\.editDraft\(/u.test(text) && !file.endsWith('/ChatComposer.svelte'))
      .map(([file]) => file)
      .sort();
    expect(writers).toEqual([
      '../components/chat/PathMenu.svelte',
      '../components/file/EditorMenu.svelte',
      '../components/files/FileTree.svelte',
      '../components/files/ResultList.svelte',
    ]);
    for (const file of writers) expect(SOURCES[file], file).toMatch(/session\.archived/u);
    const dock = SOURCES['../components/chat/dock/ChatDock.svelte'] ?? '';
    // The dock's bar is the archived one first (ComposerBar's `barOf`), in the composer's place.
    expect(dock).toMatch(/archived: chat\.session\.archived/u);
    expect(dock).toMatch(/\{:else if bar\}/u);
    expect(SOURCES['../components/chat/dock/ComposerBar.svelte']).toMatch(
      /if \(facts\.archived\) return 'archived';/u,
    );
  });
});
