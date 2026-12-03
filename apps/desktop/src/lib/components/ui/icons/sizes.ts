/**
 * The sizes an icon is drawn at, px (sizes.test.ts holds every literal size to it). Even only: an
 * icon of an odd size centred in a row of even height stands on half a pixel and blurs. 16 in every
 * row of 28 px or more, in tabs, toolbars and controls; 14 inside a control of 24-26 and for a row's
 * trailing marks; 12 for chevrons in buttons and a pill's marks; 10 for the caption glyphs and the
 * check in a 16 px box; 20 and up for empty states and plates. 40 is the glyph on a plate of a page
 * that cannot show its file (viewers/CannotShow.svelte). Marks (an account's, a profile's) are not
 * icons and keep their own sizes.
 */
export const ICON_SIZES = [10, 12, 14, 16, 20, 24, 32, 40] as const;
export type IconSize = (typeof ICON_SIZES)[number];
