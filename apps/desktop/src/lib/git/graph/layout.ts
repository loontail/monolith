// The graph's lanes: one pass over the commits, newest first.
// A lane waits for a commit; the commit takes the lowest lane that waits for it and the others end
// there. Its first parent keeps the lane, further parents go to a lane that waits for them already
// or to the first free one, a lane whose line ends in the commit too: that line bends in and the new
// one out of it in another colour, so the two do not read as one line through the node. With
// uncommitted changes lane 0 is theirs and HEAD's, so it is HEAD's line from the first row on: the
// changes' dashed line, solid from where a commit's line to HEAD joins it (a merge of HEAD's branch
// above it); the branches above HEAD stand right of it. Without changes no lane is kept for a line
// that is not drawn: HEAD takes its lane as any commit does. A stash never moves a lane: it stands
// where a branch's tip would, in the first free lane, when nothing waits for the commit it was made
// on yet (that commit then goes on under it); else in a free lane beside that commit's, right then
// left, else in the first free lane further right or a new one at the right, its dashed line coming
// into its commit from the side. Each line has one of the colours, another than the lines beside
// it, than the one it leaves (a merge's line to what it took in) and than the line that ended last
// in its lane. A line to a parent through commits that are hidden (Find's Hide) is dashed. The state
// survives between pages: a page goes on where the last one ended.

/** Colours of the lines. */
export const HUES = 10;

/** What the layout needs of a commit. */
export interface CommitLike {
  readonly id: string;
  readonly parents: readonly string[];
  /** Its lines to its parents are dashed: a stash, drawn beside the commit it was made on. */
  readonly dashed?: boolean;
  /** By parent: its line goes through commits that are hidden, and is dashed. */
  readonly through?: readonly boolean[];
}

/**
 * A line in a row: past the node (`through`), from the row's top into the node (`into`), or from the
 * node to the row's bottom (`out`). `from` and `to` are the lanes at its upper and its lower end.
 */
export interface Piece {
  readonly kind: 'through' | 'into' | 'out';
  readonly from: number;
  readonly to: number;
  /** The colour of its line. */
  readonly hue: number;
  /** Drawn dashed: the line of the uncommitted changes, or of a stash. */
  readonly dashed?: boolean;
  /** The line of the uncommitted changes to HEAD: there is none without changes. */
  readonly work?: boolean;
}

export interface CellRow {
  readonly lane: number;
  /** The colour of the node's line. */
  readonly hue: number;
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

/**
 * `changes`: there are uncommitted changes, so their line to HEAD is drawn in lane 0; without them
 * no lane is kept for HEAD.
 */
export function createLayout(head: string | null, changes = true): Layout {
  const work = changes && head !== null;
  /** The commit each lane waits for; null: free. */
  const waiting: (string | null)[] = work ? [head] : [];
  /** How each lane's line looks; the line of the uncommitted changes is on its way to HEAD. */
  const looks: Look[] = work ? [WORK] : [];
  /** The colour of each lane's line, and of the one that ended last in it. */
  const hues: number[] = work ? [0] : [];
  const ended: (number | undefined)[] = [];
  const drawn = new Set<string>();
  let widest = 1;

  /** The first free lane. */
  function free(): number {
    for (let l = 0; l < waiting.length; l++) if (waiting[l] === null) return l;
    return waiting.length;
  }

  /** A colour for a line that begins in `lane`, other than `also`'s. */
  function hueFor(lane: number, also = -1): number {
    const near = new Set<number>([also, ended[lane] ?? -1]);
    for (const l of [lane - 1, lane + 1]) if (waiting[l]) near.add(hues[l] ?? -1);
    for (let k = 0; k < HUES; k++) {
      const hue = (lane + k) % HUES;
      if (!near.has(hue)) return hue;
    }
    return lane % HUES;
  }

  /** A lane's line ends in a node. */
  function end(l: number): void {
    ended[l] = hues[l];
    waiting[l] = null;
    looks[l] = SOLID;
  }

  /**
   * A lane for a stash whose commit's lane is `base`: a free one beside it, right then left, else
   * the first free one further right, else a new one at the right. No lane moves for it.
   */
  function beside(base: number): number {
    if (!waiting[base + 1]) return base + 1;
    if (base > 0 && waiting[base - 1] === null) return base - 1;
    for (let l = base + 2; l < waiting.length; l++) if (waiting[l] === null) return l;
    return waiting.length;
  }

  function row({ id, parents, dashed, through }: CommitLike): CellRow {
    const pieces: Piece[] = [];
    let lane = -1;
    for (let l = 0; l < waiting.length; l++) {
      const wanted = waiting[l];
      if (wanted === null || wanted === undefined) continue;
      const look = looks[l] ?? SOLID;
      const hue = hues[l] ?? 0;
      if (wanted !== id) {
        pieces.push({ kind: 'through', from: l, to: l, hue, ...look });
        continue;
      }
      if (lane < 0) lane = l;
      pieces.push({ kind: 'into', from: l, to: lane, hue, ...look });
      end(l);
    }
    let hue: number;
    if (lane >= 0) hue = ended[lane] ?? 0;
    else {
      // A stash whose commit a lane waits for already stands beside that lane.
      const base = dashed && parents[0] !== undefined ? waiting.indexOf(parents[0]) : -1;
      lane = base < 0 ? free() : beside(base);
      hue = hueFor(lane, base < 0 ? -1 : (hues[base] ?? -1));
    }
    drawn.add(id);

    let kept = false;
    parents.forEach((parent, i) => {
      const own = dashed || through?.[i] ? DASHED : SOLID;
      // One that stands above (an unordered history) or is named twice: its line ends here.
      if (drawn.has(parent) || parents.indexOf(parent) < i) return;
      let to = lane;
      if (i > 0) {
        to = waiting.indexOf(parent);
        if (to < 0) to = free();
      }
      // A line that joins one on its way to the same parent has its colour (one of the node's own
      // goes on in another) and its look, but a commit's line makes a dashed one solid from here:
      // the line of the changes to HEAD, which is not drawn without changes, or a stash's.
      const joins = i > 0 && waiting[to] === parent;
      if (!joins) {
        looks[to] = own;
        hues[to] = i === 0 ? hue : hueFor(to, hue);
      } else {
        if (looks[to]?.dashed && !own.dashed) looks[to] = own;
        if (hues[to] === hue) hues[to] = hueFor(to, hue);
      }
      kept ||= i === 0;
      waiting[to] = parent;
      pieces.push({ kind: 'out', from: lane, to, hue: hues[to] ?? 0, ...own });
    });
    if (!kept) ended[lane] = hue;

    while (waiting.length > 0 && waiting.at(-1) === null) {
      waiting.pop();
      looks.length = waiting.length;
      hues.length = waiting.length;
    }
    widest = Math.max(widest, lane + 1);
    for (const p of pieces) widest = Math.max(widest, p.from + 1, p.to + 1);
    return { lane, hue, pieces };
  }

  return {
    get lanes() {
      return widest;
    },
    push: (commits) => commits.map(row),
  };
}
