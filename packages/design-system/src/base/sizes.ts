// What JavaScript needs of the app's sizes, px: the same numbers as src/styles/tokens.css (`--space-*`,
// `--w-*`) and theme.css's radii, which `sizes.test.ts` compares with these. A list's heights, where
// a panel stands and how round it is, the islands' gap: nothing else writes one of these numbers.

/** A list's row of one line (`h-row`, `min-h-row`): the side bar's, a menu's, a pick list's. */
export const ROW = 30;
/** A row of two lines: a name over what it says more (`min-h-row-2`). */
export const ROW_2 = 48;
/** The words over a group of rows (`h-row-label`). */
export const ROW_LABEL = 22;
/** Between a row and the row before it (`mt-rows`, `gap-rows`). */
export const ROW_GAP = 2;
/** Over a group after another (`mt-groups`, `gap-groups`). */
export const GROUP_GAP = 12;
/** How far a list stands in from its container's edges (`p-inset`). */
export const INSET = 8;
/** Between two islands, and what keeps a menu or a popover off the window's edge (`m-frame-gap`). */
export const FRAME_GAP = 8;
/** The corner of a menu's, a popover's and a pick list's panel (`rounded-lg`). */
export const PANEL_RADIUS = 14;
/** A popover's widths (`w-pop-sm`, `w-pop-md`, `w-pop-lg`). */
export const POP_WIDTH = { sm: 240, md: 300, lg: 340 } as const;
/** The tile of a sign in the mark editor (`size-sign`): its grid counts rows of them. */
export const SIGN = 38;
