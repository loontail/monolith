// The chat lifecycle's pure parts (W3-08; docs/design/chat-structured.md 15): the session
// commands the chat menu sends as the user's visible message (`/compact [focus]`, `/recap`,
// `/goal clear`), the goal chip's state from what the user typed, and the Claude Code
// session id the menu copies. Nothing here sends; the store sends on the click (C4).

import type { SessionListItem } from '$lib/ipc/client';

/** The aliases of `/goal clear` (Claude Code's goal docs). */
export const GOAL_CLEAR = ['clear', 'stop', 'off', 'reset', 'none', 'cancel'] as const;

/** The longest goal condition Claude Code takes. */
export const MAX_GOAL_CHARS = 4000;

/** The message "Compact now" sends: exactly `/compact`, or `/compact <focus>`. */
export function compactText(focus: string): string {
  const f = focus.trim();
  return f === '' ? '/compact' : `/compact ${f}`;
}

/** The message "Recap" sends. */
export const RECAP_TEXT = '/recap';

/** The message the goal chip's Clear sends. */
export const GOAL_CLEAR_TEXT = '/goal clear';

/** The arguments of `/<name>` when `text` is that command, or null. */
function command(text: string, name: string): string | null {
  const t = text.trim();
  if (!t.startsWith(`/${name}`)) return null;
  const rest = t.slice(name.length + 1);
  if (rest !== '' && !/^\s/u.test(rest)) return null;
  return rest.trim();
}

/**
 * The goal after the user's message `text`: a condition for `/goal <condition>`, null for
 * `/goal clear` (or an alias) and `/clear`, `undefined` when the message does not change
 * it (`/goal` alone only shows the status). Claude Code also ends a goal on its own (met,
 * impossible, an error to fix); that has no documented event yet, so the chip keeps it
 * until the user clears it or starts over.
 */
export function goalAfter(text: string): string | null | undefined {
  if (command(text, 'clear') !== null) return null;
  const args = command(text, 'goal');
  if (args === null || args === '') return undefined;
  if ((GOAL_CLEAR as readonly string[]).includes(args.toLowerCase())) return null;
  return [...args].slice(0, MAX_GOAL_CHARS).join('');
}

/** The Claude Code session id of a chat (its latest conversation), for "Copy session id". */
export function cliSessionId(chat: SessionListItem): string | null {
  const id = chat.session.vendorSessions.at(-1)?.vendorSessionId ?? '';
  return /^[A-Za-z0-9-]{1,64}$/u.test(id) ? id : null;
}
