// Concentric corners (scripts/lib/corners.mjs): what stands within reach of a rounded box's corner, as
// far from both its edges, takes the box's radius less that inset, never under the scale's least.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cornerProblems, LEAST_RADIUS, TOLERANCE } from './lib/corners.mjs';

/** One corner as `readCorners` gives it. */
const corner = (x, y, radius, outer, more = {}) => ({
  el: 'button "Find"',
  corner: 'top right',
  box: 'div[data-island]',
  x,
  y,
  radius: [radius, radius],
  outer: [outer, outer],
  ...more,
});

describe('a corner within reach of its box’s', () => {
  it('is on when its radius is the box’s less its inset', () => {
    // The reference picture: 24 outside, 10 of padding, 14 inside.
    assert.deepEqual(cornerProblems([corner(10, 10, 14, 24)]), []);
    // A head's control 6 px into an island of 14; the side bar's row 8 px into its pane.
    assert.deepEqual(cornerProblems([corner(6, 6, 8, 14), corner(8, 8, 6, 14)]), []);
    // What shares the box's edge shares its radius.
    assert.deepEqual(cornerProblems([corner(0, 0, 14, 14)]), []);
  });

  it('is off when it is as round as the box, or squarer than it should be', () => {
    // The side bar's switcher as it was: 14 round, 8 px into 14.
    assert.deepEqual(cornerProblems([corner(8, 8, 14, 14, { el: 'button "atlas"', corner: 'top left' })]), [
      'button "atlas" in div[data-island], top left: 14 round, 8 px into 14: 6',
    ]);
    // Git's filter as it was: 6 round, 6 px into 14.
    assert.deepEqual(cornerProblems([corner(6, 6, 6, 14)]), [
      'button "Find" in div[data-island], top right: 6 round, 6 px into 14: 8',
    ]);
  });

  it('allows a pixel either way: a box is not laid out on whole pixels', () => {
    assert.equal(TOLERANCE, 1);
    assert.deepEqual(cornerProblems([corner(6.4, 5.6, 7.2, 14), corner(6, 7, 8, 14)]), []);
    assert.equal(cornerProblems([corner(6, 6, 9.5, 14)]).length, 1);
  });

  it('is never squarer than the scale’s least, whatever the inset', () => {
    assert.equal(LEAST_RADIUS, 3);
    // A tab's close mark 6 px into its 8: 2, so 3.
    assert.deepEqual(cornerProblems([corner(6, 6, 3, 8)]), []);
    assert.deepEqual(cornerProblems([corner(6, 6, 0, 8)]), [
      'button "Find" in div[data-island], top right: 0 round, 6 px into 8: 3',
    ]);
    assert.deepEqual(cornerProblems([corner(6, 6, 2, 8)], { least: 2 }), []);
  });

  it('stands as far from both edges of the corner', () => {
    assert.deepEqual(cornerProblems([corner(4, 2, 4, 6, { el: 'kbd', box: 'button[data-key-recorder]' })]), [
      'kbd in button[data-key-recorder], top right: 4 px from its side, 2 from its top or foot',
    ]);
  });

  it('says each element once, with every corner of it that is off', () => {
    const left = corner(8, 8, 14, 14, { el: 'button "atlas"', corner: 'top left' });
    const right = { ...left, corner: 'top right' };
    assert.deepEqual(cornerProblems([left, right]), [
      'button "atlas" in div[data-island], top left, top right: 14 round, 8 px into 14: 6',
    ]);
  });

  it('reads radii that are not circles', () => {
    assert.deepEqual(cornerProblems([{ ...corner(4, 4, 6, 10), radius: [6, 6], outer: [10, 10] }]), []);
    assert.deepEqual(cornerProblems([{ ...corner(4, 4, 6, 10), radius: [6, 2], outer: [10, 10] }]), [
      'button "Find" in div[data-island], top right: 6/2 round, 4 px into 10: 6',
    ]);
  });
});
