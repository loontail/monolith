// Chat header slots (W2-00b): badges, and the items of the chat menu. Since W3-13 phase B the
// header row is gone and the chat tab in the title bar renders both (components/layout/
// ChatTab.svelte): badges as small glyphs (compact), the items in the tab's menu. The names
// stay so work packages that register here need no rebase. A WP adds its component and one
// line in a list (e.g. Branch chat, Archive). Menu items are DropdownMenu.Item elements, run
// only on the user's click.

import type { SessionListItem } from '$lib/ipc/client';
import type { Slot } from '$lib/slots';
import type { LiveSession } from '$lib/stores/sessions.svelte';
import ContinueAccountItem from '../../accounts/ContinueAccountItem.svelte';
import RunningChip from '../../activity/RunningChip.svelte';
import TerminalItem from '../../accounts/TerminalItem.svelte';
import BranchItem from '../branch/BranchItem.svelte';
import HeaderBypassBadge from '../../bypass/HeaderBypassBadge.svelte';
import BranchBadge from '../../worktrees/BranchBadge.svelte';
import OpenFolderItem from '../../worktrees/OpenFolderItem.svelte';
import RemoveWorktreeItem from '../../worktrees/RemoveWorktreeItem.svelte';
import HeaderLifecycleItems from '../lifecycle/HeaderLifecycleItems.svelte';
import RenameItem from './RenameItem.svelte';
import StopItem from './StopItem.svelte';

export interface HeaderProps {
  chat: SessionListItem;
  /** The chat's live state, once the view opened it. */
  session: LiveSession | undefined;
  /** In the chat tab: a glyph only, its words in the tooltip and the label. */
  compact?: boolean;
}

export interface HeaderMenuProps extends HeaderProps {
  /** Starts the title edit in the chat tab. */
  rename: () => void;
}

export const HEADER_BADGES: Slot<HeaderProps> = [
  // W2-11: a worktree chat's branch.
  { id: 'worktreeBranch', component: BranchBadge },
  // W3-03: a bypass chat.
  { id: 'bypass', component: HeaderBypassBadge },
  // W3-01b: the old header's "N running" chip, as a glyph and a number on the chat tab.
  { id: 'background', component: RunningChip },
];

export const HEADER_MENU_ITEMS: Slot<HeaderMenuProps> = [
  { id: 'rename', component: RenameItem },
  { id: 'stop', component: StopItem },
  // W2-11: worktree chats only.
  { id: 'worktreeOpenFolder', component: OpenFolderItem },
  { id: 'worktreeRemove', component: RemoveWorktreeItem },
  // W3-12: Branch chat, a new chat of the same account (its dialog, then the branch).
  { id: 'branch', component: BranchItem },
  // W3-04: the chat's account (profiles.md 3.3); the copy itself is W4-09.
  { id: 'continueAccount', component: ContinueAccountItem },
  { id: 'terminal', component: TerminalItem },
  // W3-08: Compact now…, Recap, Copy session id, Open folder, Export, Archive, Delete….
  { id: 'lifecycle', component: HeaderLifecycleItems },
];
