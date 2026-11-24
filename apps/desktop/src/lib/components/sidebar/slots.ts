// Sidebar slots (W2-00b). A chat row has three: `leading` (before the state icon, e.g. the
// account avatar), `glyphs` (right after the state icon, e.g. a worktree or branch glyph) and
// `trailing` (at the end, e.g. a running-work badge). The row's accessible name is its
// title, account and state, then what the glyphs and trailing badges say. A collapsed project shows
// its counts (PROJECT_COUNTS): each counts some of its chats and renders when non-zero. A WP
// adds its component and one line in a list; nothing here may offer another account (C5).
// The state counts (W2-07b) count by `rowState`, the function behind each row's state icon,
// so they always match the rows. W3-01b: a chat row's background work (`trailing`) and a
// project's sum (`background`) read the same per-chat count, so the sum is the rows' total.

import type { Component } from 'svelte';
import { sumBackground } from '$lib/activity/aggregates';
import { rowState, type ChatState } from '$lib/chats';
import type { SessionListItem } from '$lib/ipc/client';
import type { Slot } from '$lib/slots';
import { sessions } from '$lib/stores';
import ProjectRunning from '../activity/ProjectRunning.svelte';
import RunningChip from '../activity/RunningChip.svelte';
import SidebarBypassBadge from '../bypass/SidebarBypassBadge.svelte';
import BranchGlyph from '../chat/branch/BranchGlyph.svelte';
import WorktreeGlyph from '../worktrees/WorktreeGlyph.svelte';
import AccountAvatar from './AccountAvatar.svelte';
import FailedCount from './FailedCount.svelte';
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
  // W3-04: the account's avatar, hidden with one account (profiles.md 3.7).
  leading: [{ id: 'account', component: AccountAvatar }],
  // W2-11: worktree chats under their project with a branch glyph (ux-patterns 1.6).
  // W3-12: a branch, with the chat it continues in its tooltip (profiles.md 3.7).
  glyphs: [
    { id: 'worktree', component: WorktreeGlyph },
    { id: 'branch', component: BranchGlyph },
  ],
  trailing: [
    // W3-03: a bypass chat (ux-audit P0-3).
    { id: 'bypass', component: SidebarBypassBadge },
    // W3-01b: background work, the CLI's live set and pending jobs ("2 agents · 1 command").
    { id: 'background', component: RunningChip },
  ],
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

/** How many of the chats are in `state` (a result not yet seen is not counted). */
const inState = (state: ChatState) => (chats: readonly SessionListItem[]) =>
  chats.filter((c) => rowState(c) === state).length;

/** The background work of the chats, added up (the numbers their rows show). */
export const inBackground = (chats: readonly SessionListItem[]): number =>
  sumBackground(chats.map((c) => sessions.activity.backgroundOf(c.session.id))).total;

export const PROJECT_COUNTS: readonly ProjectCount[] = [
  { id: 'waiting', count: inState('attention'), component: WaitingCount },
  { id: 'working', count: inState('working'), component: WorkingCount },
  { id: 'failed', count: inState('error'), component: FailedCount },
  // W3-01b: the chats' background tasks and pending jobs.
  { id: 'background', count: inBackground, component: ProjectRunning },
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
