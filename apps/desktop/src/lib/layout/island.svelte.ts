// The window's content is a row of islands on the frame: each column of a view (a chat, a file, the
// Git tab's refs, graph and commit column, a chat beside a page) and the right panel beside them is
// a rounded sheet of its own, 8 px of the frame between two of them and no line. Every island is as
// high as the row, its head (44, a pane's) at its top, so the heads stand on one baseline. One of a
// view's islands is its main one: the terminal, open, stands in its foot under a line, and its content
// ends over it (`--terminal-room`, which the shell sets on the row). A view of one island is that
// island (the centre draws it, `Island`); a view of several draws them itself (`TabEntry.islands`)
// and says where its main island stands in the row (`islands.claim`): how far its edges are from the
// row's, which is where the shell puts the terminal. Nothing is fixed to the window's edges.

import { FRAME_GAP } from '$lib/sizes';
import { untrack } from 'svelte';

/** The frame between two islands, px. */
export const ISLAND_GAP = FRAME_GAP;

/** Where the main island stands in the row: its edges' distance from the row's, px. */
export interface IslandSpan {
  left: number;
  right: number;
}

const WHOLE: IslandSpan = { left: 0, right: 0 };

class Islands {
  #owner: object | null = null;
  /** Where the main island of the view on screen stands: the whole row unless a view says so. */
  main = $state.raw<IslandSpan>(WHOLE);

  /** The view on screen's main island stands at `span`, until the returned function gives it back. */
  claim(span: IslandSpan): () => void {
    const owner = {};
    this.#owner = owner;
    // Claimed from an effect, which must not follow what it writes.
    const now = untrack(() => this.main);
    if (span.left !== now.left || span.right !== now.right) this.main = { ...span };
    return () => {
      if (this.#owner !== owner) return;
      this.#owner = null;
      this.main = WHOLE;
    };
  }
}

export const islands = new Islands();
