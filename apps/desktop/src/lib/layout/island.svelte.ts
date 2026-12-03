// The right island: a second rounded sheet on the window's frame beside the main one, 8 px of the
// frame between them, where a view's right column stands (the right panel beside a chat or a file;
// the Git tab's commit pane). The shell keeps its place at the sheets' right: the right panel stands
// there itself; a view whose right column is a part of its own (the Git tab) reserves the place
// while it shows and draws that column over it, `fixed` where the frame puts the sheets (under the
// frame row of 44, 8 px from the window's right and bottom edges), so the column stays in its
// view's tree, with its keys, its state and its tests.

/** The frame between the main sheet and an island, px. */
export const ISLAND_GAP = 8;

class Island {
  #owner: object | null = null;
  /** The width of the column a view asked the island for, px; null: none did. */
  reserved = $state<number | null>(null);

  /** The island is the column's, `width` px wide, until the returned function gives it back. */
  reserve(width: number): () => void {
    const owner = {};
    this.#owner = owner;
    this.reserved = width;
    return () => {
      if (this.#owner !== owner) return;
      this.#owner = null;
      this.reserved = null;
    };
  }
}

export const island = new Island();
