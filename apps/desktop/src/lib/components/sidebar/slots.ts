// Sidebar slots (W2-00b). A chat row has three: `leading` (before the state icon, e.g. an
// account avatar), `glyphs` (right after the state icon, e.g. a worktree or branch glyph) and
// `trailing` (before the account dot, e.g. a running-work badge). A collapsed project shows
// its counts (PROJECT_COUNTS): each counts some of its chats and renders when non-zero. A WP
// adds its component and one line in a list; nothing here may offer another account (C5).

import type { Component } from 'svelte';
import { chatState } from '$lib/chats';
import type { SessionListItem } from '$lib/ipc/client';
import type { Slot } from '$lib/slots';
import WaitingCount from './WaitingCount.svelte';
import WorkingCount from './WorkingCount.svelte';

export interface ChatRowProps {
  item: SessionListItem;
}

export interface ChatRowSlots {
  leading: Slot<ChatRowProps>;
  glyphs: Slot<ChatRowProps>;
  trailing: Slot<ChatRowProps>;
}

export const CHAT_ROW_SLOTS: ChatRowSlots = {
  leading: [],
  glyphs: [],
  trailing: [],
};

export interface ProjectCountProps {
  count: number;
}

export interface ProjectCount {
  readonly id: string;
  /** How many of the project's chats it counts. */
  count(chats: readonly SessionListItem[]): number;
  readonly component: Component<ProjectCountProps>;
}

export const PROJECT_COUNTS: readonly ProjectCount[] = [
  {
    id: 'waiting',
    count: (chats) =>
      chats.filter((c) => chatState(c.session.status) === 'attention' || c.openInteractions > 0).length,
    component: WaitingCount,
  },
  {
    id: 'working',
    count: (chats) => chats.filter((c) => chatState(c.session.status) === 'working').length,
    component: WorkingCount,
  },
];

/** The counts a collapsed project shows: the non-zero ones, in list order. */
export function projectCounts(
  chats: readonly SessionListItem[],
  counts: readonly ProjectCount[] = PROJECT_COUNTS,
): { id: string; value: number; component: Component<ProjectCountProps> }[] {
  return counts
    .map((c) => ({ id: c.id, value: c.count(chats), component: c.component }))
    .filter((c) => c.value > 0);
}
