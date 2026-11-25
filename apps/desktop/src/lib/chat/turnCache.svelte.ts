// The rows of finished turns, kept while nothing they were made of changed: one event in a chat of
// thousands of items makes the rows of one turn. Each turn's rows are a derived of their own, which
// follows the cards, texts and opened lines it read.
//
// The derived is made in a root of its own: one made while the transcript's rows are made would be
// that reaction's own, and the reaction would not follow it (a change would never reach the view).

import type { TurnCache, ViewRow, ViewTurn } from './turns';

class Entry {
  readonly #turn: ViewTurn;
  readonly #last: boolean;
  readonly #running: boolean;
  readonly #read: () => readonly ViewRow[];
  /** Lets the derived go. */
  readonly stop: () => void;

  constructor(turn: ViewTurn, last: boolean, running: boolean, make: () => ViewRow[]) {
    this.#turn = turn;
    this.#last = last;
    this.#running = running;
    let read: () => readonly ViewRow[] = make;
    this.stop = $effect.root(() => {
      const rows = $derived(make());
      read = () => rows;
    });
    this.#read = read;
  }

  get rows(): readonly ViewRow[] {
    return this.#read();
  }

  /** The same turn, with the same items. */
  is(turn: ViewTurn, last: boolean, running: boolean): boolean {
    const own = this.#turn;
    return (
      this.#last === last &&
      this.#running === running &&
      own.end === turn.end &&
      own.messages.length === turn.messages.length &&
      own.items.length === turn.items.length &&
      own.messages.every((m, i) => m === turn.messages[i]) &&
      own.items.every((item, i) => item === turn.items[i])
    );
  }
}

/** Made by the component that shows the rows, and gone with it. */
export class TurnRows implements TurnCache {
  // Bookkeeping: the entries' rows are the state.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  readonly #entries = new Map<string, Entry>();

  rows(turn: ViewTurn, last: boolean, running: boolean, make: () => ViewRow[]): readonly ViewRow[] {
    let entry = this.#entries.get(turn.key);
    if (!entry?.is(turn, last, running)) {
      entry?.stop();
      entry = new Entry(turn, last, running, make);
      this.#entries.set(turn.key, entry);
    }
    return entry.rows;
  }

  /** Every turn's rows go. */
  clear(): void {
    for (const entry of this.#entries.values()) entry.stop();
    this.#entries.clear();
  }
}
