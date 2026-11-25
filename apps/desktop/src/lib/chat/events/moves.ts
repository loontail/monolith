// A chat that goes on elsewhere (docs/design/redesign/accounts-settings.md 6.6, chat.md 2.14): in
// another account (the move, its undo), in a new chat (the hand-off of a summary), or in its CLI's
// own terminal for a while. The conversation shows each where it happened.

import { num, obj, str } from './read';
import type { EventParsers } from './registry';

export type MoveEvent =
  /** The chat goes on in this account from here. */
  | { type: 'accountMoved'; from: string; to: string }
  /** The move whose event had this `seq` was undone: it never happened. */
  | { type: 'accountMoveUndone'; of: number }
  /** A summary of this chat started that one. */
  | { type: 'handedOff'; sessionId: string; title: string }
  /** Its CLI runs on the conversation in a terminal (`open`), or did until now. */
  | { type: 'chatTerminal'; open: boolean };

export const moveParsers: EventParsers<MoveEvent> = {
  accountMoved: ({ p, base }) => {
    const to = str(obj(p.to)?.name);
    return to ? { ...base, type: 'accountMoved', from: str(obj(p.from)?.name) ?? '', to } : null;
  },
  accountMoveUndone: ({ p, base }) => {
    const of = num(p.of);
    return of === null ? null : { ...base, type: 'accountMoveUndone', of };
  },
  chatTerminal: ({ p, base }) =>
    typeof p.open === 'boolean' ? { ...base, type: 'chatTerminal', open: p.open } : null,
  handedOff: ({ p, base }) => {
    const to = obj(p.to);
    const sessionId = str(to?.sessionId);
    return sessionId ? { ...base, type: 'handedOff', sessionId, title: str(to?.name) ?? '' } : null;
  },
};
