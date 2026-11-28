// The graph's lanes: one pass over the commits, newest first.
// A lane waits for a commit; the commit takes the lowest lane that waits for it and the others end
// there. Its first parent keeps the lane, further parents go to a lane that waits for them already
// or to the first free one; a lane that ends in the commit is not free before the next row (its
// line bends into the node in this one). Lane 0 belongs to the uncommitted changes and HEAD, so it
// is HEAD's line from the first row on. The state survives between pages: a page goes on where the
// last one ended.

/** What the layout needs of a commit. */
export interface CommitLike {
  readonly id: string;
  readonly parents: readonly string[];
  /** Its lines to its parents are dashed (a stash's to the commit it was made on). */
  readonly dashed?: boolean;
}

/**
 * A line in a row: past the node (`through`), from the row's top into the node (`into`), or from the
 * node to the row's bottom (`out`). `from` and `to` are the lanes at its upper and its lower end.
 */
export interface Piece {
  readonly kind: 'through' | 'into' | 'out';
  readonly from: number;
  readonly to: number;
  /** Drawn dashed: the line of the uncommitted changes, or of a stash. */
  readonly dashed?: boolean;
  /** The line of the uncommitted changes to HEAD: there is none without changes. */
  readonly work?: boolean;
}

export interface CellRow {
  readonly lane: number;
  readonly pieces: readonly Piece[];
}

export interface Layout {
  /** Lanes of the widest row so far. */
  readonly lanes: number;
  push(commits: readonly CommitLike[]): CellRow[];
}

/** How a lane's line is drawn on its way down. */
type Look = { dashed?: true; work?: true };
const SOLID: Look = {};
const WORK: Look = { dashed: true, work: true };
const DASHED: Look = { dashed: true };

export function createLayout(head: string | null): Layout {
  /** The commit each lane waits for; null: free. */
  const waiting: (string | null)[] = head === null ? [] : [head];
  /** How each lane's line looks; the line of the uncommitted changes is on its way to HEAD. */
  const looks: Look[] = head === null ? [] : [WORK];
  const drawn = new Set<string>();
  let widest = 1;

  /** The first free lane but `taken`. */
  function free(taken: readonly number[] = []): number {
    for (let l = 0; l < waiting.length; l++) if (waiting[l] === null && !taken.includes(l)) return l;
    return waiting.length;
  }

  function row({ id, parents, dashed }: CommitLike): CellRow {
    const pieces: Piece[] = [];
    let lane = -1;
    /**
     * Lanes whose line bends into the node in this row. A further parent's line out of the node
     * in one of them would bend back the way the other came: one line through the node, to the eye.
     */
    const ended: number[] = [];
    for (let l = 0; l < waiting.length; l++) {
      const wanted = waiting[l];
      if (wanted === null || wanted === undefined) continue;
      const look = looks[l] ?? SOLID;
      if (wanted !== id) {
        pieces.push({ kind: 'through', from: l, to: l, ...look });
        continue;
      }
      if (lane < 0) lane = l;
      else ended.push(l);
      pieces.push({ kind: 'into', from: l, to: lane, ...look });
      waiting[l] = null;
      looks[l] = SOLID;
    }
    if (lane < 0) lane = free();
    drawn.add(id);

    const own = dashed ? DASHED : SOLID;
    parents.forEach((parent, i) => {
      // One that stands above (an unordered history) or is named twice: its line ends here.
      if (drawn.has(parent) || parents.indexOf(parent) < i) return;
      let to = lane;
      if (i > 0) {
        to = waiting.indexOf(parent);
        if (to < 0) to = free(ended);
      }
      // A line that joins one on its way to the same parent looks like that one.
      const joins = i > 0 && waiting[to] === parent;
      if (!joins) looks[to] = own;
      waiting[to] = parent;
      pieces.push({ kind: 'out', from: lane, to, ...own });
    });

    while (waiting.length > 0 && waiting.at(-1) === null) {
      waiting.pop();
      looks.length = waiting.length;
    }
    widest = Math.max(widest, lane + 1);
    for (const p of pieces) widest = Math.max(widest, p.from + 1, p.to + 1);
    return { lane, pieces };
  }

  return {
    get lanes() {
      return widest;
    },
    push: (commits) => commits.map(row),
  };
}
