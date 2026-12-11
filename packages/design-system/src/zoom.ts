// The arithmetic of a zoomed picture in a box (MediaViewer): the scale that fits it, the zoom
// around a point, and a pan that never shows more than the picture's own edges.

export interface Size {
  w: number;
  h: number;
}

export interface Point {
  x: number;
  y: number;
}

/** The smallest and largest scale, and one step of the buttons and keys. */
export const ZOOM = { min: 0.02, max: 32, step: 1.25 } as const;

/** Px kept free around a fitted picture. */
export const FIT_MARGIN = 16;

export function clampScale(scale: number): number {
  if (!Number.isFinite(scale)) return 1;
  return Math.min(ZOOM.max, Math.max(ZOOM.min, scale));
}

/** The scale at which all of `picture` shows in `box`, never above its own size. */
export function fitScale(picture: Size, box: Size, margin = FIT_MARGIN): number {
  if (picture.w <= 0 || picture.h <= 0 || box.w <= 0 || box.h <= 0) return 1;
  const room = { w: Math.max(1, box.w - 2 * margin), h: Math.max(1, box.h - 2 * margin) };
  return clampScale(Math.min(1, room.w / picture.w, room.h / picture.h));
}

/**
 * The pan that keeps the picture over the box: centred on an axis where it is smaller than the box,
 * else no edge of it comes inside the box.
 */
export function clampPan(picture: Size, box: Size, scale: number, pan: Point): Point {
  const limit = (size: number, room: number, at: number) => {
    const over = (size * scale - room) / 2;
    return over <= 0 ? 0 : Math.min(over, Math.max(-over, at));
  };
  return { x: limit(picture.w, box.w, pan.x), y: limit(picture.h, box.h, pan.y) };
}

/** The picture's top left corner in the box: centred, then moved by the pan. */
export function placeOf(picture: Size, box: Size, scale: number, pan: Point): Point {
  return { x: (box.w - picture.w * scale) / 2 + pan.x, y: (box.h - picture.h * scale) / 2 + pan.y };
}

/**
 * The pan after the scale goes from `from` to `to`, so that the point of the picture under `at`
 * (a point of the box) stays under it; clamped as `clampPan` does.
 */
export function panAround(picture: Size, box: Size, from: number, to: number, pan: Point, at: Point): Point {
  const place = placeOf(picture, box, from, pan);
  const ix = (at.x - place.x) / from;
  const iy = (at.y - place.y) / from;
  const next = {
    x: at.x - ix * to - (box.w - picture.w * to) / 2,
    y: at.y - iy * to - (box.h - picture.h * to) / 2,
  };
  return clampPan(picture, box, to, next);
}

/** What one turn of the wheel does to the scale: a notch of a mouse is about one step. */
export function wheelFactor(deltaY: number, deltaMode = 0): number {
  // Lines and pages count as the pixels a browser would scroll for them.
  const px = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  return Math.pow(ZOOM.step, -Math.max(-4, Math.min(4, px / 100)));
}
