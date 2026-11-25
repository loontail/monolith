// Which chats wait for the user, and in which order (docs/design/redesign/agents-inbox.md 2.3,
// 2.8): the Inbox's rows, its number in the side bar and on the taskbar, and Ctrl+J count and
// order the same list. Chats, not cards, and archived ones never.

import type { ChatItem } from '$lib/chat/timeline.svelte';
import { lastActivity } from '$lib/chats';
import type { SessionListItem } from '$lib/ipc/client';
import type { SessionId } from '$lib/runtime/types';
import { chatMark, type LiveFacts } from './marks';

/** What is read of a chat's live state: its open cards and where they stand in the chat. */
export interface WaitFacts extends LiveFacts {
  readonly openCards: readonly { readonly request: { readonly id: string } }[];
  readonly timeline: { get(key: string): ChatItem | undefined };
}

/** The oldest card a chat waits with; null while none is known here. */
export function waitingCard(live: WaitFacts | null | undefined): { id: string; ts: number | null } | null {
  let oldest: { id: string; ts: number | null } | null = null;
  for (const card of live?.openCards ?? []) {
    const row = live?.timeline.get(`card:${card.request.id}`);
    const ts = row?.kind === 'card' ? row.ts : null;
    if (oldest === null || (ts !== null && (oldest.ts === null || ts < oldest.ts)))
      oldest = { id: card.request.id, ts };
  }
  return oldest;
}

/** Since when a chat waits: its oldest card, or its last event while its cards are not read. */
export function waitingSince(item: SessionListItem, live: WaitFacts | null | undefined): number {
  return waitingCard(live)?.ts ?? lastActivity(item);
}

/** The chats that need the user, the longest wait first. */
export function needsYouChats(
  chats: readonly SessionListItem[],
  live: (id: SessionId) => WaitFacts | null | undefined,
): SessionListItem[] {
  return chats
    .filter((c) => !c.session.archived && chatMark(c, live(c.session.id), false) === 'needsYou')
    .map((c) => ({ chat: c, since: waitingSince(c, live(c.session.id)) }))
    .sort((a, b) => a.since - b.since)
    .map((x) => x.chat);
}

/**
 * The chat Ctrl+J goes to: the one after `current` in the waiting order, around the end; the
 * first one when `current` does not wait; null when nothing waits.
 */
export function nextNeedsYou(
  waiting: readonly SessionListItem[],
  current: SessionId | null,
): SessionListItem | null {
  const at = waiting.findIndex((c) => c.session.id === current);
  return waiting[(at + 1) % Math.max(1, waiting.length)] ?? null;
}
