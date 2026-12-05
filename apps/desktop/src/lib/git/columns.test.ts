import { describe, expect, it } from 'vitest';
import { PANES } from '$lib/stores/layout.svelte';
import { GRAPH_MIN, gitColumns } from './columns';

const AS_IT_COMES = { refs: null, column: null };

describe('the Git tab’s columns', () => {
  it('as the content gives them while the user moved no edge', () => {
    const at = (width: number) => {
      const c = gitColumns(width, AS_IT_COMES);
      return [c.refs, c.column];
    };
    expect(at(0)).toEqual([228, 364]);
    expect(at(1168)).toEqual([228, 364]);
    expect(at(1000)).toEqual([200, 320]);
    // Under 860 the refs are hidden and leave their room to the graph.
    expect(at(800)).toEqual([200, 320]);
    expect(at(690)).toEqual([200, 300]);
    // The graph keeps its least width.
    expect(at(650)).toEqual([200, 650 - GRAPH_MIN]);
  });

  it('gives the commit column a fifth of wide content, from its width at 1440 up to 480', () => {
    const auto = (width: number) => gitColumns(width, AS_IT_COMES).columnAuto;
    expect([1100, 1440, 1820].map(auto)).toEqual([364, 364, 364]);
    expect(auto(1900)).toBe(380);
    // A 2480 window's content.
    expect(auto(2240)).toBe(448);
    expect(gitColumns(2240, AS_IT_COMES).column).toBe(448);
    expect([2400, 3840].map(auto)).toEqual([480, 480]);
    // Under 1100 as before.
    expect([1099, 700, 699].map(auto)).toEqual([320, 320, 300]);
  });

  it('as the user left them, in their bounds', () => {
    const c = gitColumns(1600, { refs: 300, column: 9000 });
    expect([c.refs, c.column]).toEqual([300, PANES.gitColumn.max]);
    expect(gitColumns(1600, { refs: 1, column: 1 })).toMatchObject({
      refs: PANES.gitRefs.min,
      column: PANES.gitColumn.min,
    });
  });

  it('the graph keeps its room: the refs give way first, then the column', () => {
    const room = 1168 - GRAPH_MIN;
    const some = gitColumns(1168, { refs: 400, column: 600 });
    expect([some.refs, some.column]).toEqual([room - 600, 600]);
    const c = gitColumns(1168, { refs: 400, column: 700 });
    expect([c.refs, c.column]).toEqual([PANES.gitRefs.min, room - PANES.gitRefs.min]);
    const narrow = gitColumns(700, { refs: 400, column: 600 });
    // The refs are hidden: the column takes what the graph leaves.
    expect(narrow.column).toBe(700 - GRAPH_MIN);
    // Never under its least width, whatever the graph has then.
    expect(gitColumns(500, { refs: null, column: 600 }).column).toBe(PANES.gitColumn.min);
  });

  it('an edge goes as far as the graph and the other column let it', () => {
    const c = gitColumns(1168, AS_IT_COMES);
    expect(c.refsMax).toBe(1168 - GRAPH_MIN - 364);
    expect(c.columnMax).toBe(1168 - GRAPH_MIN - 228);
    // Moved to its end, the other column stays as it was.
    const moved = gitColumns(1168, { refs: null, column: c.columnMax });
    expect(moved.refs).toBe(228);
    expect(gitColumns(2400, AS_IT_COMES)).toMatchObject({
      refsMax: PANES.gitRefs.max,
      columnMax: PANES.gitColumn.max,
    });
    // What a double click puts back.
    expect([c.refsAuto, c.columnAuto]).toEqual([228, 364]);
  });

  it('the frame between the graph and the column as an island of its own leaves the graph its room', () => {
    const c = gitColumns(1168, AS_IT_COMES, 8);
    expect([c.refs, c.column]).toEqual([228, 364]);
    expect(c.columnMax).toBe(1168 - GRAPH_MIN - 228 - 8);
    expect(c.refsMax).toBe(1168 - GRAPH_MIN - 364 - 8);
    // Short of room, the column gives the gap back first.
    expect(gitColumns(700, { refs: null, column: 600 }, 8).column).toBe(700 - GRAPH_MIN - 8);
  });
});
