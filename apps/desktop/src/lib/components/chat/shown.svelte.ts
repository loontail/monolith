// The chat a view shows of the one asked for (the chat column, the Agents and Context panels). The
// click that asks for another chat paints first: for that frame what shows stays, and the other comes
// after it (`afterPaint`), so the press and the row it chose are on screen at once however long the
// chat's view takes to make. Another chat picked leaves the one that shows on screen, as it was, until
// the other's stored events are read and its open cards are known, and then shows the other whole, in
// one step. All of them read the same state, so they turn together. A view that was off screen (the
// chat kept behind New chat) holds none of that: what it kept was not on screen. Where no chat is
// held, the one asked for shows at once and says itself that it reads (`fresh`), or the view shows
// its own wait instead.

import { untrack } from 'svelte';
import { afterPaint } from '$lib/afterPaint';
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

export interface ShownOptions {
  /** The view is on screen: what it holds while it is not is no chat to hold for another. */
  visible?: () => boolean;
}

/**
 * The chat to show of `asked` (null: none): make it where a component's `$derived` would stand. It
 * reads the asked chat's events itself (reads only), as its view would: the view of a chat that is
 * not shown yet is not there to ask.
 */
export class ShownChat<C extends ChatOf> implements SteadyOf<{ chat: C | null }> {
  readonly #asked: () => C | null;
  /** The chat whose ask was on screen for a frame (null: none): only it may come. */
  #through = $state<SessionId | null>(null);
  /** The view was off screen since what it shows came: it holds nothing the user saw. */
  #behind = $state(false);
  readonly #held: Held<{ chat: C | null }>;

  constructor(asked: () => C | null, options: ShownOptions = {}) {
    this.#asked = asked;
    const visible = options.visible ?? (() => true);
    this.#held = new Held(() => {
      const chat = asked();
      if (chat === null) return { chat: null };
      const id = chat.session.id;
      return this.#through === id && chatReady(id) ? { chat } : null;
    });
    $effect(() => {
      const id = asked()?.session.id;
      if (id !== undefined) untrack(() => void sessions.open(id));
    });
    // The frame of the click first.
    $effect(() => {
      const id = asked()?.session.id ?? null;
      if (id === untrack(() => this.#through)) return;
      return afterPaint(() => (this.#through = id));
    });
    // Before the view draws: hidden, it holds nothing on screen; on screen with the asked chat, it does.
    $effect.pre(() => {
      if (!visible()) this.#behind = true;
      else if (this.#same(this.#held.value)) this.#behind = false;
    });
  }

  /** `held` is what is asked for now: the same chat, or no chat. */
  #same(held: { chat: C | null } | undefined): boolean {
    return held !== undefined && (held.chat?.session.id ?? null) === (this.#asked()?.session.id ?? null);
  }

  /** `held` stands in for the asked chat while it is read: a chat that was on screen. */
  #holds(held: { chat: C | null } | undefined): boolean {
    return !this.#same(held) && !!held?.chat && !this.#behind;
  }

  /**
   * The chat that shows: the asked one once it came; while it is read the one that was on screen,
   * else the asked one, which says itself that it reads (`fresh`).
   */
  get value(): { chat: C | null } {
    const held = this.#held.value;
    if (held !== undefined && (this.#same(held) || this.#holds(held))) return held;
    return { chat: this.#asked() };
  }

  /** Another chat than the one asked for shows: the one that was on screen, while the other is read. */
  get pending(): boolean {
    return this.#holds(this.#held.value);
  }

  /** The asked chat shows before it came, as nothing was held in its place: it says itself that it reads. */
  get fresh(): boolean {
    const held = this.#held.value;
    return this.#asked() !== null && !this.#same(held) && !this.#holds(held);
  }
}
