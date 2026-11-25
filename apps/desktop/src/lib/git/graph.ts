// The commit graph's lanes (W4-04; docs/design/ide-program.md W4-04): one pass over the
// commits, newest first with every parent after its children (git's date order), giving
// each row its node's lane and the line pieces that cross it. Lanes never move sideways:
// a line keeps its column from the commit that started it to its parent, and a freed
// column is reused by the next new line. Pure and linear in commits × open lanes, so a
// 10k-commit log lays out in a few milliseconds off any DOM work; rows are drawn later,
// only those on screen.

/** What the layout needs of a commit. */
export interface GraphCommit {
  readonly id: string;
  readonly parents: readonly string[];
}

/** One line piece: the lane it is in and the colour of its line. */
export interface Edge {
  lane: number;
  color: number;
}

export interface GraphRow {
  /** The node's lane and colour. */
  lane: number;
  color: number;
  /** Lines from the row's top edge into the node (the node's own lane when it continues
   *  from above, and every other line that ends here: branches merging into it). */
  into: Edge[];
  /** Lines from the node to the row's bottom edge, towards each parent. */
  out: Edge[];
  /** Lines crossing the row without touching the node. */
  through: Edge[];
  /** Lanes the row spans (its widest lane + 1). */
  width: number;
}

export interface GraphLayout {
  rows: GraphRow[];
  /** The widest row. */
  width: number;
}

/** Lane colours cycle through these (`--lane-0` to `--lane-5`); a log's first line takes colour 0. */
export const LANE_COLORS = 6;

function firstFree(lanes: (string | null)[]): number {
  const at = lanes.indexOf(null);
  return at < 0 ? lanes.length : at;
}

/** Lays out `commits` (newest first, parents after their children). */
export function layoutGraph(commits: readonly GraphCommit[]): GraphLayout {
  // The commit each open lane waits for, and the colour of its line.
  const lanes: (string | null)[] = [];
  const colors: number[] = [];
  let nextColor = 0;
  let widest = 0;
  const rows: GraphRow[] = new Array<GraphRow>(commits.length);
  for (let i = 0; i < commits.length; i++) {
    const commit = commits[i] as GraphCommit;
    const into: Edge[] = [];
    const through: Edge[] = [];
    let lane = -1;
    for (let l = 0; l < lanes.length; l++) {
      const want = lanes[l];
      if (want === null || want === undefined) continue;
      if (want === commit.id) {
        if (lane < 0) lane = l;
        into.push({ lane: l, color: colors[l] ?? 0 });
      } else {
        through.push({ lane: l, color: colors[l] ?? 0 });
      }
    }
    let color: number;
    if (lane < 0) {
      // A tip: nothing below waits for it yet.
      lane = firstFree(lanes);
      color = nextColor++ % LANE_COLORS;
    } else {
      color = colors[lane] ?? 0;
    }
    for (const edge of into) lanes[edge.lane] = null;
    const out: Edge[] = [];
    const [first, ...rest] = commit.parents;
    if (first !== undefined) {
      lanes[lane] = first;
      colors[lane] = color;
      out.push({ lane, color });
      for (const parent of rest) {
        let at = lanes.indexOf(parent);
        if (at < 0) {
          at = firstFree(lanes);
          lanes[at] = parent;
          colors[at] = nextColor++ % LANE_COLORS;
        }
        out.push({ lane: at, color: colors[at] ?? 0 });
      }
    } else {
      lanes[lane] = null;
    }
    while (lanes.length > 0 && lanes[lanes.length - 1] === null) {
      lanes.pop();
      colors.pop();
    }
    let width = lane + 1;
    for (const e of through) width = Math.max(width, e.lane + 1);
    for (const e of out) width = Math.max(width, e.lane + 1);
    for (const e of into) width = Math.max(width, e.lane + 1);
    widest = Math.max(widest, width);
    rows[i] = { lane, color, into, out, through, width };
  }
  return { rows, width: widest };
}

/** A row the graph view lists: a commit, or the uncommitted changes (`commit` null). */
export interface GraphItem {
  id: string;
  commit: { id: string; parents: readonly string[]; author: string; time: number; subject: string } | null;
  row: GraphRow;
}

/** The id the uncommitted changes' row uses in a layout. */
export const WORKING_ID = '\u0000working';

/**
 * The commits as the graph lays them out: the uncommitted changes first, as a row whose
 * parent is HEAD, when there are any.
 */
export function withWorkingRow<T extends GraphCommit>(
  commits: readonly T[],
  head: string | null,
  dirty: boolean,
): GraphCommit[] {
  if (!dirty || !head) return commits as readonly GraphCommit[] as GraphCommit[];
  return [{ id: WORKING_ID, parents: [head] }, ...commits];
}

/** Row geometry for drawing (px). */
export const ROW_HEIGHT = 24;
export const LANE_WIDTH = 12;
/** Lanes drawn at most; wider rows are clipped at the column's edge. */
export const MAX_LANES = 18;

export const laneX = (lane: number) => LANE_WIDTH / 2 + 4 + lane * LANE_WIDTH;

/** The SVG path of a line from the top edge (lane `from`) to the node (lane `to`). */
export function intoPath(from: number, to: number, h = ROW_HEIGHT): string {
  const x0 = laneX(from);
  const x1 = laneX(to);
  const mid = h / 2;
  if (from === to) return `M${x0} 0V${mid}`;
  return `M${x0} 0C${x0} ${mid * 0.9} ${x1} ${mid * 0.35} ${x1} ${mid}`;
}

/** The SVG path of a line from the node (lane `from`) to the bottom edge (lane `to`). */
export function outPath(from: number, to: number, h = ROW_HEIGHT): string {
  const x0 = laneX(from);
  const x1 = laneX(to);
  const mid = h / 2;
  if (from === to) return `M${x0} ${mid}V${h}`;
  return `M${x0} ${mid}C${x0} ${mid + mid * 0.65} ${x1} ${mid + mid * 0.1} ${x1} ${h}`;
}

export function throughPath(lane: number, h = ROW_HEIGHT): string {
  const x = laneX(lane);
  return `M${x} 0V${h}`;
}
