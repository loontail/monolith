// How the lists of a checkout's changes (Conflicts, Not staged, Staged) share the room over the
// commit block, which stays at the pane's foot: each list scrolls on its own, the pane never does.
// Where they all fit, each is as high as what it holds. Where they do not, an edge stands over the
// last one: the list over it takes its share of the room the two have (where the user moved the edge
// to, else half), and one that has less to show than its part gives the rest to the other. Neither
// goes under its head and two rows (one, or none, where the room is too short for that). The edge
// moves only where it trades rows between the two: from where the last list shows all of its rows to
// where the one over it does, or the last one is down to its least. A list over those two (Conflicts,
// while both others are there) takes what it holds, up to a third of the room or what the two under
// it leave. Every height is a head and whole rows: a list that scrolls never shows the top of a row
// at its foot, unless the room is too short for one row of each (the narrowest window under a merge's
// banner), where a list shows what there is of its first row rather than its head alone. Pure.

import { PANES } from '$lib/stores/layout.svelte';

/** A list: what it has besides its rows (its head, its padding, the line of files not listed), px. */
export interface RoomList {
  chrome: number;
  rows: number;
}

/** The edge over the last list, in px of the height of the list over it. */
export interface RoomEdge {
  value: number;
  min: number;
  max: number;
  /** Where it stands until it is moved, and after a double click. */
  initial: number;
  /** The room of the two lists beside it: what a share of theirs is taken of. */
  room: number;
}

export interface RoomPlan {
  /** Each list's height, px, in their order. */
  heights: number[];
  /** Null where it has nothing to trade: fewer than two lists, all of them whole, too little room. */
  edge: RoomEdge | null;
}

/** The rows a list keeps in sight while the room has them for every list. */
export const LEAST_ROWS = 2;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const sum = (all: readonly number[]) => all.reduce((a, b) => a + b, 0);

/**
 * The heights of `lists` in `room` px (the space between them taken off), each `row` px a row;
 * `share`: where the user left the edge over the last one, per mille of the room of the two beside
 * it (`PANES.changesSplit`), null: never moved.
 */
export function listRoom(
  room: number,
  lists: readonly RoomList[],
  share: number | null,
  row: number,
): RoomPlan {
  const want = (l: RoomList) => l.chrome + l.rows * row;
  const least = (l: RoomList, rows: number) => l.chrome + Math.min(l.rows, rows) * row;
  /**
   * As much of a list as `space` holds: its head and whole rows, all of them at most; where not even
   * one row fits whole, what there is of its first one rather than its head alone.
   */
  const fit = (l: RoomList, space: number) => {
    const rows = clamp(Math.floor((space - l.chrome) / row), 0, l.rows);
    return rows === 0 ? clamp(space, l.chrome, want(l)) : l.chrome + rows * row;
  };

  if (lists.length === 0 || sum(lists.map(want)) <= room) return { heights: lists.map(want), edge: null };
  let keep = LEAST_ROWS;
  while (keep > 0 && sum(lists.map((l) => least(l, keep))) > room) keep -= 1;
  const mins = lists.map((l) => least(l, keep));
  const [only] = lists;
  if (lists.length === 1 && only)
    return { heights: [Math.max(least(only, keep), fit(only, room))], edge: null };

  const heights: number[] = [];
  const last = lists.length - 1;
  let left = room;
  // Over the two: what it holds, up to a third of the room or what those under it leave, their
  // least kept.
  for (let i = 0; i < last - 1; i++) {
    const list = lists[i] as RoomList;
    const under = lists.slice(i + 1);
    const most = Math.min(Math.max(room / 3, left - sum(under.map(want))), left - sum(mins.slice(i + 1)));
    const height = Math.max(mins[i] as number, fit(list, most));
    heights.push(height);
    left -= height;
  }

  const a = lists[last - 1] as RoomList;
  const b = lists[last] as RoomList;
  const minB = mins[last] as number;
  if (want(a) + want(b) <= left) return { heights: [...heights, want(a), want(b)], edge: null };
  // From where the last one shows all of its rows, to where the one over it does or the last one is
  // down to its least.
  const lo = Math.max(Math.min(a.rows, keep), Math.floor((left - want(b) - a.chrome) / row));
  const hi = Math.max(lo, Math.min(a.rows, Math.floor((left - minB - a.chrome) / row)));
  const at = (perMille: number) =>
    a.chrome + clamp(Math.round(((perMille / 1000) * left - a.chrome) / row), lo, hi) * row;
  const value = at(share ?? PANES.changesSplit.default);
  heights.push(value, Math.max(minB, fit(b, left - value)));
  return {
    heights,
    edge:
      lo < hi
        ? {
            value,
            min: a.chrome + lo * row,
            max: a.chrome + hi * row,
            initial: at(PANES.changesSplit.default),
            room: left,
          }
        : null,
  };
}

/** The share of `room` a list over the edge `height` px high takes, per mille, as the layout keeps it. */
export const shareOf = (height: number, room: number): number =>
  room > 0 ? Math.round((height / room) * 1000) : PANES.changesSplit.default;
