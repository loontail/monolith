// What keeps a long chat still (docs/design/redesign/chat.md 5.1): the rows of a finished turn are
// kept while nothing they were made of changed, and opening one line makes the rows of its turn
// alone anew. Runs in the browser build: there deriveds are cached and effects run.

import { flushSync } from 'svelte';
import { describe, expect, it } from 'vitest';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import { chatEvent, type ChatEvent } from './events';
import { OpenKeys } from './openKeys.svelte';
import { ChatTimeline } from './timeline.svelte';
import { TurnRows } from './turnCache.svelte';
import { viewRows, type ViewRow } from './turns';

let seq = 0;
function ev(kind: string, payload: Record<string, Value> = {}): SessionEvent {
  seq += 1;
  return {
    seq,
    ts: seq * 1000,
    sessionId: 's1',
    turnId: null,
    itemId: `i${seq}`,
    kind: { type: 'other', value: kind },
    payload,
    source: 'stream',
    raw: null,
  };
}
const events = (...list: SessionEvent[]): ChatEvent[] =>
  list.map(chatEvent).filter((e): e is ChatEvent => e !== null);
const turn = (n: number) => [
  ev('userPrompt', { text: `ask ${n}`, attachments: [] }),
  ev('toolCallStarted', { toolUseId: `r${n}`, name: 'Read', kind: 'read', input: { file_path: `a${n}` } }),
  ev('toolCallFinished', { toolUseId: `r${n}`, result: { text: 'ok', truncated: false, bytes: 2 } }),
  ev('agentText', { messageId: `m${n}`, blockIndex: 0, text: `answer ${n}` }),
  ev('turnCompleted', { durationMs: 1, usage: {} }),
];

describe('the rows of finished turns', () => {
  it('are kept while nothing they are made of changed; one opened line remakes its turn only', () => {
    const timeline = new ChatTimeline((run) => run());
    timeline.apply(events(...turn(1), ...turn(2)));
    const open = new OpenKeys();
    const cache = new TurnRows();
    let rows: ViewRow[] = [];
    const stop = $effect.root(() => {
      const all = $derived(
        viewRows({
          items: timeline.items,
          running: false,
          open,
          held: () => false,
          card: () => undefined,
          confirmed: () => false,
          live: () => null,
          waiting: () => false,
          cache,
        }),
      );
      $effect(() => {
        rows = all;
      });
    });
    try {
      flushSync();
      const first = rows;
      expect(first.map((r) => r.kind)).toEqual(['user', 'work', 'text', 'user', 'work', 'text', 'foot']);
      // A new turn: the rows of the first are the same objects (the list's first row is its copy
      // without space above it); the one before it was the last and is made anew.
      timeline.apply(events(ev('userPrompt', { text: 'ask 3', attachments: [] })));
      flushSync();
      expect(rows.slice(1, 3).every((r, i) => r === first[i + 1])).toBe(true);
      expect(rows.slice(3, 6).map((r) => r.kind)).toEqual(['user', 'work', 'text']);
      // Opening the first turn's line remakes that turn alone.
      const before = rows;
      open.toggle(['r1']);
      flushSync();
      expect(rows.map((r) => r.kind).slice(0, 5)).toEqual(['user', 'work', 'step', 'workEnd', 'text']);
      const second = rows.findIndex((r) => r.kind === 'user' && r !== rows[0]);
      expect(rows[second]).toBe(before[3]);
      // Closed again: the same rows as before it opened, by content.
      open.toggle(['r1']);
      flushSync();
      expect(rows.map((r) => r.kind)).toEqual(before.map((r) => r.kind));
    } finally {
      stop();
    }
  });
});

describe('what is opened', () => {
  it('is kept by key; a line of several keys is open when one of them is', () => {
    const open = new OpenKeys();
    expect(open.has('a')).toBe(false);
    expect(open.toggle(['a', 'b'])).toBe(true);
    expect(open.has('a')).toBe(true);
    expect(open.has('b')).toBe(false);
    // The same line, merged with another: open, since one of its keys is.
    expect(['b', 'c', 'a'].some((k) => open.has(k))).toBe(true);
    expect(open.toggle(['b', 'c', 'a'])).toBe(false);
    expect(['a', 'b', 'c'].some((k) => open.has(k))).toBe(false);
    open.set('step:x', true);
    expect(open.has('step:x')).toBe(true);
  });
});
