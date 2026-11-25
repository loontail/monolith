// The graph's lanes (docs/design/redesign/git.md 2.5, 5.4): one pass over the commits, newest first.
// A lane waits for a commit; the commit takes the lowest lane that waits for it and the others end
// there. Its first parent keeps the lane, further parents go to a lane that waits for them already
// or to the first free one. Lane 0 belongs to the uncommitted changes and HEAD, so it is HEAD's line
// from the first row on. The state survives between pages: a page goes on where the last one ended.

/** What the layout needs of a commit. */
export interface CommitLike {
  readonly id: string;
  readonly parents: readonly string[];
}

/**
 * A line in a row: past the node (`through`), from the row's top into the node (`into`), or from the
 * node to the row's bottom (`out`). `from` and `to` are the lanes at its upper and its lower end.
 */
export interface Piece {
  readonly kind: 'through' | 'into' | 'out';
  readonly from: number;
  readonly to: number;
  /** The line of the uncommitted changes. */
  readonly dashed?: boolean;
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

export function createLayout(head: string | null): Layout {
  /** The commit each lane waits for; null: free. */
  const waiting: (string | null)[] = head === null ? [] : [head];
  const drawn = new Set<string>();
  /** The line of the uncommitted changes is on its way to HEAD. */
  let dashed = head !== null;
  let widest = 1;

  function free(): number {
    const at = waiting.indexOf(null);
    return at < 0 ? waiting.length : at;
  }

  function row({ id, parents }: CommitLike): CellRow {
    const pieces: Piece[] = [];
    let lane = -1;
    for (let l = 0; l < waiting.length; l++) {
      const wanted = waiting[l];
      if (wanted === null || wanted === undefined) continue;
      const line = dashed && l === 0 ? { dashed: true } : {};
      if (wanted !== id) {
        pieces.push({ kind: 'through', from: l, to: l, ...line });
        continue;
      }
      if (lane < 0) lane = l;
      pieces.push({ kind: 'into', from: l, to: lane, ...line });
      waiting[l] = null;
    }
    if (lane < 0) lane = free();
    if (id === head) dashed = false;
    drawn.add(id);

    parents.forEach((parent, i) => {
      // One that stands above (an unordered history) or is named twice: its line ends here.
      if (drawn.has(parent) || parents.indexOf(parent) < i) return;
      let to = lane;
      if (i > 0) {
        to = waiting.indexOf(parent);
        if (to < 0) to = free();
      }
      waiting[to] = parent;
      pieces.push({ kind: 'out', from: lane, to });
    });

    while (waiting.length > 0 && waiting.at(-1) === null) waiting.pop();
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
