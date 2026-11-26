// Attention (W3-11; docs/design/attention.md): what the taskbar count, the tray icon and the Windows
// notifications show, as pure functions. Nothing here picks, suggests or names another account (C5),
// and nothing answers a card (brief 8.4).

import { chatState } from '$lib/chats';
import type { SessionListItem } from '$lib/ipc/client';

/**
 * Something works in some chat: a turn runs or starts, or agents' work runs (`agents`; a command or
 * a watcher alone is not work). The tray's tooltip says it.
 */
export function anyWorking(
  chats: readonly Pick<SessionListItem, 'session'>[],
  agents: (id: string) => number,
): boolean {
  return chats.some((c) => chatState(c.session.status) === 'working' || agents(c.session.id) > 0);
}

/** What a toast click may do: open the chat and, for a card, show it; without a chat, the Inbox. */
export interface ToastTarget {
  sessionId: string | null;
  requestId: string | null;
}
