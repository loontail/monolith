/**
 * The sizes an icon is drawn at, px (sizes.test.ts holds every literal size to it). Even only: an
 * icon of an odd size centred in a row of even height stands on half a pixel and blurs.
 */
export const ICON_SIZES = [10, 12, 14, 16, 18, 20, 24, 32] as const;
export type IconSize = (typeof ICON_SIZES)[number];
