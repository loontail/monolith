// What Search found in a chat, in its conversation (docs/design/redesign/shell.md 6.1): the row of the
// stored event, and the words in that row's text.

import { describe, expect, it } from 'vitest';
import { ChatTimeline, type ChatItem } from '$lib/chat/timeline.svelte';
import { chatEvent } from '$lib/chat/events';
import type { Value } from '$lib/ipc/client';
import { notConnected } from '$lib/runtime';
import type { SessionEvent } from '$lib/runtime/types';
import { SessionsStore } from '$lib/stores/sessions.svelte';
import { hitRanges, revealKey, type RevealTarget } from './reveal';

const item = (kind: ChatItem['kind'], key: string, extra: object = {}) =>
  ({ kind, key, ...extra }) as unknown as ChatItem;
const stored = (seq: number, type: string, payload: Value, itemId: string | null = null) =>
  ({
    sessionId: 's1',
    seq,
    ts: 1000 + seq,
    turnId: null,
    itemId,
    kind: { type },
    payload,
    source: 'stream',
    raw: null,
  }) as unknown as SessionEvent;
const answer = (seq: number, ...hits: string[]): RevealTarget => ({
  seq,
  itemId: null,
  from: 'answer',
  parts: hits.map((text) => ({ text, hit: true })),
});

describe('the row of what was found', () => {
  const items = [
    item('user', 'user:u1', { itemId: 'u1' }),
    item('text', 'text:1', { text: 'I look at the terminal first.' }),
    item('tool', 'tool:1'),
    item('text', 'text:2', { text: 'The **resize** is clamped.' }),
    item('turn', 'turn:7'),
    // Sent in this run: its key is its own, its id the stored event's.
    item('user', 'local:4', { itemId: 'u2' }),
    item('user', 'user:9', { itemId: null }),
    item('turn', 'turn:11'),
  ];

  it('is the prompt, by its id or its event', () => {
    expect(revealKey(items, { seq: 1, itemId: 'u1', from: 'user' })).toBe('user:u1');
    expect(revealKey(items, { seq: 8, itemId: 'u2', from: 'user' })).toBe('local:4');
    expect(revealKey(items, { seq: 9, itemId: null, from: 'user' })).toBe('user:9');
    expect(revealKey(items, { seq: 5, itemId: 'u9', from: 'user' })).toBeNull();
  });

  it('is the text of the turn that says it, else the one it ended with', () => {
    expect(revealKey(items, answer(7, 'resize'))).toBe('text:2');
    expect(revealKey(items, answer(7, 'terminal'))).toBe('text:1');
    expect(revealKey(items, answer(7, 'elsewhere'))).toBe('text:2');
    expect(revealKey(items, answer(7))).toBe('text:2');
    // A turn without a text: its end.
    expect(revealKey(items, answer(11, 'resize'))).toBe('turn:11');
    expect(revealKey(items, answer(12, 'resize'))).toBeNull();
  });

  it('is of its own turn: the turn before ends where it failed or was stopped', () => {
    const before = item('text', 'text:a', { text: 'The resize first.' });
    const rest = [item('tool', 'tool:b'), item('turn', 'turn:5')];
    expect(revealKey([before, item('failed', 'failed:3'), ...rest], answer(5, 'resize'))).toBe('turn:5');
    expect(revealKey([before, item('stopped', 'stopped:3'), ...rest], answer(5, 'resize'))).toBe('turn:5');
  });

  it('has the keys of a conversation that is read from the store', () => {
    const timeline = new ChatTimeline((run) => run());
    const events = [
      stored(1, 'userPrompt', { text: 'Clamp it', attachments: [], queued: false }, 'u1'),
      stored(2, 'agentText', { text: 'Clamped the resize.', blockId: 'b1' }, 'm1'),
      stored(4, 'turnCompleted', { lastAssistantMessage: 'Clamped the resize.' }),
    ];
    timeline.apply(events.map(chatEvent).filter((e) => e !== null));
    timeline.flush();
    const keys = timeline.items.map((i) => i.key);
    expect(revealKey(timeline.items, { seq: 1, itemId: 'u1', from: 'user' })).toBe('user:u1');
    expect(keys).toContain('turn:4');
    const text = timeline.items.find((i) => i.kind === 'text');
    expect(text).toBeDefined();
    expect(revealKey(timeline.items, answer(4, 'resize'))).toBe(text?.key);
  });
});

describe('the words of what was found', () => {
  const root = (html: string) => {
    const el = document.createElement('div');
    el.innerHTML = html;
    document.body.replaceChildren(el);
    return el;
  };
  const texts = (ranges: Range[]) => ranges.map((range) => range.toString());

  it('are in the passage they were found in, through its markup', () => {
    const el = root('<p>The resize came.</p><p>Then <b>the</b> <code>resize</code> was clamped twice.</p>');
    const ranges = hitRanges(el, [
      { text: '…then the ', hit: false },
      { text: 'resize', hit: true },
      { text: ' was ', hit: false },
      { text: 'clamped', hit: true },
    ]);
    expect(texts(ranges)).toEqual(['resize', 'clamped']);
    expect(ranges[0]?.startContainer.parentElement?.tagName).toBe('CODE');
  });

  it('in a passage that begins and ends inside a word', () => {
    const el = root('<p>Resize the window: the host refuses it and the frame is never redrawn.</p>');
    const parts = [
      { text: 'ize the window: the ', hit: false },
      { text: 'host', hit: true },
      { text: ' refuses it and the fra', hit: false },
    ];
    expect(texts(hitRanges(el, parts))).toEqual(['host']);
    const both = [
      { text: 'dow: the ', hit: false },
      { text: 'host', hit: true },
      { text: ' ', hit: false },
      { text: 'refuses', hit: true },
      { text: ' it', hit: false },
    ];
    expect(texts(hitRanges(el, both))).toEqual(['host', 'refuses']);
  });

  it('are at their first place where the passage reads otherwise', () => {
    const el = root('<p>See <a href="#">the docs</a>: Resize is clamped.</p>');
    const parts = [
      { text: 'see [the docs](https://example.org): ', hit: false },
      { text: 'resize', hit: true },
    ];
    expect(texts(hitRanges(el, parts))).toEqual(['Resize']);
  });

  it('are none where nothing was found', () => {
    expect(hitRanges(root('<p>text</p>'), [{ text: 'text', hit: false }])).toEqual([]);
    expect(hitRanges(root('<p>text</p>'), [{ text: 'other', hit: true }])).toEqual([]);
    expect(hitRanges(root(''), [])).toEqual([]);
  });
});

describe('what a chat is asked to show', () => {
  it('is the words Search found until the transcript has their row, or a call by its key', () => {
    const hooks = { reloadSessions: async () => {}, patchSession: () => {}, projectOf: () => 'p1' };
    const store = new SessionsStore(
      () => notConnected,
      hooks,
      (run) => run(),
    );
    const found = answer(7, 'resize');
    store.reveal('s1', found);
    expect(store.revealing).toEqual({ id: 's1', target: found });
    // A panel's call goes to the chat's view, as the call at the top it runs in.
    store.reveal('s1', { key: 'tool:1' });
    expect(store.get('s1')?.parts.view.reveal).toMatchObject({ key: 'tool:1' });
    expect(store.revealing).toEqual({ id: 's1', target: found });
  });
});
