// The graph's lanes: one pass over the commits, newest first.
// A lane waits for a commit; the commit takes the lowest lane that waits for it and the others end
// there. Its first parent keeps the lane, further parents go to a lane that waits for them already
// or to the first free one; a lane that ends in the commit is not free before the next row (its
// line bends into the node in this one). Lane 0 belongs to the uncommitted changes and HEAD, so it
// is HEAD's line from the first row on: the changes' dashed line, solid from where a commit's line
// to HEAD joins it (a merge of HEAD's branch above it). A stash stands in the lane of the commit it
// was made on, straight over it, where no line is drawn in that lane in its row (HEAD's, without
// changes, or a commit nothing above leads to); else beside it: in a free lane next to it, or in
// one opened there for its rows, the lanes right of it stepping aside meanwhile. Each line has one of the colours, another than the lines beside it,
// than the one it leaves (a merge's line to what it took in) and than the line that ended last in
// its lane. The state survives between pages: a page goes on where the last one ended.

/** Colours of the lines. */
export const HUES = 6;

/** What the layout needs of a commit. */
export interface CommitLike {
  readonly id: string;
  readonly parents: readonly string[];
  /** Its lines to its parents are dashed: a stash, drawn beside the commit it was made on. */
  readonly dashed?: boolean;
}

/**
 * A line in a row: past the node (`through`), from the row's top into the node (`into`), or from the
 * node to the row's bottom (`out`). `from` and `to` are the lanes at its upper and its lower end: a
 * line past the node goes over to another lane where one opens or closes beside a stash.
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
 * `changes`: there are uncommitted changes, so their line to HEAD is drawn; without them a stash on
 * HEAD stands in HEAD's lane, over which nothing else is drawn.
 */
export function createLayout(head: string | null, changes = true): Layout {
  /** The commit each lane waits for; null: free. */
  const waiting: (string | null)[] = head === null ? [] : [head];
  /** How each lane's line looks; the line of the uncommitted changes is on its way to HEAD. */
  const looks: Look[] = head === null ? [] : [WORK];
  /** The colour of each lane's line, and of the one that ended last in it. */
  const hues: number[] = head === null ? [] : [0];
  const ended: (number | undefined)[] = [];
  /** A stash's line that stands in a lane over a line that is not drawn: that line's colour. */
  const under: (number | undefined)[] = [];
  /** Lanes opened beside a stash: each closes once its line ended. */
  let opened: number[] = [];
  const drawn = new Set<string>();
  let widest = 1;

  /** The first free lane but `taken`. */
  function free(taken: readonly number[] = []): number {
    for (let l = 0; l < waiting.length; l++) if (waiting[l] === null && !taken.includes(l)) return l;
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

  /** A lane's line ends in a node: the node has its colour, not that of a stash's line over it. */
  function end(l: number): void {
    ended[l] = under[l] ?? hues[l];
    under[l] = undefined;
    waiting[l] = null;
    looks[l] = SOLID;
  }

  /** A lane for a stash beside `base`'s lane: a free one, or one opened right of it. */
  function beside(base: number, pieces: Piece[]): number {
    const right = base + 1;
    if (!waiting[right]) return right;
    if (base > 0 && waiting[base - 1] === null) return base - 1;
    pieces.forEach((p, i) => {
      if (p.from >= right) pieces[i] = { ...p, to: p.to + 1 };
    });
    waiting.splice(right, 0, null);
    looks.splice(right, 0, SOLID);
    hues.splice(right, 0, 0);
    ended.splice(right, 0, undefined);
    under.splice(right, 0, undefined);
    opened = [...opened.map((o) => (o >= right ? o + 1 : o)), right];
    return right;
  }

  /** The opened lanes whose line ended close: the lanes right of them step back. Those it shut. */
  function close(pieces: Piece[]): number[] {
    const shut = opened.filter((o) => waiting[o] === null).sort((a, b) => b - a);
    if (shut.length === 0) return shut;
    opened = opened.filter((o) => !shut.includes(o));
    for (const o of shut) {
      pieces.forEach((p, i) => {
        if (p.kind === 'through' && p.to > o) pieces[i] = { ...p, to: p.to - 1 };
      });
      waiting.splice(o, 1);
      looks.splice(o, 1);
      hues.splice(o, 1);
      ended.splice(o, 1);
      under.splice(o, 1);
      opened = opened.map((x) => (x > o ? x - 1 : x));
    }
    return shut;
  }

  function row({ id, parents, dashed }: CommitLike): CellRow {
    const pieces: Piece[] = [];
    let lane = -1;
    /**
     * Lanes whose line bends into the node in this row. A further parent's line out of the node
     * in one of them would bend back the way the other came: one line through the node, to the eye.
     */
    let bentIn: number[] = [];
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
      else bentIn.push(l);
      pieces.push({ kind: 'into', from: l, to: lane, hue, ...look });
      end(l);
    }
    let hue: number;
    if (lane >= 0) {
      hue = ended[lane] ?? 0;
      for (const o of close(pieces)) bentIn = bentIn.filter((l) => l !== o).map((l) => (l > o ? l - 1 : l));
    } else {
      const base = dashed && parents[0] !== undefined ? waiting.indexOf(parents[0]) : -1;
      // Its commit's lane is free here where the only line in it is the changes' and there are none:
      // the stash stands in it, straight over its commit; else beside it.
      const over = base >= 0 && !changes && looks[base]?.work === true;
      if (over) {
        const hidden = pieces.findIndex((p) => p.kind === 'through' && p.from === base);
        if (hidden >= 0) pieces.splice(hidden, 1);
        under[base] = hues[base];
        lane = base;
      } else lane = base < 0 ? free() : beside(base, pieces);
      hue = hueFor(lane, base < 0 ? -1 : (hues[base] ?? -1));
    }
    drawn.add(id);

    const own = dashed ? DASHED : SOLID;
    let kept = false;
    parents.forEach((parent, i) => {
      // One that stands above (an unordered history) or is named twice: its line ends here.
      if (drawn.has(parent) || parents.indexOf(parent) < i) return;
      let to = lane;
      if (i > 0) {
        to = waiting.indexOf(parent);
        if (to < 0) to = free(bentIn);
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
      under.length = waiting.length;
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
