// The orientation cube's geometry: which faces a camera sees, where they lie, and the view each
// part of a face asks for.

import { describe, expect, it } from 'vitest';
import { cubeFaces, FACE_UNITS, zoneKey } from './viewCube';

/** The picture's point of a face's point (in its units), from its `matrix(...)`. */
function place(matrix: string, x: number, y: number): [number, number] {
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = (/matrix\(([^)]*)\)/.exec(matrix)?.[1] ?? '')
    .split(' ')
    .map(Number);
  return [a * x + c * y + e, b * x + d * y + f];
}

const ids = (theta: number, phi: number) =>
  cubeFaces(theta, phi, 76, 21)
    .map((f) => f.id)
    .toSorted();

describe('the view cube', () => {
  it('shows the faces the camera looks at', () => {
    expect(ids(0, Math.PI / 2), 'from the front').toEqual(['front']);
    expect(ids(Math.PI / 2, Math.PI / 2), 'from the right').toEqual(['right']);
    expect(ids(Math.PI, Math.PI / 2), 'from the back').toEqual(['back']);
    expect(ids(0, 0.001), 'from above').toEqual(['top']);
    expect(ids(Math.PI * 0.2, Math.PI * 0.38), 'Fit’s view').toEqual(['front', 'right', 'top']);
    expect(ids(-2.4, 2.2), 'from below at the back left').toEqual(['back', 'bottom', 'left']);
  });

  it('lays a face out as it is read from outside', () => {
    const [front] = cubeFaces(0, Math.PI / 2, 76, 21);
    expect(place(front.matrix, 0, 0)).toEqual([17, 17]);
    expect(place(front.matrix, FACE_UNITS, FACE_UNITS)).toEqual([59, 59]);
    // From above, the front is at the foot of the top face.
    const [top] = cubeFaces(0, 0.001, 76, 21);
    const [, footY] = place(top.matrix, 50, FACE_UNITS);
    const [, headY] = place(top.matrix, 50, 0);
    expect(footY).toBeGreaterThan(headY);
  });

  it('asks for a face’s view in its middle, an edge’s and a corner’s at its sides', () => {
    const faces = cubeFaces(Math.PI * 0.2, Math.PI * 0.38, 76, 21);
    const front = faces.find((f) => f.id === 'front');
    const top = faces.find((f) => f.id === 'top');
    const keys = (front?.zones ?? []).map((z) => z.key);
    expect(keys).toHaveLength(9);
    expect(keys[4], 'the middle').toBe('0,0,1');
    expect(keys[1], 'the top edge').toBe('0,1,1');
    expect(keys[2], 'the top right corner').toBe('1,1,1');
    expect(keys[3], 'the left edge').toBe('-1,0,1');
    // The edge between the top and the front is one part, seen on both faces.
    expect(top?.zones.some((z) => z.key === '0,1,1')).toBe(true);
    expect(zoneKey([1, 0, -1])).toBe('1,0,-1');
  });
});
