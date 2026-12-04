// How wide the Git tab's refs and its commit column are: as the user left them, else as the width of
// the content gives them. The graph between them keeps its least width: as the window narrows the
// refs give way first, then the column; an edge that is moved never pushes the other column. Pure.

import { PANES } from '$lib/stores/layout.svelte';

/** The graph's least width beside the two columns. */
export const GRAPH_MIN = 360;
/** Under this width of the content the refs are not shown (the toolbar's Branch stays). */
export const REFS_SHOWN = 860;
/**
 * The commit column as wide content gives it: a fifth of the content, never under the width it has
 * at 1440 nor over what a line of its text reads well at.
 */
const COLUMN_SHARE = 0.2;
const COLUMN_WIDEST = 480;

export interface GitColumns {
  refs: number;
  column: number;
  /** How far each edge may go now. */
  refsMax: number;
  columnMax: number;
  /** What a double click on an edge puts back: the width the content gives the column. */
  refsAuto: number;
  columnAuto: number;
}

/**
 * `content`: the width of the content column, 0 before it is known; `gap`: the frame between the
 * graph's island and the columns beside it that are islands of their own.
 */
export function gitColumns(
  content: number,
  wanted: { refs: number | null; column: number | null },
  gap = 0,
): GitColumns {
  const known = content > 0;
  const refsAuto = known && content < 1100 ? 200 : PANES.gitRefs.default;
  const columnAuto = !known
    ? PANES.gitColumn.default
    : content >= 1100
      ? Math.min(COLUMN_WIDEST, Math.max(PANES.gitColumn.default, Math.round(COLUMN_SHARE * content)))
      : content < 700
        ? 300
        : 320;
  const within = (n: number, { min, max }: { min: number; max: number }) => Math.min(max, Math.max(min, n));
  let refs = within(wanted.refs ?? refsAuto, PANES.gitRefs);
  let column = within(wanted.column ?? columnAuto, PANES.gitColumn);
  if (!known) {
    return { refs, column, refsMax: PANES.gitRefs.max, columnMax: PANES.gitColumn.max, refsAuto, columnAuto };
  }
  const shown = content >= REFS_SHOWN;
  const room = content - GRAPH_MIN - gap;
  if (shown) refs = Math.min(refs, Math.max(PANES.gitRefs.min, room - column));
  const beside = shown ? refs : 0;
  column = Math.min(column, Math.max(PANES.gitColumn.min, room - beside));
  return {
    refs,
    column,
    refsMax: Math.min(PANES.gitRefs.max, Math.max(refs, room - column)),
    columnMax: Math.min(PANES.gitColumn.max, Math.max(column, room - beside)),
    refsAuto,
    columnAuto,
  };
}
