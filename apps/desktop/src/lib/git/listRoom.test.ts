// The room of the Changes pane's lists over the commit block: as high as what they hold where they
// fit; else the edge over the last one shares the room of the two beside it, as far as it trades
// rows between them, every list a head and whole rows.

import { describe, expect, it } from 'vitest';
import { PANES } from '$lib/stores/layout.svelte';
import { LEAST_ROWS, listRoom, shareOf, type RoomList } from './listRoom';

const ROW = 38;
/** A list's head and padding: 30 + 2 + 2 + 2 as a section draws them. */
const HEAD = 36;
const list = (rows: number, chrome = HEAD): RoomList => ({ chrome, rows });
const whole = (l: RoomList) => l.chrome + l.rows * ROW;
/** How many rows a list of `height` px shows. */
const rowsIn = (height: number, chrome = HEAD) => (height - chrome) / ROW;

describe('listRoom', () => {
  it('has nothing to share without lists', () => {
    expect(listRoom(500, [], null, ROW)).toEqual({ heights: [], edge: null });
  });

  it('gives each list what it holds where they all fit, and has no edge to move', () => {
    const lists = [list(3), list(1)];
    expect(listRoom(500, lists, null, ROW)).toEqual({ heights: lists.map(whole), edge: null });
    // Exactly as high as the room.
    expect(listRoom(whole(list(3)) + whole(list(1)), lists, 900, ROW).edge).toBeNull();
  });

  it('cuts one list to its head and the whole rows the room holds', () => {
    const plan = listRoom(500, [list(3000)], null, ROW);
    expect(plan.heights).toEqual([HEAD + 12 * ROW]);
    expect(plan.edge).toBeNull();
  });

  it('shows all of a short Staged under a long Not staged, the edge free to cut it down to two rows', () => {
    // The review's picture: 349 files not staged, 5 staged.
    const plan = listRoom(500, [list(349), list(5)], null, ROW);
    const [changes = 0, staged = 0] = plan.heights;
    expect(rowsIn(staged)).toBe(5);
    expect(rowsIn(changes)).toBe(6);
    expect(changes + staged).toBeLessThanOrEqual(500);
    // Up from here Staged has nothing more to show; down, it goes to its two rows.
    expect(plan.edge).toEqual({
      value: changes,
      min: changes,
      max: HEAD + 9 * ROW,
      initial: changes,
      room: 500,
    });
    const down = listRoom(500, [list(349), list(5)], 1000, ROW);
    expect(down.heights.map((h) => rowsIn(h))).toEqual([9, LEAST_ROWS]);
    expect(down.heights[0]).toBe(plan.edge?.max);
  });

  it('halves the room of two long lists until the edge is moved, and keeps it within their leasts', () => {
    const lists = [list(300), list(200)];
    // 400 px each: the one over the edge to the nearest row, the other the whole rows left.
    const even = listRoom(800, lists, null, ROW);
    expect(even.heights.map((h) => rowsIn(h))).toEqual([10, 9]);
    expect(even.edge).toMatchObject({ min: HEAD + 2 * ROW, max: HEAD + 17 * ROW });
    // A quarter: the share is of the two lists' room, rounded to the nearest row.
    const quarter = listRoom(800, lists, 250, ROW);
    expect(quarter.heights.map((h) => rowsIn(h))).toEqual([4, 15]);
    // Past either end it stops at the other's least.
    expect(listRoom(800, lists, 1, ROW).heights.map((h) => rowsIn(h))).toEqual([2, 17]);
    expect(listRoom(800, lists, 999, ROW).heights.map((h) => rowsIn(h))).toEqual([17, 2]);
  });

  it('shows all of a short Not staged over a long Staged, the edge free to cut it down to two rows', () => {
    const plan = listRoom(500, [list(4), list(300)], null, ROW);
    expect(plan.heights.map((h) => rowsIn(h))).toEqual([4, 7]);
    expect(plan.edge).toMatchObject({ value: HEAD + 4 * ROW, min: HEAD + 2 * ROW, max: HEAD + 4 * ROW });
  });

  it('has no edge where one list is down to all it has and the other takes the rest', () => {
    // One file over a long list: its one row is its least and all it holds.
    const plan = listRoom(500, [list(1), list(300)], null, ROW);
    expect(plan.heights.map((h) => rowsIn(h))).toEqual([1, 10]);
    expect(plan.edge).toBeNull();
  });

  it('keeps one row of each where the room is short for two, and a part of one where it is shorter', () => {
    // The narrowest window: about 200 px over the commit block.
    const narrow = listRoom(207, [list(349), list(5)], null, ROW);
    expect(narrow.heights.map((h) => rowsIn(h))).toEqual([2, 1]);
    expect(narrow.edge).toMatchObject({ min: HEAD + ROW, max: HEAD + 2 * ROW });
    // And a merge's banner over the lists: 4 px short of a row of each. The last one shows what
    // there is of its row rather than its head alone; the edge can give the row whole to it instead.
    const merge = listRoom(144, [list(5), list(1)], null, ROW);
    expect(merge.heights).toEqual([HEAD + ROW, 144 - HEAD - ROW]);
    expect(merge.edge).toMatchObject({ min: HEAD, max: HEAD + ROW });
    expect(listRoom(144, [list(5), list(1)], 1, ROW).heights).toEqual([HEAD, HEAD + ROW]);
    const tiny = listRoom(100, [list(349), list(5)], null, ROW);
    expect(tiny.heights).toEqual([HEAD, 100 - HEAD]);
    expect(tiny.edge).toBeNull();
    // Not even their heads: each its head, and the pane scrolls as a last resort.
    expect(listRoom(50, [list(349), list(5)], null, ROW).heights).toEqual([HEAD, HEAD]);
  });

  it('gives a list over the two what it holds, up to a third of the room or what the two leave', () => {
    // Few conflicts: all of them.
    const few = listRoom(800, [list(3), list(200), list(100)], null, ROW);
    expect(rowsIn(few.heights[0] ?? 0)).toBe(3);
    // Many: a third of the room, in whole rows; the edge shares the rest.
    const many = listRoom(800, [list(50), list(200), list(100)], null, ROW);
    expect(rowsIn(many.heights[0] ?? 0)).toBe(6);
    expect(many.edge?.room).toBe(800 - (many.heights[0] ?? 0));
    // Many over two short lists: what those leave.
    const short = listRoom(500, [list(20), list(1), list(1)], null, ROW);
    expect(short.heights.map((h) => rowsIn(h))).toEqual([8, 1, 1]);
    expect(short.edge).toBeNull();
  });

  it('makes every height a head and whole rows, never more than the room, the edge on its own grid', () => {
    const total = (all: readonly number[]) => all.reduce((a, b) => a + b, 0);
    for (const room of [60, 144, 180, 207, 333, 500, 641, 900, 1499])
      for (const rows of [
        [349, 5],
        [5, 349],
        [40, 40],
        [7, 3, 90],
        [2, 0, 9],
      ])
        for (const share of [null, 1, 120, 500, 777, 999]) {
          const lists = rows.map((n) => list(n, n === 9 ? 52 : HEAD));
          const plan = listRoom(room, lists, share, ROW);
          // Whole rows wherever the room has one row of each.
          const roomy = total(lists.map((l) => l.chrome + Math.min(l.rows, 1) * ROW)) <= room;
          plan.heights.forEach((height, i) => {
            const own = lists[i] as RoomList;
            if (roomy) expect(Number.isInteger(rowsIn(height, own.chrome))).toBe(true);
            expect(height).toBeGreaterThanOrEqual(own.chrome);
            expect(height).toBeLessThanOrEqual(whole(own));
          });
          if (total(lists.map((l) => l.chrome)) <= room)
            expect(total(plan.heights)).toBeLessThanOrEqual(room);
          const edge = plan.edge;
          if (edge) {
            const above = lists[lists.length - 2] as RoomList;
            for (const at of [edge.value, edge.min, edge.max, edge.initial])
              expect(Number.isInteger(rowsIn(at, above.chrome))).toBe(true);
            expect(edge.min).toBeLessThan(edge.max);
            expect(edge.value).toBeGreaterThanOrEqual(edge.min);
            expect(edge.value).toBeLessThanOrEqual(edge.max);
          }
        }
  });

  it('stands where the share kept of where it was left puts it again', () => {
    const lists = [list(300), list(200)];
    for (const rows of [2, 5, 11, 17]) {
      const height = HEAD + rows * ROW;
      expect(listRoom(800, lists, shareOf(height, 800), ROW).heights[0]).toBe(height);
    }
    expect(shareOf(100, 0)).toBe(PANES.changesSplit.default);
  });
});
