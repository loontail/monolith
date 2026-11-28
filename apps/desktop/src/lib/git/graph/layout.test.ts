import { describe, expect, it } from 'vitest';
import { createLayout, type CellRow, type CommitLike, type Piece } from './layout';
import { drawOrder, laneOf, lanesWidth, nodeX, piecePath, ROW } from './paths';

/** Rows 1-17 of the reference picture. */
const PICTURE: CommitLike[] = [
  ['1', '2'],
  ['2', '5'],
  ['3', '4'],
  ['4', '6'],
  ['5', '7', '8'],
  ['6', '9'],
  ['7', '9'],
  ['8', '10'],
  ['9', '10'],
  ['10', '11'],
  ['11', '12'],
  ['12', '13', '14'],
  ['13', '15'],
  ['14', '15'],
  ['15', '16'],
  ['16', '17'],
  ['17'],
].map(([id = '', ...parents]) => ({ id, parents }));

/** The first row, "Uncommitted changes", as the graph draws it above HEAD. */
const WORK: CellRow = { lane: 0, pieces: [{ kind: 'out', from: 0, to: 0, dashed: true, work: true }] };

/** Where a path ends. */
function endOf(path: string): [number, number] {
  let [x, y] = [0, 0];
  for (const [, op, args = ''] of path.matchAll(/([MVHq])([^MVHq]*)/gu)) {
    const n = args.trim().split(/\s+/u).map(Number);
    if (op === 'M') [x, y] = [n[0] ?? 0, n[1] ?? 0];
    else if (op === 'V') y = n[0] ?? 0;
    else if (op === 'H') x = n[0] ?? 0;
    else [x, y] = [x + (n[2] ?? 0), y + (n[3] ?? 0)];
  }
  return [x, y];
}

/** The picture's lines as whole paths: the pieces of the rows, one after the other where they meet. */
function picture(rows: readonly CellRow[]): string[] {
  const pieces = rows.flatMap((row, r) =>
    row.pieces.map((piece) =>
      piecePath(piece)
        .replace(/M(\d+) (\d+)/u, (_, x: string, y: string) => `M${x} ${Number(y) + r * ROW}`)
        .replace(/V(\d+)/gu, (_, y: string) => `V${Number(y) + r * ROW}`),
    ),
  );
  const startOf = (path: string) => /^M(\d+) (\d+)/u.exec(path)?.slice(1, 3).join(' ') ?? '';
  const meets = (path: string) => endOf(path)[1] % ROW === 0;
  const next = new Map(
    pieces.filter((p) => Number(startOf(p).split(' ')[1]) % ROW === 0).map((p) => [startOf(p), p]),
  );
  const used = new Set<string>();
  const lines: string[] = [];
  for (const first of pieces) {
    if (
      used.has(first) ||
      (Number(startOf(first).split(' ')[1]) % ROW === 0 &&
        pieces.some((p) => meets(p) && endOf(p).join(' ') === startOf(first)))
    )
      continue;
    let line = first;
    used.add(first);
    for (
      let more = next.get(endOf(line).join(' '));
      meets(line) && more;
      more = next.get(endOf(line).join(' '))
    ) {
      used.add(more);
      line = line.replace(/V\d+$/u, '') + more.replace(/^M\d+ \d+/u, '');
    }
    lines.push(line);
  }
  return lines;
}

describe('the lanes of the graph (5.4)', () => {
  it('lays out the reference with lanes used again', () => {
    const rows = createLayout('1').push(PICTURE);
    // 3, 4, 6 in lane 1; 8 in lane 2; 14 in lane 1 (2.15: the reference has it in lane 3); the rest in 0.
    expect(rows.map((r) => r.lane)).toEqual([0, 0, 1, 1, 0, 1, 0, 2, 0, 0, 0, 0, 0, 1, 0, 0, 0]);
    expect(rows[0]?.pieces[0]).toEqual({ kind: 'into', from: 0, to: 0, dashed: true, work: true });
    const lines = picture([WORK, ...rows]);
    expect(lines).toContain('M14 15V45');
    expect(lines).toContain('M14 165H46q8 0 8 8V255');
    expect(lines).toContain('M34 195V277q0 8 -8 8H14');
    expect(lines).toContain('M54 255V307q0 8 -8 8H14');
  });

  it('keeps going over pages as in one', () => {
    const whole = createLayout('1').push(PICTURE);
    const paged = createLayout('1');
    expect([...paged.push(PICTURE.slice(0, 6)), ...paged.push(PICTURE.slice(6))]).toEqual(whole);
    expect(paged.lanes).toBe(3);
  });

  it('keeps a linear history in lane 0, also when HEAD is not on the first row', () => {
    const line = ['a', 'b', 'c', 'd', 'e'].map((id, i, all) => ({
      id,
      parents: all[i + 1] ? [all[i + 1] as string] : [],
    }));
    expect(
      createLayout('a')
        .push(line)
        .map((r) => r.lane),
    ).toEqual([0, 0, 0, 0, 0]);
    // `gitr`: HEAD two commits under a branch tip: the line to it is dashed until HEAD.
    const rows = createLayout('c').push(line);
    expect(rows.map((r) => r.lane)).toEqual([1, 1, 0, 0, 0]);
    expect(rows[0]?.pieces.find((p) => p.kind === 'through')).toEqual({
      kind: 'through',
      from: 0,
      to: 0,
      dashed: true,
      work: true,
    });
    expect(rows[3]?.pieces.every((p) => !p.dashed)).toBe(true);
  });

  it('dashes the line of a stash down to the commit it was made on, and nothing after', () => {
    // A stash on b, beside the line to HEAD; a commit's line that joins it stays as it is.
    const rows = createLayout('a').push([
      { id: 'a', parents: ['b'] },
      { id: 's', parents: ['b'], dashed: true },
      { id: 'b', parents: ['c'] },
      { id: 'c', parents: [] },
    ]);
    expect(rows.map((r) => r.lane)).toEqual([0, 1, 0, 0]);
    expect(rows[1]?.pieces).toEqual([
      { kind: 'through', from: 0, to: 0 },
      { kind: 'out', from: 1, to: 1, dashed: true },
    ]);
    expect(rows[2]?.pieces).toEqual([
      { kind: 'into', from: 0, to: 0 },
      { kind: 'into', from: 1, to: 0, dashed: true },
      { kind: 'out', from: 0, to: 0 },
    ]);
    expect(rows[3]?.pieces.every((p) => !p.dashed)).toBe(true);
    // A merge's second line into a lane that waits for the same parent dashed: the lane stays solid.
    const joined = createLayout(null).push([
      { id: 'x', parents: ['p'] },
      { id: 's', parents: ['q', 'p'], dashed: true },
      { id: 'q', parents: ['p'] },
      { id: 'p', parents: [] },
    ]);
    expect(joined[2]?.pieces.find((p) => p.from === 0)).toEqual({ kind: 'through', from: 0, to: 0 });
  });

  it('ends the line at a parent that was drawn already, and at one named twice', () => {
    // Plain order: a parent above its child.
    const rows = createLayout('b').push([
      { id: 'a', parents: [] },
      { id: 'b', parents: ['a', 'a'] },
    ]);
    expect(rows[1]?.pieces.filter((p) => p.kind === 'out')).toEqual([]);
  });

  // The shape of a real history (the newest rows of a repository whose agents work in worktrees):
  // two commits of an agent's branch on main, an integration branch whose one commit merges another
  // agent's branch on main, main (HEAD), then main's merges of the agents' branches.
  const AGENTS: CommitLike[] = [
    ['tip', 'tip1'],
    ['tip1', 'main'],
    ['integrate', 'main', 'agent'],
    ['main', 'm1'],
    ['m1', 'm2'],
    ['m2', 'm3'],
    ['agent', 'a1'],
    ['a1', 'a2'],
    ['a2', 'b'],
    ['m3', 'm4', 'fix'],
    ['fix', 'm5'],
    ['m4', 'm5', 'side'],
    ['b', 'b1'],
    ['m5', 'm6', 'avatars'],
  ].map(([id = '', ...parents]) => ({ id, parents }));

  it('keeps a lane that ends in a node from its own lines out of it in that row', () => {
    const rows = createLayout('main').push(AGENTS);
    expect(rows.map((r) => r.lane)).toEqual([1, 1, 2, 0, 0, 0, 3, 3, 3, 0, 1, 0, 3, 0]);
    // m5: the branch `fix` in lane 1 ends in it, and its second parent takes the next free lane,
    // not lane 1 (that line would bend out where `fix` bent in: one line through the node, to the
    // eye).
    expect(rows[13]?.pieces).toEqual([
      { kind: 'into', from: 0, to: 0 },
      { kind: 'into', from: 1, to: 0 },
      { kind: 'through', from: 2, to: 2 },
      { kind: 'through', from: 3, to: 3 },
      { kind: 'out', from: 0, to: 0 },
      { kind: 'out', from: 0, to: 4 },
    ]);
    for (const row of rows) {
      const bentIn = row.pieces.filter((p) => p.kind === 'into' && p.from !== p.to).map((p) => p.from);
      const bentOut = row.pieces.filter((p) => p.kind === 'out' && p.from !== p.to).map((p) => p.to);
      expect(bentIn.filter((l) => bentOut.includes(l))).toEqual([]);
    }
    // Where it is free again, the lane is taken.
    const next = createLayout('main').push([...AGENTS, { id: 'new', parents: ['m6'] }]);
    expect(next.at(-1)?.lane).toBe(1);
  });

  it('lays out 20 000 commits in a moment, with the lanes they need', () => {
    const commits: CommitLike[] = [];
    for (let i = 0; i < 20_000; i++) {
      const parents = i + 1 < 20_000 ? [`c${i + 1}`] : [];
      // A merge every 10 commits of a branch 5 long.
      if (i % 10 === 0 && i + 6 < 20_000) parents.push(`c${i + 6}`);
      commits.push({ id: `c${i}`, parents });
    }
    const layout = createLayout('c0');
    const start = performance.now();
    const rows = [...layout.push(commits.slice(0, 10_000)), ...layout.push(commits.slice(10_000))];
    expect(performance.now() - start).toBeLessThan(500);
    expect(rows).toHaveLength(20_000);
    expect(layout.lanes).toBe(2);
  });
});

describe('the colour of a line', () => {
  // main's merge of the branch (M), the branch's merge of main (F) and where the branch began (B):
  //   M      lane 0, its second parent F in lane 1
  //   | F    lane 1, its second parent P is what lane 0 waits for
  //   | F1
  //   P |
  //   B      lane 1 ends in it
  const MERGES: CommitLike[] = [
    { id: 'M', parents: ['P', 'F'] },
    { id: 'F', parents: ['F1', 'P'] },
    { id: 'F1', parents: ['B'] },
    { id: 'P', parents: ['B'] },
    { id: 'B', parents: [] },
  ];
  const rows = createLayout('M').push(MERGES);
  const colours = (row: number) =>
    (rows[row]?.pieces ?? []).map((p) => `${p.kind} ${p.from}>${p.to}: ${laneOf(p)}`);

  it('is the lane the line runs down in', () => {
    expect(rows.map((r) => r.lane)).toEqual([0, 1, 1, 0, 0]);
    // The merge's line to the branch it took in is the branch's.
    expect(colours(0)).toEqual(['into 0>0: 0', 'out 0>0: 0', 'out 0>1: 1']);
    // The branch's line to main's commit joins main's lane: main's, not the branch's (a line of the
    // branch's colour drawn over main's lane under the node).
    expect(colours(1)).toEqual(['through 0>0: 0', 'into 1>1: 1', 'out 1>1: 1', 'out 1>0: 0']);
    // Where the branch began, the line that comes down its lane into main's commit is the branch's.
    expect(colours(4)).toEqual(['into 0>0: 0', 'into 1>0: 1']);
  });

  it('is the same for each piece of one line, row after row', () => {
    // Every row's piece in a lane that is not a curve has the lane's colour.
    for (const row of rows) for (const p of row.pieces) if (p.from === p.to) expect(laneOf(p)).toBe(p.from);
    expect(laneOf({ kind: 'through', from: 3, to: 3 })).toBe(3);
  });
});

describe('the paths of a row (5.4)', () => {
  it('draws the pieces with round corners', () => {
    expect(piecePath({ kind: 'through', from: 2, to: 2 })).toBe('M54 0V30');
    expect(piecePath({ kind: 'into', from: 0, to: 0 })).toBe('M14 0V15');
    expect(piecePath({ kind: 'out', from: 1, to: 1 })).toBe('M34 15V30');
    expect(piecePath({ kind: 'into', from: 1, to: 0 })).toBe('M34 0V7q0 8 -8 8H14');
    expect(piecePath({ kind: 'out', from: 0, to: 2 })).toBe('M14 15H46q8 0 8 8V30');
  });

  it('draws the nearer of the bends into one node over the farther line', () => {
    // main above: the agent's branch (lane 1) and the integration branch (lane 2) both start at it;
    // their lines run level into it, and the one from lane 1 is drawn last, so it is seen to reach
    // main rather than to end on the line from lane 2.
    const pieces: Piece[] = [
      { kind: 'into', from: 0, to: 0 },
      { kind: 'into', from: 1, to: 0 },
      { kind: 'into', from: 2, to: 0 },
      { kind: 'through', from: 3, to: 3 },
      { kind: 'out', from: 0, to: 0 },
    ];
    expect(drawOrder(pieces)).toEqual([
      { kind: 'through', from: 3, to: 3 },
      { kind: 'into', from: 0, to: 0 },
      { kind: 'out', from: 0, to: 0 },
      { kind: 'into', from: 2, to: 0 },
      { kind: 'into', from: 1, to: 0 },
    ]);
    // A merge's lines out: the one to the farther lane under the nearer one.
    const out = drawOrder([
      { kind: 'out', from: 1, to: 2 },
      { kind: 'out', from: 1, to: 4 },
      { kind: 'into', from: 1, to: 1 },
    ]);
    expect(out.map((p) => `${p.kind} ${p.from}>${p.to}`)).toEqual(['into 1>1', 'out 1>4', 'out 1>2']);
  });

  it('keeps the lanes 20 px apart however many there are', () => {
    expect([lanesWidth(1), lanesWidth(5), lanesWidth(40)]).toEqual([28, 108, 808]);
    expect([nodeX(0), nodeX(3), nodeX(39)]).toEqual([14, 74, 794]);
  });
});
