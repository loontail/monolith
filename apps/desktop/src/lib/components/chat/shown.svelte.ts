// The chat a view shows of the one asked for (the chat column, the Agents and Context panels): another
// chat picked leaves the one that shows on screen, as it was, until the other's stored events are
// read and its open cards are known, and then shows the other whole, in one step. All of them read
// the same state, so they turn together. Before any chat showed, the one asked for shows at once and
// says itself that it reads.

import { untrack } from 'svelte';
import { Held, type SteadyOf } from '$lib/components/ui/hold.svelte';
import type { SessionId } from '$lib/runtime/types';
import { sessions } from '$lib/stores';

/**
 * A chat's stored events were read and the runtime said which of its cards are open, or its events
 * could not be read: its view has what it shows of it, its dock the card that waits.
 */
export function chatReady(id: SessionId): boolean {
  if (!sessions.available) return true;
  const session = sessions.get(id);
  return session !== undefined && ((session.loaded && session.cardsKnown) || session.attachError !== null);
}

interface ChatOf {
  readonly session: { readonly id: SessionId };
}

/**
 * The chat to show of `asked` (null: none): make it where a component's `$derived` would stand. It
 * reads the asked chat's events itself (reads only), as its view would: the view of a chat that is
 * not shown yet is not there to ask.
 */
export class ShownChat<C extends ChatOf> implements SteadyOf<{ chat: C | null }> {
  readonly #asked: () => C | null;
  readonly #held: Held<{ chat: C | null }>;

  constructor(asked: () => C | null) {
    this.#asked = asked;
    this.#held = new Held(() => {
      const chat = asked();
      if (chat === null) return { chat: null };
      return chatReady(chat.session.id) ? { chat } : null;
    });
    $effect(() => {
      const id = asked()?.session.id;
      if (id !== undefined) untrack(() => void sessions.open(id));
    });
  }

  /**
   * The chat that shows: the one shown last while the one asked for is read, else the asked one.
   * Where no chat showed before (none was open yet, as before the window's chats were read), the
   * one asked for shows at once with its own wait: "no chat" is not held over a chat being read.
   */
  get value(): { chat: C | null } {
    const held = this.#held.value;
    return held?.chat ? held : { chat: this.#asked() };
  }

  /** Another chat than the one that shows is read. */
  get pending(): boolean {
    return !!this.#held.value?.chat && this.#held.pending;
  }
}
