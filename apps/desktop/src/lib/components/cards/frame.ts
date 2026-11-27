// What CardDock gives each card (docs/design/redesign/chat.md 2.13): the gate a click and a key wait
// for, the project's name, and the parts of the title's row it draws (the way to the other cards, the
// time left). A card gives back the two things a key may do.

import type { Snippet } from 'svelte';
import type { Gate } from '$lib/gate.svelte';
import type { CardEntry } from '$lib/stores/cards.svelte';

export interface CardProps {
  entry: CardEntry;
  /**
   * Open once the card was on screen SETTLE_MS since it came, changed or showed again: until then
   * nothing answers it.
   */
  gate: Gate;
  /** The project's name, right of the title. */
  context?: string | undefined;
  /** Before it: the previous and next card. */
  before?: Snippet | undefined;
  /** After it: the time left. */
  after?: Snippet | undefined;
}

/** What `card.allow` (Ctrl+Enter) and `card.deny` (Ctrl+Backspace) do on a card. */
export interface CardKeys {
  /** Its primary button, where a key may press it; false: nothing happened. */
  allow(): boolean;
  /** Its refusal (Deny, Keep planning, Decline) with what was typed; false: it has none. */
  refuse(): boolean;
}
