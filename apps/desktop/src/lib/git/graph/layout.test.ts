import { describe, expect, it } from 'vitest';
import { brokenLines, looseEnds } from './continuity';
import { createLayout, type CellRow, type CommitLike, type Piece } from './layout';
import {
  drawOrder,
  edgeOf,
  graphFit,
  laneInView,
  laneOf,
  lanesOf,
  lanesWidth,
  nodeX,
  piecePath,
  rowStrokes,
} from './paths';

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
const WORK: CellRow = {
  lane: 0,
  hue: 0,
  pieces: [{ kind: 'out', from: 0, to: 0, hue: 0, dashed: true, work: true }],
};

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

/** What each row draws, between the rows beside it. */
const strokesOf = (rows: readonly CellRow[]) =>
  rows.map((row, r) => rowStrokes(row.pieces, rows[r - 1]?.pieces, rows[r + 1]?.pieces).map((s) => s.d));

describe('the lanes of the graph (5.4)', () => {
  it('lays out the reference with lanes used again', () => {
    const rows = createLayout('1').push(PICTURE);
    // 3, 4, 6 in lane 1; 8 in lane 2; 14 in lane 1 (2.15: the reference has it in lane 3); the rest in 0.
    expect(rows.map((r) => r.lane)).toEqual([0, 0, 1, 1, 0, 1, 0, 2, 0, 0, 0, 0, 0, 1, 0, 0, 0]);
    expect(rows[0]?.pieces[0]).toEqual({ kind: 'into', from: 0, to: 0, hue: 0, dashed: true, work: true });
    const drawn = strokesOf([WORK, ...rows]);
    // The changes' line to HEAD, straight down its lane.
    expect(drawn[0]).toEqual(['M16 16V32']);
    expect(drawn[1]).toContain('M16 0V16');
    // 5's merge of 8: its line leaves the node straight down and turns under it, on the edge to the
    // row below, which draws the other half of the turn and the line on from its corner.
    expect(drawn[5]).toContain('M16 16V24');
    expect(drawn[5]).toContain('M16 24Q16 32 24 32H52Q60 32 60 40');
    expect(drawn[6]).toContain('M16 -8Q16 0 24 0H52Q60 0 60 8');
    expect(drawn[6]).toContain('M60 8V32');
    // 7's line ends in 9: it turns on the edge over 9 and comes into it from above.
    expect(drawn[8]).toContain('M38 0V24');
    expect(drawn[8]).toContain('M38 24Q38 32 30 32H24Q16 32 16 40');
    expect(drawn[9]).toContain('M38 -8Q38 0 30 0H24Q16 0 16 8');
    expect(drawn[9]).toContain('M16 8V16');
    // No line bends along a row's middle: every turn is on an edge.
    expect(drawn.flat().filter((d) => /[Hq]/u.test(d) && !d.includes('Q'))).toEqual([]);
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
      hue: 0,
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
      { kind: 'through', from: 0, to: 0, hue: 0 },
      { kind: 'out', from: 1, to: 1, hue: 1, dashed: true },
    ]);
    expect(rows[2]?.pieces).toEqual([
      { kind: 'into', from: 0, to: 0, hue: 0 },
      { kind: 'into', from: 1, to: 0, hue: 1, dashed: true },
      { kind: 'out', from: 0, to: 0, hue: 0 },
    ]);
    expect(rows[3]?.pieces.every((p) => !p.dashed)).toBe(true);
    // A merge's second line into a lane that waits for the same parent dashed: the lane stays solid.
    const joined = createLayout(null).push([
      { id: 'x', parents: ['p'] },
      { id: 's', parents: ['q', 'p'], dashed: true },
      { id: 'q', parents: ['p'] },
      { id: 'p', parents: [] },
    ]);
    expect(joined[2]?.pieces.find((p) => p.from === 0)).toEqual({ kind: 'through', from: 0, to: 0, hue: 0 });
  });

  it('stands a stash beside the commit it was made on, the lanes right of it stepping aside', () => {
    // HEAD's line in lane 0, two branches' in lanes 1 and 2: no lane beside b is free.
    const rows = createLayout('a').push([
      { id: 'x', parents: ['y'] },
      { id: 'z', parents: ['w'] },
      { id: 'a', parents: ['b'] },
      { id: 's', parents: ['b'], dashed: true },
      { id: 'b', parents: ['c'] },
      { id: 'y', parents: ['c'] },
      { id: 'w', parents: ['c'] },
      { id: 'c', parents: [] },
    ]);
    expect(rows.map((r) => r.lane)).toEqual([1, 2, 0, 1, 0, 1, 2, 0]);
    const steps = (row: number) =>
      (rows[row]?.pieces ?? []).map((p) => `${p.kind} ${p.from}>${p.to}${p.dashed ? ' dashed' : ''}`);
    expect(steps(3)).toEqual(['through 0>0', 'through 1>2', 'through 2>3', 'out 1>1 dashed']);
    expect(steps(4)).toEqual(['into 0>0', 'into 1>0 dashed', 'through 2>1', 'through 3>2', 'out 0>0']);
    // A line keeps its colour on its way aside and back.
    const hueOf = (row: number, from: number) => rows[row]?.pieces.find((p) => p.from === from)?.hue;
    expect([hueOf(3, 1), hueOf(4, 2), rows[5]?.hue]).toEqual([rows[0]?.hue, rows[0]?.hue, rows[0]?.hue]);
    expect(rows[3]?.hue).not.toBe(rows[4]?.hue);
    // A free lane beside it is taken as it is, on the left where the right one is not free; the
    // commit takes the lowest lane that waits for it.
    const left = createLayout('h').push([
      { id: 't1', parents: ['u'] },
      { id: 't2', parents: ['b'] },
      { id: 't3', parents: ['v'] },
      { id: 'u', parents: [] },
      { id: 's', parents: ['b'], dashed: true },
      { id: 'b', parents: [] },
    ]);
    expect(left.map((r) => r.lane)).toEqual([1, 2, 3, 1, 1, 1]);
    expect(left[4]?.pieces.every((p) => p.from === p.to)).toBe(true);
  });

  it('stands a stash on HEAD straight over it in its lane where there are no changes, else beside', () => {
    const stash: CommitLike[] = [
      { id: 's', parents: ['h'], dashed: true },
      { id: 'h', parents: ['p'] },
      { id: 'p', parents: [] },
    ];
    const clean = createLayout('h', false).push(stash);
    expect(clean.map((r) => r.lane)).toEqual([0, 0, 0]);
    const hue = clean[0]?.hue;
    expect(hue).not.toBe(0);
    expect(clean[0]?.pieces).toEqual([{ kind: 'out', from: 0, to: 0, hue, dashed: true }]);
    // HEAD keeps its own colour; the stash's line comes into it straight from above, dashed.
    expect(clean[1]?.hue).toBe(0);
    expect(clean[1]?.pieces[0]).toEqual({ kind: 'into', from: 0, to: 0, hue, dashed: true });
    const short = rowStrokes(clean[0]?.pieces ?? [], undefined, clean[1]?.pieces).map((s) => s.d);
    expect(short).toEqual(['M16 16V32']);
    // With changes their line passes HEAD's lane in the stash's row: the stash stands beside it.
    expect(
      createLayout('h', true)
        .push(stash)
        .map((r) => r.lane),
    ).toEqual([1, 0, 0]);
    // A second stash on HEAD stands beside the first; under other branches' tips HEAD's lane is
    // still free for one.
    const two = createLayout('h', false).push([{ id: 's0', parents: ['h'], dashed: true }, ...stash]);
    expect(two.map((r) => r.lane)).toEqual([0, 1, 0, 0]);
    expect(two[2]?.hue).toBe(0);
    const under = createLayout('h', false).push([
      { id: 'x', parents: ['y'] },
      ...stash,
      { id: 'y', parents: [] },
    ]);
    expect(under.map((r) => r.lane)).toEqual([1, 0, 0, 0, 1]);
    // On an older commit whose line comes from above: beside it, as with changes.
    const older = createLayout('h', false).push([
      { id: 'h', parents: ['b'] },
      { id: 's', parents: ['b'], dashed: true },
      { id: 'b', parents: [] },
    ]);
    expect(older.map((r) => r.lane)).toEqual([0, 1, 0]);
  });

  it('ends the line at a parent that was drawn already, and at one named twice', () => {
    // Plain order: a parent above its child.
    const rows = createLayout('b').push([
      { id: 'a', parents: [] },
      { id: 'b', parents: ['a', 'a'] },
    ]);
    expect(rows[1]?.pieces.filter((p) => p.kind === 'out')).toEqual([]);
  });

  it('gives a merged branch the lane that ends in the merge, in another colour', () => {
    const rows = createLayout('main').push(AGENTS);
    expect(rows.map((r) => r.lane)).toEqual([1, 1, 2, 0, 0, 0, 3, 3, 3, 0, 1, 0, 3, 0]);
    // m5: the branch `fix` in lane 1 ends in it, and its second parent `avatars` takes lane 1 over
    // in this row: pushed one lane further right, its branch would stand beside an empty lane.
    expect(rows[13]?.pieces.map((p) => `${p.kind} ${p.from}>${p.to}`)).toEqual([
      'into 0>0',
      'into 1>0',
      'through 2>2',
      'through 3>3',
      'out 0>0',
      'out 0>1',
    ]);
    // A line that bends out where another bent in has another colour, so the two do not read as
    // one line through the node.
    for (const row of rows) {
      for (const into of row.pieces.filter((p) => p.kind === 'into' && p.from !== p.to)) {
        const out = row.pieces.find((p) => p.kind === 'out' && p.from !== p.to && p.to === into.from);
        if (out) expect(out.hue).not.toBe(into.hue);
      }
    }
    // The next commit of that branch stands in it.
    const next = createLayout('main').push([...AGENTS, { id: 'avatars', parents: ['m6'] }]);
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

describe('every line, whole', () => {
  // A worktree's checkout: main, newer than its HEAD, merged the worktree's branch. The merge's
  // line to HEAD joins the lane of the changes' line, which is not drawn without changes.
  const WORKTREE: CommitLike[] = [
    ['main', 'merge'],
    ['merge', 'm1', 'head'],
    ['m1', 'm2'],
    ['m2', 'base'],
    ['head', 'base'],
    ['base'],
  ].map(([id = '', ...parents]) => ({ id, parents }));

  it("goes on solid where a commit's line joins the line of the changes to HEAD", () => {
    const rows = createLayout('head').push(WORKTREE);
    expect(rows.map((r) => r.lane)).toEqual([1, 1, 1, 1, 0, 0]);
    // Under the merge lane 0 is the merge's line to HEAD: drawn with changes or without.
    for (const row of rows.slice(2, 4))
      expect(row.pieces.find((p) => p.from === 0)).toEqual({ kind: 'through', from: 0, to: 0, hue: 0 });
    expect(rows[4]?.pieces.find((p) => p.kind === 'into' && p.from === 0)?.work).toBeUndefined();
    // Over it, it is still the changes' line, dashed.
    expect(rows[0]?.pieces.find((p) => p.from === 0)).toMatchObject({ dashed: true, work: true });
    for (const work of [false, true]) {
      const laid = createLayout('head', work).push(WORKTREE);
      expect(brokenLines(WORKTREE, laid, work)).toEqual([]);
      expect(looseEnds(laid, work)).toEqual([]);
    }
  });

  it('goes from each commit to its parents in every history here, with changes or without', () => {
    const histories: [string, string | null, CommitLike[]][] = [
      ['the reference', '1', PICTURE],
      ['the agents', 'main', AGENTS],
      ['a worktree', 'head', WORKTREE],
      [
        'a stash beside its commit, the lanes right of it stepping aside',
        'a',
        [
          { id: 'x', parents: ['y'] },
          { id: 'z', parents: ['w'] },
          { id: 'a', parents: ['b'] },
          { id: 's', parents: ['b'], dashed: true },
          { id: 'b', parents: ['c'] },
          { id: 'y', parents: ['c'] },
          { id: 'w', parents: ['c'] },
          { id: 'c', parents: [] },
        ],
      ],
      [
        'a merge before a stash that steps its line aside',
        'm',
        [
          { id: 'm', parents: ['p', 'q'] },
          { id: 's', parents: ['p'], dashed: true },
          { id: 'q', parents: ['p'] },
          { id: 'p', parents: [] },
        ],
      ],
      [
        'a merge over a fork, their turns on one edge',
        'M',
        [
          { id: 'b', parents: ['F'] },
          { id: 'M', parents: ['F', 'X'] },
          { id: 'F', parents: ['Y'] },
          { id: 'X', parents: ['Y'] },
          { id: 'Y', parents: [] },
        ],
      ],
      [
        'fourteen branches merged at once',
        'm',
        [
          { id: 'm', parents: ['p', ...Array.from({ length: 14 }, (_, i) => `b${i}`)] },
          ...Array.from({ length: 14 }, (_, i) => ({ id: `b${i}`, parents: ['p'] })),
          { id: 'p', parents: [] },
        ],
      ],
      [
        'two stashes on HEAD, under another branch’s tip',
        'h',
        [
          { id: 'x', parents: ['y'] },
          { id: 's0', parents: ['h'], dashed: true },
          { id: 's1', parents: ['h'], dashed: true },
          { id: 'h', parents: ['p'] },
          { id: 'y', parents: ['p'] },
          { id: 'p', parents: [] },
        ],
      ],
      [
        'a stash on a tip nothing above leads to',
        'h',
        [
          { id: 'h', parents: ['p'] },
          { id: 's', parents: ['t'], dashed: true },
          { id: 't', parents: ['p'] },
          { id: 'p', parents: [] },
        ],
      ],
    ];
    // Laid out as the graph does, with the changes' line or without.
    for (const [name, head, commits] of histories)
      for (const work of [false, true]) {
        const rows = createLayout(head, work).push(commits);
        expect(brokenLines(commits, rows, work), `${name}, changes ${work}`).toEqual([]);
        expect(looseEnds(rows, work), `${name}, changes ${work}`).toEqual([]);
      }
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
    (rows[row]?.pieces ?? []).map((p) => `${p.kind} ${p.from}>${p.to}: ${p.hue}`);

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
    // Here no lane is used twice: every piece in a lane that is not a curve has the lane's colour.
    for (const row of rows) for (const p of row.pieces) if (p.from === p.to) expect(p.hue).toBe(p.from);
    expect(laneOf({ kind: 'through', from: 3, to: 3, hue: 3 })).toBe(3);
  });

  /** Branch tips in lanes 1 to `count`, then HEAD's merge `m` in lane 0. */
  const fan = (count: number, last: CommitLike): CellRow[] =>
    createLayout('m').push([
      ...Array.from({ length: count }, (_, i) => ({ id: `t${i + 1}`, parents: [`u${i + 1}`] })),
      last,
    ]);

  it("is another than the merge's for the line to what it took in", () => {
    // The second parent goes to lane 6, which has lane 0's colour where lanes have theirs.
    const rows = fan(5, { id: 'm', parents: ['p', 'q'] });
    const merge = rows.at(-1);
    const line = merge?.pieces.find((p) => p.kind === 'out' && p.to === 6);
    expect(merge?.hue).toBe(0);
    expect(line?.hue).not.toBe(0);
    expect(line?.hue).not.toBe(rows[4]?.hue);
    // Joined to a line of the merge's colour on its way to the same parent, that line goes on in another.
    const joined = fan(6, { id: 'm', parents: ['p', 'u6'] });
    const into = joined.at(-1)?.pieces.find((p) => p.kind === 'out' && p.to === 6);
    expect(joined[5]?.hue).toBe(0);
    expect(into?.hue).not.toBe(0);
  });

  it('is another than that of the line that ended in its lane and of the lines beside it', () => {
    const rows = createLayout('a').push([
      { id: 'x', parents: ['a'] },
      { id: 'a', parents: ['b'] },
      { id: 'y', parents: ['z'] },
      { id: 'b', parents: [] },
    ]);
    // x's line ends in a; y starts in its lane.
    expect([rows[0]?.lane, rows[2]?.lane]).toEqual([1, 1]);
    expect(rows[2]?.hue).not.toBe(rows[0]?.hue);
    expect(rows[2]?.hue).not.toBe(rows[1]?.hue);
  });
});

describe('the paths of a row (5.4)', () => {
  it('draws a bend that stays in its row with round corners', () => {
    expect(piecePath({ kind: 'through', from: 2, to: 2, hue: 2 })).toBe('M60 0V32');
    expect(piecePath({ kind: 'into', from: 0, to: 0, hue: 0 })).toBe('M16 0V16');
    expect(piecePath({ kind: 'out', from: 1, to: 1, hue: 1 })).toBe('M38 16V32');
    expect(piecePath({ kind: 'into', from: 1, to: 0, hue: 1 })).toBe('M38 0V8q0 8 -8 8H16');
    expect(piecePath({ kind: 'out', from: 0, to: 2, hue: 2 })).toBe('M16 16H52q8 0 8 8V32');
    // A line that steps aside beside a stash.
    expect(piecePath({ kind: 'through', from: 1, to: 2, hue: 1 })).toBe('M38 0C38 16 60 16 60 32');
  });

  it("turns a stash's line into its commit on the edge over it, dashed", () => {
    const rows = createLayout('a').push([
      { id: 'a', parents: ['b'] },
      { id: 's', parents: ['b'], dashed: true },
      { id: 'b', parents: ['c'] },
      { id: 'c', parents: [] },
    ]);
    const edge = edgeOf(rows[1]?.pieces, rows[2]?.pieces);
    expect(edge.turns).toEqual([{ from: 1, to: 0, hue: 1, dashed: true }]);
    expect([...edge.straight]).toEqual([0]);
    const stash = rowStrokes(rows[1]?.pieces ?? [], rows[0]?.pieces, rows[2]?.pieces);
    expect(stash.map((s) => s.d)).toEqual(['M16 0V32', 'M38 16V24', 'M38 24Q38 32 30 32H24Q16 32 16 40']);
    expect(stash.map((s) => s.dashed ?? false)).toEqual([false, true, true]);
    // Where each starts, down the row: a dashed line's dashes go on from there.
    expect(stash.map((s) => s.y)).toEqual([0, 16, 24]);
  });

  it('keeps a bend in its row where its line steps aside, or its run would lie on another turn', () => {
    // m's line to q goes to lane 1, which steps aside to 2 for the stash in the next row.
    const aside = createLayout('m').push([
      { id: 'm', parents: ['p', 'q'] },
      { id: 's', parents: ['p'], dashed: true },
      { id: 'q', parents: ['p'] },
      { id: 'p', parents: [] },
    ]);
    expect(aside[1]?.pieces.map((p) => `${p.kind} ${p.from}>${p.to}`)).toEqual([
      'through 0>0',
      'through 1>2',
      'out 1>1',
    ]);
    expect(edgeOf(aside[0]?.pieces, aside[1]?.pieces).turns).toEqual([]);
    const merge = rowStrokes(aside[0]?.pieces ?? [], undefined, aside[1]?.pieces).map((s) => s.d);
    expect(merge).toContain('M16 16H30q8 0 8 8V32');
    const stash = rowStrokes(aside[1]?.pieces ?? [], aside[0]?.pieces, aside[2]?.pieces).map((s) => s.d);
    expect(stash).toContain('M38 0C38 16 60 16 60 32');
    // M's line to X turns under it towards lane 2; b's line from lane 1 into F, the row below, would
    // run along the same edge over that turn: it bends along F's middle instead.
    const level = createLayout('M').push([
      { id: 'b', parents: ['F'] },
      { id: 'M', parents: ['F', 'X'] },
      { id: 'F', parents: ['Y'] },
      { id: 'X', parents: ['Y'] },
      { id: 'Y', parents: [] },
    ]);
    expect(level.map((r) => r.lane)).toEqual([1, 0, 0, 2, 0]);
    expect(edgeOf(level[1]?.pieces, level[2]?.pieces).turns.map((t) => `${t.from}>${t.to}`)).toEqual(['0>2']);
    const fork = rowStrokes(level[2]?.pieces ?? [], level[1]?.pieces, level[3]?.pieces).map((s) => s.d);
    expect(fork).toContain('M38 0V8q0 8 -8 8H16');
  });

  it('draws each turn of an edge in both rows, the nearer over the farther', () => {
    const rows = createLayout('main').push(AGENTS);
    // integrate's merge, then main: the tips' lines from lanes 1 and 2 turn into main on the edge
    // between them, and the merge's line to the agent's branch turns the other way from lane 2.
    expect(edgeOf(rows[2]?.pieces, rows[3]?.pieces).turns.map((t) => `${t.from}>${t.to}`)).toEqual([
      '1>0',
      '2>0',
      '2>3',
    ]);
    const turns = (row: number) =>
      rowStrokes(rows[row]?.pieces ?? [], rows[row - 1]?.pieces, rows[row + 1]?.pieces)
        .map((s) => s.d)
        .filter((d) => d.includes('Q'));
    expect(turns(2)).toEqual([
      'M60 24Q60 32 52 32H24Q16 32 16 40',
      'M38 24Q38 32 30 32H24Q16 32 16 40',
      'M60 24Q60 32 68 32H74Q82 32 82 40',
    ]);
    expect(turns(3)).toEqual([
      'M60 -8Q60 0 52 0H24Q16 0 16 8',
      'M38 -8Q38 0 30 0H24Q16 0 16 8',
      'M60 -8Q60 0 68 0H74Q82 0 82 8',
    ]);
  });

  it('draws the nearer of the bends into one node over the farther line', () => {
    // main above: the agent's branch (lane 1) and the integration branch (lane 2) both start at it;
    // their lines run level into it, and the one from lane 1 is drawn last, so it is seen to reach
    // main rather than to end on the line from lane 2.
    const pieces: Piece[] = [
      { kind: 'into', from: 0, to: 0, hue: 0 },
      { kind: 'into', from: 1, to: 0, hue: 0 },
      { kind: 'into', from: 2, to: 0, hue: 0 },
      { kind: 'through', from: 3, to: 3, hue: 0 },
      { kind: 'out', from: 0, to: 0, hue: 0 },
    ];
    expect(drawOrder(pieces)).toEqual([
      { kind: 'through', from: 3, to: 3, hue: 0 },
      { kind: 'into', from: 0, to: 0, hue: 0 },
      { kind: 'out', from: 0, to: 0, hue: 0 },
      { kind: 'into', from: 2, to: 0, hue: 0 },
      { kind: 'into', from: 1, to: 0, hue: 0 },
    ]);
    // A merge's lines out: the one to the farther lane under the nearer one.
    const out = drawOrder([
      { kind: 'out', from: 1, to: 2, hue: 0 },
      { kind: 'out', from: 1, to: 4, hue: 0 },
      { kind: 'into', from: 1, to: 1, hue: 0 },
    ]);
    expect(out.map((p) => `${p.kind} ${p.from}>${p.to}`)).toEqual(['into 1>1', 'out 1>4', 'out 1>2']);
  });

  it('keeps the lanes 22 px apart however many there are', () => {
    expect([lanesWidth(1), lanesWidth(5), lanesWidth(40)]).toEqual([32, 120, 890]);
    expect([nodeX(0), nodeX(3), nodeX(39)]).toEqual([16, 82, 874]);
  });

  it('fits the Graph column to the lanes of the rows, up to its share of the table', () => {
    const rows = createLayout('a').push([
      { id: 'x', parents: ['a'] },
      { id: 'a', parents: ['b'] },
      { id: 'b', parents: [] },
    ]);
    expect([lanesOf(rows), lanesOf(rows.slice(2)), lanesOf([])]).toEqual([2, 1, 1]);
    expect([graphFit(6, 0), graphFit(29, 400), graphFit(29, 700)]).toEqual([142, 260, 350]);
  });

  it('scrolls the lanes so that a node is in their column', () => {
    // Lanes scrolled 40 px: lane 0 is left of the column; 3 is in a column 100 px wide, 4 is not.
    expect(laneInView(0, 40, 100)).toBe(0);
    expect(laneInView(3, 0, 100)).toBe(0);
    expect(laneInView(4, 0, 100)).toBe(20);
    expect(laneInView(10, 300, 100)).toBe(nodeX(10) - 16);
    expect(laneInView(10, 160, 100)).toBe(160);
  });
});
