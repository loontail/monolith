// Which way a gesture of the wheel goes over the graph's rows: down (the rows scroll) or sideways
// (the lanes do). A trackpad's swipe down goes a little sideways too, and its glide on after the
// fingers left: the way is decided once it has moved a few pixels, sideways only when it went
// clearly so, and it holds until the wheel rests. Shift makes any gesture sideways (a mouse's
// wheel). Pure.

/**
 * A gesture ends when the wheel rests this long, ms: a trackpad's events, its glide's too, come
 * every frame or so.
 */
export const GESTURE_REST_MS = 150;
/** How far a gesture moves before its way is decided, px: a trackpad's first events are tiny. */
export const GESTURE_DECIDE_PX = 4;
/** Sideways is this many times as far as down at least: a swipe at a slant is the rows'. */
const SIDEWAYS = 2;

export interface Gesture {
  /** Null while it has not moved far enough to tell. */
  readonly axis: 'x' | 'y' | null;
  /** When its last event came, ms. */
  readonly at: number;
  /** How far it went until its way was decided, px. */
  readonly dx: number;
  readonly dy: number;
}

type Wheel = Pick<WheelEvent, 'timeStamp' | 'deltaX' | 'deltaY' | 'shiftKey'>;

/** The gesture an event of the wheel belongs to, after `last`. */
export function gestureOf(last: Gesture | null, event: Wheel): Gesture {
  const { timeStamp: at, deltaX, deltaY, shiftKey } = event;
  const goesOn = last !== null && at - last.at <= GESTURE_REST_MS;
  if (goesOn && last.axis !== null) return { ...last, at };
  if (!goesOn && shiftKey) return { axis: 'x', at, dx: 0, dy: 0 };
  const dx = (goesOn ? last.dx : 0) + deltaX;
  const dy = (goesOn ? last.dy : 0) + deltaY;
  if (Math.abs(dx) + Math.abs(dy) < GESTURE_DECIDE_PX) return { axis: null, at, dx, dy };
  return { axis: Math.abs(dx) > SIDEWAYS * Math.abs(dy) ? 'x' : 'y', at, dx, dy };
}
