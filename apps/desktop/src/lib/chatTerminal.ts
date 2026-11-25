// "Open in terminal" (docs/design/redesign/chat.md 2.14, 6.4; ADR 0034): the one place where a chat
// reaches the terminal panel. The core starts the chat's CLI on its conversation
// (`session_open_terminal`, chat_terminal.rs); the panel shows it in a tab of its own, tagged with
// the chat's id, which the user types in as in any terminal. Nothing here writes into it: the
// panel's view and its input gate are the only way in, as for every shell. The chat code reaches
// this file only through the actions' wiring (stores/index.ts), loaded when it is first used.

import type { Result } from '$lib/runtime/types';
import { shellPanel, shellPort } from '$lib/terminal';

/**
 * The chat's CLI in a new tab named `label` (the user's click; `stopFirst` after "Stop and open"):
 * the panel opens on it. Restart, once it ended, opens it again without stopping anything.
 */
export function openChatTerminal(chatId: string, stopFirst: boolean, label: string): Promise<Result<null>> {
  const port = shellPort();
  return shellPanel.openTagged(
    label,
    chatId,
    (size) => port.openChat(chatId, stopFirst, label, size),
    (size) => port.openChat(chatId, false, label, size),
  );
}

/** Show terminal: the tab of the chat's running CLI, with the keyboard; false when none runs here. */
export function showChatTerminal(chatId: string): Promise<boolean> {
  return shellPanel.showTagged(chatId);
}
