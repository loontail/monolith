// A chat that goes on in another account (docs/design/redesign/accounts-settings.md 6.6): the move,
// its undo, and the hand-off of a summary to a new chat. The conversation shows each where it
// happened.

import { num, obj, str } from './read';
import type { EventParsers } from './registry';

export type MoveEvent =
  /** The chat goes on in this account from here. */
  | { type: 'accountMoved'; from: string; to: string }
  /** The move whose event had this `seq` was undone: it never happened. The chat's opt-in now. */
  | { type: 'accountMoveUndone'; of: number; bypassOptIn?: boolean }
  /** A summary of this chat started that one. */
  | { type: 'handedOff'; sessionId: string; title: string };

export const moveParsers: EventParsers<MoveEvent> = {
  accountMoved: ({ p, base }) => {
    const to = str(obj(p.to)?.name);
    return to ? { ...base, type: 'accountMoved', from: str(obj(p.from)?.name) ?? '', to } : null;
  },
  accountMoveUndone: ({ p, base }) => {
    const of = num(p.of);
    if (of === null) return null;
    const bypassOptIn = typeof p.bypassOptIn === 'boolean' ? p.bypassOptIn : undefined;
    return { ...base, type: 'accountMoveUndone', of, ...(bypassOptIn === undefined ? {} : { bypassOptIn }) };
  },
  handedOff: ({ p, base }) => {
    const to = obj(p.to);
    const sessionId = str(to?.sessionId);
    return sessionId ? { ...base, type: 'handedOff', sessionId, title: str(to?.name) ?? '' } : null;
  },
};
