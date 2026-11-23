// Chat header slots (W2-00b): badges before the state pill, and the items of the chat menu
// ("…"). A WP adds its component and one line in a list (e.g. a running-work chip, Branch
// chat, Archive). Menu items are DropdownMenu.Item elements, run only on the user's click.

import type { SessionListItem } from '$lib/ipc/client';
import type { Slot } from '$lib/slots';
import type { LiveSession } from '$lib/stores/sessions.svelte';
import RenameItem from './RenameItem.svelte';
import StopItem from './StopItem.svelte';

export interface HeaderProps {
  chat: SessionListItem;
  /** The chat's live state, once the view opened it. */
  session: LiveSession | undefined;
}

export interface HeaderMenuProps extends HeaderProps {
  /** Starts the title edit in the header. */
  rename: () => void;
}

export const HEADER_BADGES: Slot<HeaderProps> = [];

export const HEADER_MENU_ITEMS: Slot<HeaderMenuProps> = [
  { id: 'rename', component: RenameItem },
  { id: 'stop', component: StopItem },
];
