import { describe, expect, it } from 'vitest';
import { moveTo, placeAt } from './order';

describe('the order of rows', () => {
  it('moves one row, and the others keep theirs', () => {
    const ids = ['a', 'b', 'c', 'd'];
    expect(moveTo(ids, 'a', 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveTo(ids, 'd', 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(moveTo(ids, 'b', 99)).toEqual(['a', 'c', 'd', 'b']);
    expect(moveTo(ids, 'b', -1)).toEqual(['b', 'a', 'c', 'd']);
    // Nothing moves: the same list.
    expect(moveTo(ids, 'c', 2)).toBe(ids);
    expect(moveTo(ids, 'a', -1)).toBe(ids);
    expect(moveTo(ids, 'gone', 1)).toBe(ids);
    expect(ids).toEqual(['a', 'b', 'c', 'd']);
  });

  it('is where the pointer is among the middles of the others', () => {
    const rows = [0, 50, 100, 150].map((top) => ({ top, height: 50 }));
    // Over its own row, and as far as the middle of the next, it stays.
    for (const y of [0, 30, 60, 74]) expect(placeAt(rows, 0, y), `${y}`).toBe(0);
    expect(placeAt(rows, 0, 76)).toBe(1);
    expect(placeAt(rows, 0, 126)).toBe(2);
    expect(placeAt(rows, 0, 900)).toBe(3);
    expect(placeAt(rows, 3, 130)).toBe(3);
    expect(placeAt(rows, 3, 124)).toBe(2);
    expect(placeAt(rows, 3, -900)).toBe(0);
  });
});
