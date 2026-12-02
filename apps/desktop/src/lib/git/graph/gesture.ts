// Which way a gesture of the wheel goes over the graph's rows: down (the rows scroll) or sideways
// (the lanes do). A trackpad's swipe down goes a little sideways too, and its glide on after the
// fingers left: the way is the one its first moving event takes, and it holds until the wheel rests.
// Shift makes any gesture sideways (a mouse's wheel). Pure.

/**
 * A gesture ends when the wheel rests this long, ms: a trackpad's events, its glide's too, come
 * every frame or so.
 */
export const GESTURE_REST_MS = 150;

export interface Gesture {
  readonly axis: 'x' | 'y';
  /** When its last event came, ms. */
  readonly at: number;
}

type Wheel = Pick<WheelEvent, 'timeStamp' | 'deltaX' | 'deltaY' | 'shiftKey'>;

/** The gesture an event of the wheel belongs to, after `last`; null while none has moved yet. */
export function gestureOf(last: Gesture | null, event: Wheel): Gesture | null {
  const { timeStamp: at, deltaX, deltaY, shiftKey } = event;
  if (last && at - last.at <= GESTURE_REST_MS) return { axis: last.axis, at };
  if (deltaX === 0 && deltaY === 0) return null;
  return { axis: shiftKey || Math.abs(deltaX) > Math.abs(deltaY) ? 'x' : 'y', at };
}
