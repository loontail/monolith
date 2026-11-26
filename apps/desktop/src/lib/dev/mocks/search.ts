// DEV ONLY. What was written in the chats, for Search (docs/design/redesign/shell.md 2.9): the prompts
// and the answers of the mock histories, found by the starts of their words, as the core's index does.

import type { ChatHit } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import { okData, wait, type MockArea } from './registry';
import type { MockWorld } from './world';

/** Characters of a text around its first match. */
const BEFORE = 40;
const AFTER = 80;

interface Text {
  event: SessionEvent;
  from: ChatHit['from'];
  text: string;
}

/** Each prompt, and each turn's last text under the event that ended the turn. */
function textsOf(events: readonly SessionEvent[]): Text[] {
  const out: Text[] = [];
  let answer = '';
  for (const event of events) {
    const payload = event.payload as Record<string, unknown> | null;
    const text = typeof payload?.text === 'string' ? payload.text : '';
    if (event.kind.type === 'agentText') answer = text;
    else if (event.kind.type === 'userPrompt') out.push({ event, from: 'user', text });
    else if (event.kind.type === 'turnCompleted' && answer !== '') {
      out.push({ event, from: 'answer', text: answer });
      answer = '';
    }
  }
  return out;
}

const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

function partsOf(text: string, words: readonly string[]): ChatHit['parts'] {
  const first = new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.map(escape).join('|')})`, 'iu');
  const at = text.search(first);
  // From and to the start of a word, as the index cuts.
  const start = (i: number) => Math.max(0, text.lastIndexOf(' ', i) + 1);
  const from = at - BEFORE > 0 ? start(at - BEFORE) : 0;
  const to = at + AFTER < text.length ? start(at + AFTER) - 1 : text.length;
  const cut = `${from > 0 ? '…' : ''}${text.slice(from, to)}${to < text.length ? '…' : ''}`;
  const hits = new RegExp(`((?<![\\p{L}\\p{N}])(?:${words.map(escape).join('|')})[\\p{L}\\p{N}]*)`, 'giu');
  return cut
    .split(hits)
    .map((part, i) => ({ text: part, hit: i % 2 === 1 }))
    .filter((part) => part.text !== '');
}

function find(world: MockWorld, query: string, limit: number): ChatHit[] {
  const words = query
    .toLowerCase()
    .split(/\s+/u)
    .filter((word) => /[\p{L}\p{N}]/u.test(word));
  if (words.length === 0) return [];
  const starts = words.map((word) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(word)}`, 'iu'));
  const hits: ChatHit[] = [];
  for (const [id, session] of world.sessions) {
    const text = textsOf(session.events).findLast((t) => starts.every((start) => start.test(t.text)));
    if (!text) continue;
    hits.push({
      sessionId: id,
      seq: text.event.seq,
      itemId: text.event.itemId,
      from: text.from,
      ts: text.event.ts,
      parts: partsOf(text.text, words),
    });
  }
  return hits.slice(0, limit);
}

export const search: MockArea = {
  flags: {
    'search-fails': 'the messages cannot be searched the first time',
    'search-slow': 'the messages are searched for a long time',
  },
  api: (world) => {
    let refuses = world.flags.has('search-fails');
    return {
      chatsSearch: async (query, limit) => {
        if (world.flags.has('search-slow')) return new Promise(() => {});
        await wait(30);
        if (refuses) {
          refuses = false;
          return { status: 'error' as const, error: { kind: 'storage' as const, message: 'locked' } };
        }
        return okData(find(world, query, limit));
      },
    };
  },
};
