// The chat a view shows of the one asked for (the chat column, the Agents and Context panels). The
// click that asks for another chat paints first: for that frame what shows stays, and the other comes
// after it (`afterPaint`), so the press and the row it chose are on screen at once however long the
// chat's view takes to make. Another chat picked leaves the one that shows on screen, as it was (for
// a moment: the view's Steady then puts a spinner in its place), until the other's stored events are
// read and its open cards are known, and then shows the other whole, in one step; one that waits for the user on a card the window knows from the runtime (not one the read
// rebuilt) shows with that card once it was asked `CARD_FIRST_MS` ago, its conversation coming as it
// is read. All of them read the same state: one frame and one wait for each chat asked, whichever
// views ask it (`painted`, `waited`), so they turn together, in the same frame. A view that was off
// screen (the chat kept behind New chat) holds none of that: what it kept was not on screen. Where no
// chat is held, the one asked for shows at once and says itself that it reads (`fresh`), or the view
// shows its own wait instead.

import { untrack } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';
import { afterPaint } from '$lib/afterPaint';
import { Held, type SteadyOf } from '@monolith/design-system/hold.svelte';
import type { SessionId } from '$lib/runtime/types';
import { sessions } from '$lib/stores';

/**
 * How long a chat that waits for the user on a card is waited for whole before it shows with that
 * card, ms: shorter than the moment after which the chat that showed gives way to a spinner
 * (`GRACE_MS`), and so than the one after which a view shows its first wait (LoadingState's
 * `LATE_MS`), so no spinner comes and goes before the card.
 */
export const CARD_FIRST_MS = 90;

/** The chats whose ask was on screen for a frame: only they may come, in every view that asks them. */
const painted = new SvelteSet<SessionId>();
/** The chats asked `CARD_FIRST_MS` ago or more: one that waits on a card shows with it. */
const waited = new SvelteSet<SessionId>();
/** The chats asked for, each with the views that ask it and the frame they wait for together. */
// A plain map, not state: nothing reads it reactively.
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const asks = new Map<SessionId, { views: number; cancel: () => void }>();

/**
 * A view asks for chat `id`: it comes a frame after the first view asked it, in all of them at once,
 * and stays painted while any of them asks it; asked again after that, it waits a frame again.
 * Returns the view's end of its ask.
 */
function ask(id: SessionId): () => void {
  let made = asks.get(id);
  if (made === undefined) {
    const paint = afterPaint(() => painted.add(id));
    const wait = setTimeout(() => waited.add(id), CARD_FIRST_MS);
    made = {
      views: 0,
      cancel: () => {
        paint();
        clearTimeout(wait);
      },
    };
    asks.set(id, made);
  }
  const own = made;
  own.views++;
  return () => {
    if (--own.views > 0) return;
    asks.delete(id);
    own.cancel();
    painted.delete(id);
    waited.delete(id);
  };
}

/**
 * Chat `id` may come: it is ready (`chatReady`), or it waits for the user on a card the window knows
 * from the runtime (`CardEntry.live`: not one the read of its events rebuilt, which a later part of
 * that read may close) and was asked `CARD_FIRST_MS` ago: its card shows, and its conversation comes
 * as it is read.
 */
function mayCome(id: SessionId): boolean {
  return chatReady(id) || (waited.has(id) && (sessions.get(id)?.openCards.some((c) => c.live) ?? false));
}

/**
 * A chat's stored events were read and the runtime said which of its cards are open (or was late to
 * say: the cards show as the events left them, and its answer corrects them in place), or its events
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
  /** The id of the chat asked for (null: none): it changes with the chat, not with its list item. */
  readonly #id: SessionId | null = $derived.by(() => this.#asked()?.session.id ?? null);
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
      return painted.has(id) && mayCome(id) ? { chat } : null;
    });
    $effect(() => {
      const id = asked()?.session.id;
      if (id !== undefined) untrack(() => void sessions.open(id));
    });
    // The frame of the click first, the same one for every view that asks the chat.
    $effect(() => {
      const id = this.#id;
      if (id !== null) return ask(id);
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
