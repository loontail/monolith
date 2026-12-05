// A scroller in a section says where it has more than it shows: above while it is scrolled from its top,
// below while its end is out of sight, neither at an end it is at; it looks again as it scrolls.

import { afterEach, describe, expect, it } from 'vitest';
import { FADE, MORE_ABOVE, MORE_BELOW, moreOf, scrollFade } from './scrollFade';

/** A scroller `seen` px high over `whole` px of rows. */
function scroller(seen: number, whole: number): HTMLElement {
  const el = document.createElement('div');
  Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => seen });
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => whole });
  document.body.append(el);
  return el;
}
const flags = (el: HTMLElement) => [el.hasAttribute(MORE_ABOVE), el.hasAttribute(MORE_BELOW)];

afterEach(() => document.body.replaceChildren());

describe('the fades of a scroller', () => {
  it('has more above once scrolled from its top, more below until its end shows', () => {
    expect(moreOf(0, 271, 600)).toEqual({ above: false, below: true });
    expect(moreOf(150, 271, 600)).toEqual({ above: true, below: true });
    expect(moreOf(329, 271, 600)).toEqual({ above: true, below: false });
    // Less than a pixel short of its end is its end; rows that all fit have nothing past either.
    expect(moreOf(328.5, 271, 600)).toEqual({ above: true, below: false });
    expect(moreOf(0, 271, 200)).toEqual({ above: false, below: false });
  });

  it('marks its scroller as it scrolls, and takes its marks away when it goes', () => {
    const el = scroller(271, 600);
    const stop = scrollFade(el);
    expect(el.hasAttribute(FADE)).toBe(true);
    expect(flags(el)).toEqual([false, true]);
    Object.defineProperty(el, 'scrollTop', { configurable: true, get: () => 150 });
    el.dispatchEvent(new Event('scroll'));
    expect(flags(el)).toEqual([true, true]);
    Object.defineProperty(el, 'scrollTop', { configurable: true, get: () => 329 });
    el.dispatchEvent(new Event('scroll'));
    expect(flags(el)).toEqual([true, false]);
    if (typeof stop === 'function') stop();
    expect([el.hasAttribute(FADE), ...flags(el)]).toEqual([false, false, false]);
  });
});
