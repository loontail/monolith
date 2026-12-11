import { describe, expect, it } from 'vitest';
import { ColumnStore, ColumnWidths } from '@monolith/design-system/columns.svelte';
import { brokenLines, looseEnds } from './continuity';
import { createLayout, HUES, type CellRow, type CommitLike, type Piece } from './layout';
import {
  drawOrder,
  EDGE,
  GRAPH_CAP,
  GRAPH_COLUMNS,
  graphFit,
  laneInView,
  laneOf,
  lanesOf,
  lanesWidth,
  nodeAt,
  nodeX,
  pastEdges,
  piecePath,
  PIN,
  refsFit,
  REFS_LEAST,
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

/** What each row draws. */
const strokesOf = (rows: readonly CellRow[]) => rows.map((row) => rowStrokes(row.pieces).map((s) => s.d));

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
    // 5's merge of 8: its line leaves the node from the side, along its middle, and turns down lane 2;
    // the row below goes on straight down from the top.
    expect(drawn[5]).toContain('M16 16H50q10 0 10 10V32');
    expect(drawn[6]).toContain('M60 0V32');
    // 6's line ends in 9: it comes down lane 1 and into 9 from the side, level with it; the line of
    // 9's own lane comes in from above.
    expect(drawn[8]).toContain('M38 0V32');
    expect(drawn[9]).toContain('M38 0V6q0 10 -10 10H16');
    expect(drawn[9]).toContain('M16 0V16');
    // No line turns on the edge between two rows: every bend is level with its node.
    expect(drawn.flat().filter((d) => d.includes('Q') || d.includes(' -8'))).toEqual([]);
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
    // Without changes no line is drawn there, and nothing steps aside for it.
    expect(
      createLayout('c', false)
        .push(line)
        .map((r) => r.lane),
    ).toEqual([0, 0, 0, 0, 0]);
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

  it('stands a stash beside the commit it was made on, and moves no lane for it', () => {
    // HEAD's line in lane 0, two branches' in lanes 1 and 2: no lane beside b is free, so the stash
    // stands right of them all; their lines go straight on.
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
    expect(rows.map((r) => r.lane)).toEqual([1, 2, 0, 3, 0, 1, 2, 0]);
    const steps = (row: number) =>
      (rows[row]?.pieces ?? []).map((p) => `${p.kind} ${p.from}>${p.to}${p.dashed ? ' dashed' : ''}`);
    expect(steps(3)).toEqual(['through 0>0', 'through 1>1', 'through 2>2', 'out 3>3 dashed']);
    expect(steps(4)).toEqual(['into 0>0', 'through 1>1', 'through 2>2', 'into 3>0 dashed', 'out 0>0']);
    expect(rows.flatMap((r) => r.pieces).every((p) => p.kind !== 'through' || p.from === p.to)).toBe(true);
    // The lines past it keep their colours; the stash's is another than its commit's.
    const hueOf = (row: number, from: number) => rows[row]?.pieces.find((p) => p.from === from)?.hue;
    expect([hueOf(3, 1), hueOf(4, 1), rows[5]?.hue]).toEqual([rows[0]?.hue, rows[0]?.hue, rows[0]?.hue]);
    expect(rows[3]?.hue).not.toBe(rows[4]?.hue);
    // A lane further right that is free is taken before a new one.
    const gap = createLayout('a').push([
      { id: 'x', parents: ['y'] },
      { id: 'z', parents: ['w'] },
      { id: 'q', parents: ['r'] },
      { id: 'w', parents: [] },
      { id: 'a', parents: ['b'] },
      { id: 's', parents: ['b'], dashed: true },
      { id: 'b', parents: [] },
      { id: 'y', parents: [] },
      { id: 'r', parents: [] },
    ]);
    // `w` left lane 2 free between `y`'s line and `r`'s.
    expect(gap.map((r) => r.lane)).toEqual([1, 2, 3, 2, 0, 2, 0, 1, 3]);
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
    // As a branch's tip does: HEAD's line comes into it straight from above, dashed, in its colour.
    const hue = clean[1]?.hue;
    expect(clean[0]?.hue).toBe(hue);
    expect(clean[0]?.pieces).toEqual([{ kind: 'out', from: 0, to: 0, hue, dashed: true }]);
    expect(clean[1]?.pieces[0]).toEqual({ kind: 'into', from: 0, to: 0, hue, dashed: true });
    const short = rowStrokes(clean[0]?.pieces ?? []).map((s) => s.d);
    expect(short).toEqual(['M16 16V32']);
    // With changes their line passes HEAD's lane in the stash's row: the stash stands beside it.
    expect(
      createLayout('h', true)
        .push(stash)
        .map((r) => r.lane),
    ).toEqual([1, 0, 0]);
    // A second stash on HEAD stands beside the first.
    const two = createLayout('h', false).push([{ id: 's0', parents: ['h'], dashed: true }, ...stash]);
    expect(two.map((r) => r.lane)).toEqual([0, 1, 0, 0]);
    // Under another branch's tip, without changes, the tip keeps lane 0 and HEAD goes on beside it,
    // its stash over it; with changes lane 0 is theirs, the tip beside it, the stash right of both.
    const tip: CommitLike[] = [{ id: 'x', parents: ['y'] }, ...stash, { id: 'y', parents: [] }];
    expect(
      createLayout('h', false)
        .push(tip)
        .map((r) => r.lane),
    ).toEqual([0, 1, 1, 1, 0]);
    expect(
      createLayout('h', true)
        .push(tip)
        .map((r) => r.lane),
    ).toEqual([1, 2, 0, 0, 1]);
    // On an older commit whose line comes from above: beside it, as with changes.
    const older = createLayout('h', false).push([
      { id: 'h', parents: ['b'] },
      { id: 's', parents: ['b'], dashed: true },
      { id: 'b', parents: [] },
    ]);
    expect(older.map((r) => r.lane)).toEqual([0, 1, 0]);
  });

  it('moves no branch aside for HEAD without changes, only for the line of changes there are', () => {
    // main a commit ahead of HEAD's branch, a stash on main: one lane without changes; with them
    // their line holds lane 0 down to HEAD, main and its stash beside it.
    const ahead: CommitLike[] = [
      { id: 's', parents: ['main'], dashed: true },
      { id: 'main', parents: ['head'] },
      { id: 'head', parents: ['p'] },
      { id: 'p', parents: [] },
    ];
    const clean = createLayout('head', false).push(ahead);
    expect(clean.map((r) => r.lane)).toEqual([0, 0, 0, 0]);
    expect(clean.flatMap((r) => r.pieces).every((p) => p.from === 0 && p.to === 0)).toBe(true);
    expect(
      createLayout('head', true)
        .push(ahead)
        .map((r) => r.lane),
    ).toEqual([1, 1, 0, 0]);
    // Without the stash, the same.
    const plain = ahead.slice(1);
    expect(
      createLayout('head', false)
        .push(plain)
        .map((r) => r.lane),
    ).toEqual([0, 0, 0]);
    expect(
      createLayout('head', true)
        .push(plain)
        .map((r) => r.lane),
    ).toEqual([1, 0, 0]);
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
        'a stash beside its commit, the lanes next to it taken',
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
        'a merge before a stash beside its line',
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
    // The second parent goes to lane HUES, which has lane 0's colour where lanes have theirs.
    const rows = fan(HUES - 1, { id: 'm', parents: ['p', 'q'] });
    const merge = rows.at(-1);
    const line = merge?.pieces.find((p) => p.kind === 'out' && p.to === HUES);
    expect(merge?.hue).toBe(0);
    expect(line?.hue).not.toBe(0);
    expect(line?.hue).not.toBe(rows[HUES - 2]?.hue);
    // Joined to a line of the merge's colour on its way to the same parent, that line goes on in another.
    const joined = fan(HUES, { id: 'm', parents: ['p', `u${HUES}`] });
    const into = joined.at(-1)?.pieces.find((p) => p.kind === 'out' && p.to === HUES);
    expect(joined[HUES - 1]?.hue).toBe(0);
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
  it('draws a bend in its row, level with its node, with round corners', () => {
    expect(piecePath({ kind: 'through', from: 2, to: 2, hue: 2 })).toBe('M60 0V32');
    expect(piecePath({ kind: 'into', from: 0, to: 0, hue: 0 })).toBe('M16 0V16');
    expect(piecePath({ kind: 'out', from: 1, to: 1, hue: 1 })).toBe('M38 16V32');
    expect(piecePath({ kind: 'into', from: 1, to: 0, hue: 1 })).toBe('M38 0V6q0 10 -10 10H16');
    expect(piecePath({ kind: 'out', from: 0, to: 2, hue: 2 })).toBe('M16 16H50q10 0 10 10V32');
    // A line that goes over to another lane on its way past.
    expect(piecePath({ kind: 'through', from: 1, to: 2, hue: 1 })).toBe('M38 0C38 16 60 16 60 32');
  });

  it("brings a stash's line into its commit from the side, dashed", () => {
    const rows = createLayout('a').push([
      { id: 'a', parents: ['b'] },
      { id: 's', parents: ['b'], dashed: true },
      { id: 'b', parents: ['c'] },
      { id: 'c', parents: [] },
    ]);
    const stash = rowStrokes(rows[1]?.pieces ?? []);
    expect(stash.map((s) => s.d)).toEqual(['M16 0V32', 'M38 16V32']);
    const commit = rowStrokes(rows[2]?.pieces ?? []);
    expect(commit.map((s) => s.d)).toEqual(['M16 0V16', 'M16 16V32', 'M38 0V6q0 10 -10 10H16']);
    expect(commit.map((s) => s.dashed ?? false)).toEqual([false, false, true]);
    // Where each starts, down the row: a dashed line's dashes go on from there.
    expect([...stash, ...commit].map((s) => s.y)).toEqual([0, 16, 0, 16, 0]);
    // Each stroke knows the piece it draws.
    expect(commit.map((s) => s.piece)).toEqual(drawOrder(rows[2]?.pieces ?? []));
  });

  it('keeps the lines of a merge and a fork on one edge apart', () => {
    // M's line to X leaves it along its middle towards lane 2; b's line from lane 1 comes into F, the
    // row below, along F's middle: they never run along one another.
    const level = createLayout('M').push([
      { id: 'b', parents: ['F'] },
      { id: 'M', parents: ['F', 'X'] },
      { id: 'F', parents: ['Y'] },
      { id: 'X', parents: ['Y'] },
      { id: 'Y', parents: [] },
    ]);
    expect(level.map((r) => r.lane)).toEqual([1, 0, 0, 2, 0]);
    expect(rowStrokes(level[1]?.pieces ?? []).map((s) => s.d)).toContain('M16 16H50q10 0 10 10V32');
    expect(rowStrokes(level[2]?.pieces ?? []).map((s) => s.d)).toContain('M38 0V6q0 10 -10 10H16');
  });

  it('brings a merged branch out where the ended one came in, in another colour', () => {
    // m5 of the agents: `fix` comes in from lane 1 and `avatars` leaves to it, both level with m5.
    const rows = createLayout('main').push(AGENTS);
    const m5 = rowStrokes(rows[13]?.pieces ?? []);
    const into = m5.find((s) => s.d === 'M38 0V6q0 10 -10 10H16');
    const out = m5.find((s) => s.d === 'M16 16H28q10 0 10 10V32');
    expect(into && out && into.hue !== out.hue).toBe(true);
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

  it('fits the Graph column to the lanes of the rows, up to nine of them and 30 % of the table', () => {
    const rows = createLayout('a').push([
      { id: 'x', parents: ['a'] },
      { id: 'a', parents: ['b'] },
      { id: 'b', parents: [] },
    ]);
    expect([lanesOf(rows), lanesOf(rows.slice(2)), lanesOf([])]).toEqual([2, 1, 1]);
    expect(GRAPH_CAP).toBe(208);
    // As wide as the lanes, never under its head's name ("Graph", 56 px).
    expect([graphFit(1, 1000), graphFit(2, 1000), graphFit(4, 1000), graphFit(9, 1000)]).toEqual([
      56, 56, 98, 208,
    ]);
    // Nine lanes at most: more scroll in the column.
    expect([graphFit(10, 1000), graphFit(15, 1530), graphFit(40, 3000)]).toEqual([208, 208, 208]);
    // 30 % of the table at most: a 1440 px window's table, 575 px wide, keeps the message its room.
    expect([graphFit(15, 575), graphFit(6, 400), graphFit(4, 575)]).toEqual([173, 120, 98]);
    // Not laid out yet, or a table too narrow for more: its least.
    expect([graphFit(6, 0), graphFit(6, 150)]).toEqual([56, 56]);
  });

  it('fits the Branch or tag column to the widest names, from its own 140 up to 15 % of the table and 240', () => {
    // Names that fit, or none: its own.
    expect([refsFit(0, 1535), refsFit(90, 1535), refsFit(124, 1535)]).toEqual([140, 140, 140]);
    // A wide window's table, 1535 px: a long branch's name whole, up to 15 % of it.
    expect([refsFit(140, 1535), refsFit(139.2, 1535), refsFit(400, 1535)]).toEqual([156, 156, 230]);
    // 240 at most; a table of 933 px or less keeps its own (a 1440 px window's is 575).
    expect([refsFit(400, 3000), refsFit(400, 933), refsFit(400, 575), refsFit(400, 0)]).toEqual([
      240, 140, 140, 140,
    ]);
  });

  it('lays the graph’s columns out: who where the message keeps its room, no age cut', () => {
    const columns = new ColumnWidths('graph', GRAPH_COLUMNS, new ColumnStore(() => null));
    const lay = (room: number, lanes = 16) => {
      columns.room = room;
      columns.prefer('graph', graphFit(lanes, room));
      const { refs, graph, message, author, when } = columns.widths;
      return [refs, graph, message, author, when];
    };
    // The tables of a 2480, 1920 and 1440 px window: all five, all five, then without who. No
    // column of the hash: Commit details has it to copy, and Find finds a commit by it.
    expect(lay(1530)).toEqual([140, 208, 978, 140, 64]);
    expect(lay(1040)).toEqual([140, 208, 488, 140, 64]);
    expect(lay(575)).toEqual([140, 173, 198, 0, 64]);
    expect(Object.keys(columns.widths)).toEqual(['refs', 'graph', 'author', 'when', 'message']);
    // Who stands from its width on.
    expect([lay(979)[3], lay(980)[3]]).toEqual([0, 140]);
    // Narrower, the names give down to what they keep, then when goes (the names have back what it
    // leaves over), then the lanes narrow, then the names give down to their least, where a pill
    // keeps the first letters of its name; the message gives the rest.
    expect(lay(560)).toEqual([138, 168, 190, 0, 64]);
    expect(lay(500)).toEqual([140, 150, 210, 0, 0]);
    expect(lay(340)).toEqual([94, 56, 190, 0, 0]);
    expect(lay(320)).toEqual([88, 56, 176, 0, 0]);
    // Beside Commit details in a 900 px window.
    expect(lay(272, 3)).toEqual([88, 56, 128, 0, 0]);
    // Few lanes leave the message the rest.
    expect(lay(575, 3)).toEqual([140, 76, 295, 0, 64]);
    for (let room = 300; room <= 2000; room += 1) {
      const lanes = 1 + (room % 20);
      const [refs = 0, graph = 0, message = 0, author = 0, when = 0] = lay(room, lanes);
      // When as wide as "59 min" with its padding, or not there.
      expect(when === 0 || (when >= 60 && when <= 64), String(room)).toBe(true);
      // Who not under its width.
      if (room < 980) expect(author, String(room)).toBe(0);
      // The names give under what they keep only once the lanes are at their least, and never
      // under their own least.
      if (refs < 112) expect(graph, String(room)).toBe(56);
      expect(refs, String(room)).toBeGreaterThanOrEqual(REFS_LEAST);
      // Never wider than nine lanes, nor than 30 % of the table.
      expect(graph, String(room)).toBeLessThanOrEqual(Math.max(56, Math.min(208, Math.round(0.3 * room))));
      expect(message, String(room)).toBeGreaterThanOrEqual(Math.min(190, room - refs - graph));
    }
  });

  it('leaves who out under its width, dragged or not', () => {
    const columns = new ColumnWidths('graph', GRAPH_COLUMNS, new ColumnStore(() => null));
    columns.room = 1200;
    columns.set('author', 200);
    expect(columns.width('author')).toBe(200);
    columns.room = 900;
    expect(columns.width('author')).toBe(0);
    columns.room = 1200;
    expect(columns.width('author')).toBe(200);
  });

  it('scrolls the lanes so that a node is in their column, clear of an edge they go on past', () => {
    // Lanes scrolled 40 px: lane 0 is left of the column, and the lanes go back to their own edge.
    expect(laneInView(0, 40, 100)).toBe(0);
    // In a column 100 px wide lane 2 is clear of the right edge's room, 3 is under it.
    expect(laneInView(2, 0, 100)).toBe(0);
    expect(laneInView(3, 0, 100)).toBe(nodeX(3) + EDGE - 100);
    expect(laneInView(10, 300, 100)).toBe(nodeX(10) - EDGE);
    expect(laneInView(10, 180, 100)).toBe(180);
    // Never past the lanes' own end, nor into a column they fit.
    expect(laneInView(10, 0, 100, lanesWidth(11))).toBe(lanesWidth(11) - 100);
    expect(laneInView(2, 0, 76, lanesWidth(3))).toBe(0);
  });

  it('pins a node cut out of its column at the edge the lanes go on past, moving with its lane till there', () => {
    // Sixteen lanes in a column 196 px wide.
    const width = lanesWidth(16);
    expect(pastEdges(0, width, 196)).toEqual({ left: false, right: true });
    expect(pastEdges(75, width, 196)).toEqual({ left: true, right: true });
    expect(pastEdges(width - 196, width, 196)).toEqual({ left: true, right: false });
    expect(pastEdges(0, lanesWidth(3), 196)).toEqual({ left: false, right: false });
    const right = pastEdges(0, width, 196);
    expect(nodeAt(7, 0, 196, right)).toEqual({ at: nodeX(7), pinned: null });
    expect(nodeAt(8, 0, 196, right)).toEqual({ at: 196 - PIN, pinned: 'right' });
    expect(nodeAt(15, 0, 196, right)).toEqual({ at: 196 - PIN, pinned: 'right' });
    // Scrolled 100 px: lane 0 is pinned at the left edge, lane 5 stands on its lane.
    const both = pastEdges(100, width, 196);
    expect(nodeAt(0, 100, 196, both)).toEqual({ at: PIN, pinned: 'left' });
    expect(nodeAt(5, 100, 196, both)).toEqual({ at: nodeX(5) - 100, pinned: null });
    // At the end of the lanes nothing is past the right edge: the last node stands on its lane.
    const end = width - 196;
    expect(nodeAt(15, end, 196, pastEdges(end, width, 196))).toEqual({ at: nodeX(15) - end, pinned: null });
  });
});
