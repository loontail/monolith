import { describe, expect, it } from 'vitest';
import { PANES } from '$lib/stores/layout.svelte';
import { GRAPH_MIN, GRAPH_WORDED, REFS_SHOWN, gitColumns } from './columns';

const AS_IT_COMES = { refs: null };
/** The refs as the tab gives them, `own` px wide in content `content` px wide. */
const auto = (own: number, content = own) => gitColumns(own, content, AS_IT_COMES).refs;

describe('the Git tab’s refs', () => {
  it('are as wide as the tab gives them while the user moved no edge', () => {
    // Not known yet: their own width.
    expect(auto(0, 0)).toBe(PANES.gitRefs.default);
    // Wide content, the commit pane closed: the graph has more than it needs, the refs their width.
    expect(auto(1184)).toBe(228);
    expect(auto(2240)).toBe(228);
    // Under 1100 of content, 200 whatever the tab's width.
    expect([auto(1000), auto(600, 1000), auto(1099)]).toEqual([200, 200, 200]);
  });

  it('give way to the graph’s words in wide content: 200 at 784, 228 from 812', () => {
    // 1440 with the right panel open beside the tab: 1184 of content, 392 of panel.
    const at1440 = gitColumns(784, 1184, AS_IT_COMES);
    expect([at1440.refs, at1440.refsAuto]).toEqual([200, 200]);
    expect(784 - at1440.refs - 8).toBe(GRAPH_WORDED);
    expect([790, 800, 811].map((own) => auto(own, 1184))).toEqual([206, 216, 227]);
    expect([812, 900, 1500].map((own) => auto(own, 1184))).toEqual([228, 228, 228]);
    // Never under 200 in wide content, though the graph then has less than its words.
    expect(auto(760, 1184)).toBe(200);
  });

  it('keep their width as the docked column opens and closes: only the graph widens', () => {
    // 1440: 1184 of content, the column 392 beside the tab, so the tab has 784 beside it.
    const open = gitColumns(784, 1184, AS_IT_COMES, 784);
    const closed = gitColumns(1184, 1184, AS_IT_COMES, 784);
    expect([open.refs, open.refsAuto, closed.refs, closed.refsAuto]).toEqual([200, 200, 200, 200]);
    // The room the closed column leaves goes to the graph; their edge may still go as far as ever.
    expect(closed.refsMax).toBe(PANES.gitRefs.max);
    // Wide content: as wide as they are either way.
    expect([2216, 1728].map((own) => gitColumns(own, 2216, AS_IT_COMES, 1728).refs)).toEqual([228, 228]);
    // 1200: 944 of content, 544 beside the column, where they leave the graph its least width open,
    // and as wide closed.
    expect([944, 544].map((own) => gitColumns(own, 944, AS_IT_COMES, 544).refs)).toEqual([176, 176]);
    // 1000: 744, 360 beside the column, where they are not shown open: closed, as wide as ever.
    expect(gitColumns(744, 744, AS_IT_COMES, 360).refs).toBe(200);
  });

  it('are hidden in a tab under 528, and keep the graph its least width above it', () => {
    // Their least width, the frame and the graph's least width.
    expect(REFS_SHOWN).toBe(PANES.gitRefs.min + 8 + GRAPH_MIN);
    expect(REFS_SHOWN).toBe(528);
    // Where 200 would leave the graph short, they take what it leaves, never under their least.
    expect(auto(540, 900)).toBe(540 - 8 - GRAPH_MIN);
    expect(auto(528, 900)).toBe(PANES.gitRefs.min);
  });

  it('are as the user left them, in their bounds and the room the graph leaves', () => {
    expect(gitColumns(1600, 1600, { refs: 300 }).refs).toBe(300);
    // A width the user left them at wins over what the tab would give them.
    expect(gitColumns(784, 1184, { refs: 300 }).refs).toBe(300);
    expect(gitColumns(1600, 1600, { refs: 9000 }).refs).toBe(PANES.gitRefs.max);
    expect(gitColumns(1600, 1600, { refs: 1 }).refs).toBe(PANES.gitRefs.min);
    // The graph keeps its room: a wide one gives way to it.
    expect(gitColumns(700, 1184, { refs: 400 }).refs).toBe(700 - 8 - GRAPH_MIN);
    // Not known yet: kept as left.
    expect(gitColumns(0, 0, { refs: 300 }).refs).toBe(300);
  });

  it('let their edge go as far as the graph does, and put their width back on a double click', () => {
    const c = gitColumns(800, 1184, AS_IT_COMES);
    expect(c.refsMax).toBe(800 - 8 - GRAPH_MIN);
    expect(gitColumns(2400, 2400, AS_IT_COMES).refsMax).toBe(PANES.gitRefs.max);
    expect(gitColumns(0, 0, AS_IT_COMES).refsMax).toBe(PANES.gitRefs.max);
    // Left wider than the graph leaves them, they stand at their edge's end.
    const short = gitColumns(600, 1184, { refs: 300 });
    expect([short.refs, short.refsMax]).toEqual([600 - 8 - GRAPH_MIN, 600 - 8 - GRAPH_MIN]);
    expect([c.refsAuto, gitColumns(784, 1184, AS_IT_COMES).refsAuto, auto(1300)]).toEqual([216, 200, 228]);
  });
});
