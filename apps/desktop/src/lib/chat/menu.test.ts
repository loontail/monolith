// The chat menu (docs/design/redesign/chat.md 2.3), what its actions would stop (2.14, 2.15), the
// terminal's divider (2.14), the path menu (2.8) and the web links of a chat, which all go through
// the link dialog.

import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '$lib/runtime/types';
import { LiveSession } from '$lib/stores/sessions.svelte';
import { chatMenu, chatWork, hasConversation, type ChatMenuFacts } from './menu';
import { ChatTimeline, TerminalItem } from './timeline.svelte';
import { chatEvent, type ChatEvent } from './events';
import { viewRows } from './turns';

const facts = (patch: Partial<ChatMenuFacts> = {}): ChatMenuFacts => ({
  archived: false,
  available: true,
  started: true,
  working: false,
  terminalResume: true,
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
  it('has exactly five items, an archived chat four', () => {
    expect(ids(facts())).toEqual(['rename', 'branch', 'terminal', 'export', 'archive']);
    expect(ids(facts({ archived: true }))).toEqual(['rename', 'export', 'unarchive', 'delete']);
    const archived = chatMenu(facts({ archived: true }));
    expect(archived.find((e) => e.id === 'delete')).toMatchObject({ divider: true, danger: true });
    expect(archived.filter((e) => e.danger).map((e) => e.id)).toEqual(['delete']);
  });

  it('leaves out what the agent cannot do, never disables it for that', () => {
    expect(ids(facts({ terminalResume: false }))).toEqual(['rename', 'branch', 'export', 'archive']);
  });

  it('says why an item cannot run now', () => {
    expect(chatMenu(facts()).every((e) => e.why === null)).toBe(true);
    const fresh = facts({ started: false });
    expect([why(fresh, 'branch'), why(fresh, 'terminal'), why(fresh, 'export')]).toEqual([
      'lifecycle.why.notStarted',
      'lifecycle.why.notStarted',
      'lifecycle.why.empty',
    ]);
    expect(why(fresh, 'rename')).toBeNull();
    expect(why(fresh, 'archive')).toBeNull();
    expect(why(facts({ working: true }), 'branch')).toBe('lifecycle.why.working');
    expect(why(facts({ working: true }), 'terminal')).toBeNull();
    const offline = facts({ available: false });
    expect(chatMenu(offline).every((e) => e.why === 'lifecycle.why.offline')).toBe(true);
  });
});

describe('what an action would stop', () => {
  it('lists the turn, the agents and commands in the background, and the terminal', () => {
    const live = new LiveSession('s1', (run) => run());
    expect(chatWork(live, true)).toEqual([]);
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
    live.timeline.terminal = 5;
    expect(chatWork(live, true).map((w) => [w.kind, w.title])).toEqual([
      ['turn', null],
      ['agent', 'Check resize callers'],
      ['command', 'npm run dev'],
      ['terminal', null],
    ]);
    // Open in terminal keeps nothing of a terminal to stop.
    expect(chatWork(live, false).map((w) => w.kind)).toEqual(['turn', 'agent', 'command']);
    // An ended process holds nothing.
    live.running = false;
    expect(chatWork(live, false)).toEqual([]);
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

describe('the chat in a terminal (chat.md 2.14)', () => {
  it('is locked while its CLI runs there, and a divider marks where it left off', () => {
    const t = new ChatTimeline((run) => run());
    apply(t, ev('userPrompt', { text: 'hello', attachments: [] }), ev('chatTerminal', { open: true }));
    expect(t.terminal).not.toBeNull();
    expect(t.items.some((i) => i instanceof TerminalItem)).toBe(false);
    apply(t, ev('chatTerminal', { open: false }));
    expect(t.terminal).toBeNull();
    const item = t.items.at(-1);
    expect(item).toBeInstanceOf(TerminalItem);
    // A close without an open (a sweep of nothing) draws nothing; junk is dropped.
    apply(t, ev('chatTerminal', { open: false }), ev('chatTerminal', { open: 'yes' }));
    expect(t.items.filter((i) => i instanceof TerminalItem)).toHaveLength(1);
    const rows = viewRows({
      items: t.items,
      running: false,
      open: { has: () => false },
      held: () => false,
      card: () => undefined,
      confirmed: () => false,
      live: () => null,
      waiting: () => false,
    });
    expect(
      rows.filter((r) => r.kind === 'divider').map((r) => (r.kind === 'divider' ? r.divider.kind : '')),
    ).toEqual(['terminal']);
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
