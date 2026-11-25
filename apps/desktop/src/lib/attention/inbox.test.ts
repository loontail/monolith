// The chats that wait for the user and their order (docs/design/redesign/agents-inbox.md 2.3, 2.8).

import { describe, expect, it } from 'vitest';
import { chat } from '$lib/testing';
import { needsYouChats, nextNeedsYou, waitingCard, waitingSince, type WaitFacts } from './inbox';

/** A chat's live state with these open cards: id and when it opened (null: not in its rows yet). */
const live = (cards: Record<string, number | null>): WaitFacts => ({
  openCards: Object.keys(cards).map((id) => ({ request: { id } })),
  timeline: {
    get: (key) => {
      const ts = cards[key.replace(/^card:/u, '')];
      return ts == null ? undefined : ({ kind: 'card', ts } as never);
    },
  },
  parts: { activity: { liveTasks: [] } },
});
const blocked = { status: { state: 'blocked' as const, kind: 'permission' as const } };
const ids = (chats: { session: { id: string } }[]) => chats.map((c) => c.session.id);

describe('the card a chat waits with', () => {
  it('is the oldest one', () => {
    expect(waitingCard(live({ b: 30, a: 10, c: 20 }))).toEqual({ id: 'a', ts: 10 });
    // One that is not in the chat's rows yet is better than none, and worse than one that is.
    expect(waitingCard(live({ a: null }))).toEqual({ id: 'a', ts: null });
    expect(waitingCard(live({ a: null, b: 5 }))).toEqual({ id: 'b', ts: 5 });
    expect(waitingCard(live({}))).toBeNull();
    expect(waitingCard(undefined)).toBeNull();
  });

  it('says since when; before its cards are read the last event does', () => {
    const c = chat('c', 'p', blocked, 70);
    expect(waitingSince(c, live({ a: 40, b: 50 }))).toBe(40);
    expect(waitingSince(c, live({ a: null }))).toBe(70);
    expect(waitingSince(c, null)).toBe(70);
  });
});

describe('the chats that need you', () => {
  const chats = [
    chat('late', 'p1', {}, 300, { openInteractions: 2 }),
    chat('calm', 'p1', {}, 400),
    chat('busy', 'p2', { status: { state: 'working' } }, 500),
    chat('early', 'p2', blocked, 900),
    chat('old', 'p3', { ...blocked, archived: true }, 1),
  ];
  const facts: Record<string, WaitFacts> = { early: live({ r: 100 }) };

  it('come the longest wait first, one row per chat, and never archived', () => {
    expect(ids(needsYouChats(chats, (id) => facts[id]))).toEqual(['early', 'late']);
    expect(needsYouChats([], () => null)).toEqual([]);
  });

  it('follow each other on Ctrl+J, around the end', () => {
    const waiting = needsYouChats(chats, (id) => facts[id]);
    const next = (current: string | null) => nextNeedsYou(waiting, current)?.session.id ?? null;
    expect(next(null)).toBe('early');
    expect(next('calm')).toBe('early');
    expect(next('early')).toBe('late');
    expect(next('late')).toBe('early');
    expect(nextNeedsYou([], 'early')).toBeNull();
    // A chat that waits alone is the next one again: its card takes the focus.
    expect(nextNeedsYou(waiting.slice(0, 1), 'early')?.session.id).toBe('early');
  });
});
