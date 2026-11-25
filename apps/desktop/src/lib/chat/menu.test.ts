// The chat menu (docs/design/redesign/chat.md 2.3; plan R29), what archiving would stop (2.15), the
// path menu (2.8) and the web links of a chat, which all go through the link dialog.

import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '$lib/runtime/types';
import { LiveSession } from '$lib/stores/sessions.svelte';
import { chatMenu, chatWork, hasConversation, type ChatMenuFacts } from './menu';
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
  it('lists the turn, and the agents and commands in the background', () => {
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
    // A watcher is never named: it is not the user's work.
    live.parts.activity.put({ taskId: 't3', kind: 'monitor', status: 'running', ambient: true } as never);
    expect(chatWork(live).map((w) => [w.kind, w.title])).toEqual([
      ['turn', null],
      ['agent', 'Check resize callers'],
      ['command', 'npm run dev'],
    ]);
    // An ended process holds nothing.
    live.running = false;
    expect(chatWork(live)).toEqual([]);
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
