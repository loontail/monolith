// The items of the chat menu (./ChatMenu.svelte), until CH-4 writes the menu anew. They are
// DropdownMenu.Item elements, run only on the user's click.

import type { SessionListItem } from '$lib/ipc/client';
import type { Slot } from '$lib/slots';
import type { LiveSession } from '$lib/stores/sessions.svelte';
import ContinueAccountItem from '../../accounts/ContinueAccountItem.svelte';
import TerminalItem from '../../accounts/TerminalItem.svelte';
import BranchItem from '../branch/BranchItem.svelte';
import OpenFolderItem from '../../worktrees/OpenFolderItem.svelte';
import RemoveWorktreeItem from '../../worktrees/RemoveWorktreeItem.svelte';
import HeaderLifecycleItems from '../lifecycle/HeaderLifecycleItems.svelte';
import RenameItem from './RenameItem.svelte';
import StopItem from './StopItem.svelte';

export interface HeaderProps {
  chat: SessionListItem;
  /** The chat's live state, once the view opened it. */
  session: LiveSession | undefined;
}

export interface HeaderMenuProps extends HeaderProps {
  /** Starts the title's edit in the header. */
  rename: () => void;
}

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
