// What a menu or a popover opened on a press hangs from: its trigger as it stands without the press's
// scale, undone about its middle on the layout's grid, and where it last stood once it is gone or not
// drawn.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { steadyAnchor } from './place';

describe('what a panel hangs from', () => {
  const ratio = window.devicePixelRatio;
  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: ratio });
    document.body.replaceChildren();
  });

  /** A trigger drawn at `box` under `scale` (its computed value), on a screen of `dpr`. */
  const trigger = (box: DOMRect, scale: string, dpr = 1.5) => {
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: dpr });
    const el = document.createElement('button');
    document.body.append(el);
    vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() => box);
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((of, pseudo) =>
      of === el ? ({ scale } as unknown as CSSStyleDeclaration) : real(of, pseudo),
    );
    return el;
  };

  it('is its box as drawn while nothing scales it', () => {
    const box = new DOMRect(100.5, 7, 30, 30);
    expect(steadyAnchor(trigger(box, 'none')).getBoundingClientRect()).toBe(box);
    expect(steadyAnchor(trigger(box, '1')).getBoundingClientRect()).toBe(box);
  });

  it('undoes the press about its middle, on the grid of a device pixel’s 64ths', () => {
    // A 30 px button at (100.5, 7), pressed to 0.96: drawn 28.8 px across from (101.1, 7.6), give or
    // take a float's error.
    const el = trigger(new DOMRect(101.1 + 1e-9, 7.6 - 1e-9, 28.8, 28.8), '0.96');
    const at = steadyAnchor(el).getBoundingClientRect();
    expect([at.x, at.y, at.width, at.height]).toEqual([100.5, 7, 30, 30]);
    // At 150 % the grid is 1/96 of a CSS px: a third of a px lands on it, not on a 64th.
    const third = trigger(new DOMRect(10 + 1 / 3 + 0.6, 0.6, 28.8, 28.8), '0.96');
    expect(steadyAnchor(third).getBoundingClientRect().x * 96).toBeCloseTo(Math.round((10 + 1 / 3) * 96), 9);
  });

  it('stands where it was last measured once its trigger is gone or not drawn', () => {
    const el = trigger(new DOMRect(40, 20, 30, 30), 'none');
    const anchor = steadyAnchor(el);
    expect(anchor.getBoundingClientRect().x).toBe(40);
    vi.spyOn(el, 'getClientRects').mockImplementation(() => [] as unknown as DOMRectList);
    vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, 0, 0));
    expect(anchor.getBoundingClientRect().x).toBe(40);
    el.remove();
    expect(anchor.getBoundingClientRect().x).toBe(40);
    expect(anchor.contextElement).toBe(el);
  });
});
