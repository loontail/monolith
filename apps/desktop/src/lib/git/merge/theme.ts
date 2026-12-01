// The merge tool's look in its three editors: A's hunks in the first lane's colour, B's in the
// second's, a bar at the left of each line that goes into the output; in the output each block in
// the colour of the side its lines came from, what was typed in the hover ground, a hole in the
// attention ground. The heads of the conflicts are the app's labels; a line's box is the check box's.

import { EditorView } from '@codemirror/view';

/** The bar of a line that is in the output, px. */
const BAR = 3;
const bar = (colour: string) => `inset ${BAR}px 0 0 ${colour}`;

export const mergeTheme = EditorView.theme({
  // ---- A and B ----
  '&.cm-mergeSide-a .cm-hunk': { backgroundColor: 'var(--lane-0-soft)' },
  '&.cm-mergeSide-b .cm-hunk': { backgroundColor: 'var(--lane-1-soft)' },
  '&.cm-mergeSide-a .cm-hunkPicked': { boxShadow: bar('var(--lane-0)') },
  '&.cm-mergeSide-b .cm-hunkPicked': { boxShadow: bar('var(--lane-1)') },
  // A head stays in sight after the numbers while a long line scrolls the text sideways.
  '.cm-hunkHead, .cm-mergeHead': {
    position: 'sticky',
    left: 'var(--merge-gutters, 0px)',
    width: 'max-content',
  },
  '.cm-hunkHead': { padding: '6px 0 2px', fontFamily: 'var(--font-sans)', fontSize: 'var(--fs-label)' },
  '.cm-pickGutter': { width: '24px' },
  '.cm-pickGutter .cm-gutterElement': {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
  },
  '.cm-pickBox': {
    display: 'grid',
    placeItems: 'center',
    // 15 px with its border, as the check box's.
    width: '12px',
    height: '12px',
    border: '1.5px solid var(--edge)',
    borderRadius: '3px',
    backgroundColor: 'var(--ground)',
    color: 'var(--on-primary)',
    opacity: '0',
  },
  '.cm-pickBox[data-shown]': { opacity: '1' },
  '.cm-pickBox[data-on]': { borderColor: 'var(--primary)', backgroundColor: 'var(--primary)' },
  '.cm-pickBox svg': {
    width: '10px',
    height: '10px',
    fill: 'none',
    stroke: 'currentcolor',
    strokeWidth: '2.5',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  },
  // ---- The output ----
  '.cm-mergeA': { backgroundColor: 'var(--lane-0-soft)', boxShadow: bar('var(--lane-0)') },
  '.cm-mergeB': { backgroundColor: 'var(--lane-1-soft)', boxShadow: bar('var(--lane-1)') },
  '.cm-mergeTyped': { backgroundColor: 'var(--hover)', boxShadow: bar('var(--fg-faint)') },
  '.cm-mergeHole': { backgroundColor: 'var(--attention-soft)', boxShadow: bar('var(--attention-fill)') },
  '.cm-mergeHoleText': {
    paddingLeft: '8px',
    color: 'var(--attention-text)',
    fontFamily: 'var(--font-sans)',
    fontSize: 'var(--fs-label)',
    pointerEvents: 'none',
    userSelect: 'none',
  },
  '.cm-mergeEmpty': {
    padding: '2px 0',
    color: 'var(--fg-muted)',
    fontFamily: 'var(--font-sans)',
    fontSize: 'var(--fs-label)',
    boxShadow: bar('var(--fg-faint)'),
    paddingLeft: '10px',
  },
  '.cm-mergeHead': {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    height: '26px',
    paddingTop: '4px',
    color: 'var(--fg-muted)',
    fontFamily: 'var(--font-sans)',
    fontSize: 'var(--fs-label)',
    userSelect: 'none',
  },
  '.cm-mergeHead [data-head-name]': { color: 'var(--fg)', fontWeight: '600' },
  '.cm-mergeHead[data-current] [data-head-name]': { color: 'var(--attention-text)' },
});
