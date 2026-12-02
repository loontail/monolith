import { describe, expect, it } from 'vitest';
import { GESTURE_REST_MS, gestureOf, type Gesture } from './gesture';

/** The gestures of events `[at, dx, dy, shift?]`, one after the other. */
function axes(events: readonly (readonly [number, number, number, boolean?])[]): (string | null)[] {
  let last: Gesture | null = null;
  return events.map(([timeStamp, deltaX, deltaY, shiftKey = false]) => {
    last = gestureOf(last, { timeStamp, deltaX, deltaY, shiftKey });
    return last.axis;
  });
}

describe('a gesture of the wheel', () => {
  it('keeps the way it first went until the wheel rests', () => {
    // A trackpad's swipe down that drifts sideways, its glide too: down all the way.
    expect(
      axes([
        [0, 1, 12],
        [16, 6, 2],
        [32, 9, 0],
        [48, 4, 1],
      ]),
    ).toEqual(['y', 'y', 'y', 'y']);
    // One that starts sideways stays sideways, however it goes on.
    expect(
      axes([
        [0, 8, 3],
        [16, 1, 14],
      ]),
    ).toEqual(['x', 'x']);
    // After a rest, the next one decides again.
    expect(
      axes([
        [0, 0, 10],
        [10 + GESTURE_REST_MS, 10, 0],
      ]),
    ).toEqual(['y', 'x']);
  });

  it('is sideways only when it went clearly so, once it went a few pixels', () => {
    // At a slant: the rows'.
    expect(axes([[0, 6, 4]])).toEqual(['y']);
    // A trackpad's tiny first events tell nothing; the way is what they come to.
    expect(
      axes([
        [0, 1, 0],
        [16, 1, 0],
        [32, 1, 8],
      ]),
    ).toEqual([null, null, 'y']);
    expect(
      axes([
        [0, 0, 0],
        [16, 5, 1],
      ]),
    ).toEqual([null, 'x']);
  });

  it('is sideways with Shift', () => {
    expect(axes([[0, 0, 40, true]])).toEqual(['x']);
  });
});
