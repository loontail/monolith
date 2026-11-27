// How a chat is looked at (docs/design/redesign/chat.md 5.3), a part of its session: what is opened in
// its transcript, where the view was, what it is asked to show. It outlives the view: the chat is
// where it was when it is shown again.

import { OpenKeys } from '$lib/chat/openKeys.svelte';
import type { DraftAttachment } from '$lib/chat/composer';
import type { Anchor } from '$lib/chat/virtual';

/** What the view goes to: a message (`user:…`), the end of a turn (`turn:…`), a call. */
export interface Reveal {
  key: string;
  /** A repeat is a new request. */
  n: number;
}

/** A Stop the chat took: when, and of what. */
export interface StopPress {
  at: number;
  what: 'turn' | 'agents';
}

/** One chat's view (`session.parts.view`). */
export class SessionView {
  /** What the user opened: lines of work, steps, withdrawn answers. */
  readonly open = new OpenKeys();
  /** Where the view was left; null: at its end. */
  anchor: Anchor | null = null;
  /** Turns that ended while the view was away from its end: they fold when it is there again. */
  // A set published as state, not state itself.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  held = $state.raw<ReadonlySet<string>>(new Set());
  reveal = $state.raw<Reveal | null>(null);
  /** When the user typed last: a card waits for a pause before it takes the composer's place. */
  typedAt = 0;
  /** The last message that was sent, with its files ("Try again" sends them again). */
  lastSent: { text: string; attachments: readonly DraftAttachment[] } | null = null;
  /** The files of each message sent in this run, by its bubble: Edit of a queued one keeps them. */
  readonly files = new WeakMap<object, readonly DraftAttachment[]>();
  /**
   * When Stop was taken and what it stopped (the turn, or the agents that ran without one), while
   * that has not ended; null: not pressed, or what it stopped ended.
   */
  stopAt = $state.raw<StopPress | null>(null);
  /** Why a file the user gave could not be attached (the dock's notice, until it is closed). */
  problem = $state.raw<{ text: string } | null>(null);
  /** Asks the composer's box for the focus, the caret at this place (a new request each time). */
  focus = $state.raw<{ caret: number; n: number } | null>(null);
  /**
   * The plan the plan document shows, by its card or call, while no newer plan came than the
   * `versions` the chat had when it was asked for (a record opens its own version).
   */
  planPick = $state.raw<{ key: string; versions: number } | null>(null);

  /** The composer's box takes the focus, the caret at `caret`. */
  focusBox(caret: number): void {
    this.focus = { caret, n: (this.focus?.n ?? 0) + 1 };
  }

  /** The plan document shows this plan: a record's, or a card's. */
  showPlan(key: string, versions: number): void {
    this.planPick = { key, versions };
  }

  show(key: string): void {
    this.reveal = { key, n: (this.reveal?.n ?? 0) + 1 };
  }

  /** A turn that runs or just ended stays as it is for now. */
  hold(key: string): void {
    if (this.held.has(key)) return;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    this.held = new Set([...this.held, key]);
  }

  /** What waited folds. */
  release(): void {
    if (this.held.size === 0) return;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    this.held = new Set();
  }
}
