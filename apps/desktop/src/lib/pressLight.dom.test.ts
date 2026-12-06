// What a press does to the page: what it holds and when it lets go, the light's place and the
// stretch written on the element held, never past what clips it nor halfway to the control beside
// it (found in a few looks in a long list), nothing under forced colours (no glass), nothing
// stretched with less motion, nothing for what is pressed inside a plate.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { followPress, HELD_ATTRIBUTE, HELD_OFF_ATTRIBUTE } from './pressLight';

/** A media feature that does not change. */
const feature = (matches: boolean) =>
  ({ matches, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList;

/** Puts `el` at a box on the screen; with `inner` its inside (what it clips) is that box. */
function place(el: Element, left: number, top: number, width: number, height: number): void {
  el.getBoundingClientRect = () => DOMRect.fromRect({ x: left, y: top, width, height });
  Object.defineProperty(el, 'clientWidth', { value: width, configurable: true });
  Object.defineProperty(el, 'clientHeight', { value: height, configurable: true });
}

const pointer = (type: string, x: number, y: number, init: PointerEventInit = {}) =>
  new PointerEvent(type, {
    bubbles: true,
    button: 0,
    buttons: type === 'pointerup' ? 0 : 1,
    isPrimary: true,
    clientX: x,
    clientY: y,
    ...init,
  });

/** Where the transform on `el` puts its box's left, top, right and bottom edges. */
function edges(el: HTMLElement, box: { left: number; top: number; width: number; height: number }) {
  const [tx, ty, sx, sy] = (el.style.transform.match(/-?[\d.]+/g) ?? []).map(Number) as [
    number,
    number,
    number,
    number,
  ];
  // The origin as `measure` reads it: none in this DOM, so the box's corner.
  return {
    left: box.left + tx,
    top: box.top + ty,
    right: box.left + sx * box.width + tx,
    bottom: box.top + sy * box.height + ty,
  };
}

describe('a press', () => {
  const root = () => document.documentElement;
  let frames: FrameRequestCallback[];
  let now: number;
  let stop: (() => void) | null;
  let list: HTMLElement;
  let row: HTMLButtonElement;

  /** Runs the frames asked for, `ms` apart, until none is asked or `ms * count` passed. */
  function play(ms: number, count: number): void {
    for (let i = 0; i < count && frames.length > 0; i++) {
      now += ms;
      const due = frames.splice(0);
      for (const frame of due) frame(now);
    }
  }

  beforeEach(() => {
    frames = [];
    now = 1000;
    stop = null;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) => frames.push(frame));
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    root().setAttribute('data-glass', '');
    document.body.innerHTML = `
      <div data-list style="overflow-x: auto; overflow-y: auto">
        <button class="row-press" data-row>Clamp terminal resize<button class="glass-ghost" data-inner>…</button></button>
      </div>`;
    list = document.querySelector('[data-list]') as HTMLElement;
    row = document.querySelector('[data-row]') as HTMLButtonElement;
    place(list, 8, 100, 232, 400);
    place(row, 8, 200, 232, 30);
  });

  afterEach(() => {
    stop?.();
    root().removeAttribute('data-glass');
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  const follow = (less = false) => {
    stop = followPress(root(), () => feature(less));
  };

  it('holds what it presses, lights it where the pointer is and stretches it, then lets it go', () => {
    follow();
    row.dispatchEvent(pointer('pointerdown', 68, 215));
    expect(row.hasAttribute(HELD_ATTRIBUTE)).toBe(true);
    expect(row.style.getPropertyValue('--press-x')).toBe('60.0px');
    expect(row.style.getPropertyValue('--press-y')).toBe('15.0px');
    play(16, 30);
    expect(row.style.transform).toMatch(/^translate\(.*\) scale\(.*\)$/u);
    // It grows while held: taller than it was, and no wider than its list lets it be.
    const held = edges(row, { left: 8, top: 200, width: 232, height: 30 });
    expect(held.bottom - held.top).toBeGreaterThan(30.5);
    expect(held.left).toBeGreaterThanOrEqual(8 - 0.01);
    expect(held.right).toBeLessThanOrEqual(240 + 0.01);

    // The light follows the pointer.
    window.dispatchEvent(pointer('pointermove', 128, 222));
    play(16, 40);
    expect(Number.parseFloat(row.style.getPropertyValue('--press-x'))).toBeCloseTo(120, 0);

    window.dispatchEvent(pointer('pointerup', 128, 222));
    // Still held while what it chose comes and it springs back.
    play(16, 5);
    expect(row.hasAttribute(HELD_ATTRIBUTE)).toBe(true);
    play(16, 200);
    expect(row.hasAttribute(HELD_ATTRIBUTE)).toBe(false);
    expect(row.style.transform).toBe('');
    expect(row.style.getPropertyValue('--press-x')).toBe('');
    expect(frames).toHaveLength(0);
  });

  it('reaches toward the pointer dragged past its edge, never past the list that clips it', () => {
    follow();
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    window.dispatchEvent(pointer('pointermove', 120, 260));
    play(16, 60);
    const below = edges(row, { left: 8, top: 200, width: 232, height: 30 });
    expect(below.bottom).toBeGreaterThan(232);
    expect(below.top).toBeGreaterThan(199);
    // Its sides stay inside the list.
    expect(below.left).toBeGreaterThanOrEqual(8 - 0.01);
    expect(below.right).toBeLessThanOrEqual(240 + 0.01);
    // The list's foot is right under the row: no room there, the row stays inside.
    place(list, 8, 100, 232, 130);
    window.dispatchEvent(pointer('pointerup', 120, 260));
    play(16, 200);
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    window.dispatchEvent(pointer('pointermove', 120, 260));
    play(16, 60);
    expect(edges(row, { left: 8, top: 200, width: 232, height: 30 }).bottom).toBeLessThanOrEqual(230.01);
  });

  it('pulled along its strip, stretches a tab no further than halfway to the next one', () => {
    follow();
    document.body.innerHTML = `
      <div data-strip>
        <div class="tab" data-tab-id="head" role="tab">New chat</div>
        <div data-docs style="overflow: hidden">
          <div class="tab" data-tab-id="a" role="tab">.editorconfig</div><div class="tab" data-tab-id="b" role="tab">README.md</div>
        </div>
      </div>`;
    const $ = (selector: string) => document.querySelector(selector) as HTMLElement;
    const head = $('[data-tab-id="head"]');
    place($('[data-strip]'), 256, 0, 600, 44);
    place(head, 256, 6, 204, 32);
    place($('[data-docs]'), 460, 6, 300, 32);
    place($('[data-tab-id="a"]'), 462, 6, 100, 32);
    place($('[data-tab-id="b"]'), 564, 6, 100, 32);
    const box = { left: 256, top: 6, width: 204, height: 32 };
    head.dispatchEvent(pointer('pointerdown', 358, 22));
    window.dispatchEvent(pointer('pointermove', 500, 22));
    play(16, 60);
    const right = edges(head, box);
    // 2 px from the next tab: 1 px out at most, however far it is pulled.
    expect(right.right).toBeGreaterThan(460.5);
    expect(right.right).toBeLessThanOrEqual(461.01);
    // The light follows the pointer past its edge.
    expect(Number.parseFloat(head.style.getPropertyValue('--press-x'))).toBeGreaterThan(204);
    // Nothing beside it to its left: it reaches out there.
    window.dispatchEvent(pointer('pointermove', 216, 22));
    play(16, 60);
    expect(edges(head, box).left).toBeLessThan(256 - 4);
  });

  it('does not grow toward a row it touches (rows flush in a list), and grows along it', () => {
    follow();
    list.innerHTML = [1, 2, 3]
      .map((n) => `<button class="row-press" data-n="${n}">Row ${n}</button>`)
      .join('');
    const rows = [...list.querySelectorAll<HTMLElement>('[data-n]')];
    place(list, 0, 100, 248, 400);
    rows.forEach((r, i) => place(r, 8, 200 + 28 * i, 232, 28));
    const middle = rows[1] as HTMLElement;
    const box = { left: 8, top: 228, width: 232, height: 28 };
    middle.dispatchEvent(pointer('pointerdown', 124, 242));
    for (const y of [242 + 40, 242 - 40]) {
      window.dispatchEvent(pointer('pointermove', 124, y));
      play(16, 60);
      const now = edges(middle, box);
      expect(now.top).toBeGreaterThanOrEqual(228 - 0.01);
      expect(now.bottom).toBeLessThanOrEqual(256 + 0.01);
      expect(now.left).toBeLessThan(8 - 0.5);
      expect(now.right).toBeGreaterThan(240 + 0.5);
    }
  });

  it('keeps clear of the buttons beside it in a box of nothing (`display: contents`)', () => {
    follow();
    document.body.innerHTML = `
      <div data-head>
        <button class="glass-ghost" data-fetch>Fetch</button>
        <div style="display: contents"><button class="glass-ghost" data-pull>Pull</button><button class="glass-ghost" data-push>Push</button></div>
      </div>`;
    const $ = (selector: string) => document.querySelector(selector) as HTMLElement;
    const pull = $('[data-pull]');
    place($('[data-head]'), 400, 40, 400, 52);
    place($('[data-fetch]'), 470, 50, 32, 32);
    place(pull, 504, 50, 62, 32);
    place($('[data-push]'), 570, 50, 94, 32);
    const box = { left: 504, top: 50, width: 62, height: 32 };
    pull.dispatchEvent(pointer('pointerdown', 535, 66));
    window.dispatchEvent(pointer('pointermove', 600, 66));
    play(16, 60);
    expect(edges(pull, box).right).toBeLessThanOrEqual(568.01);
    window.dispatchEvent(pointer('pointermove', 470, 66));
    play(16, 60);
    expect(edges(pull, box).left).toBeGreaterThanOrEqual(503 - 0.01);
  });

  it('looks at the rows next to it in a long list, not at all of them', () => {
    follow();
    list.innerHTML = Array.from(
      { length: 400 },
      (_, n) => `<div class="row-press" data-n="${n}">Row ${n}</div>`,
    ).join('');
    place(list, 0, 100, 248, 28 * 400);
    let looked = 0;
    list.querySelectorAll<HTMLElement>('[data-n]').forEach((r, i) => {
      const at = DOMRect.fromRect({ x: 8, y: 100 + 28 * i, width: 232, height: 28 });
      r.getBoundingClientRect = () => {
        looked++;
        return at;
      };
    });
    const middle = list.querySelector('[data-n="200"]') as HTMLElement;
    middle.dispatchEvent(pointer('pointerdown', 124, 100 + 28 * 200 + 14));
    expect(middle.hasAttribute(HELD_ATTRIBUTE)).toBe(true);
    expect(looked).toBeLessThan(10);
    window.dispatchEvent(pointer('pointermove', 124, 100 + 28 * 201 + 20));
    play(16, 60);
    expect(
      edges(middle, { left: 8, top: 100 + 28 * 200, width: 232, height: 28 }).bottom,
    ).toBeLessThanOrEqual(100 + 28 * 201 + 0.01);
  });

  it('lets the light go out past the cancel distance, and comes back within it', () => {
    follow();
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    window.dispatchEvent(pointer('pointermove', 120, 230 + 57));
    expect(row.hasAttribute(HELD_OFF_ATTRIBUTE)).toBe(true);
    play(16, 60);
    expect(edges(row, { left: 8, top: 200, width: 232, height: 30 }).bottom).toBeCloseTo(230, 1);
    window.dispatchEvent(pointer('pointermove', 120, 230 + 20));
    expect(row.hasAttribute(HELD_OFF_ATTRIBUTE)).toBe(false);
    window.dispatchEvent(pointer('pointerup', 120, 250));
    expect(row.hasAttribute(HELD_OFF_ATTRIBUTE)).toBe(false);
  });

  it('holds a glass button pressed inside a row, not the row', () => {
    follow();
    const inner = document.querySelector('[data-inner]') as HTMLButtonElement;
    place(inner, 200, 205, 20, 20);
    inner.dispatchEvent(pointer('pointerdown', 210, 215));
    expect(inner.hasAttribute(HELD_ATTRIBUTE)).toBe(true);
    expect(row.hasAttribute(HELD_ATTRIBUTE)).toBe(false);
  });

  it('holds nothing pressed inside a plate that is no plate of its own (a tab’s close mark)', () => {
    follow();
    document.body.innerHTML = `<div class="tab" data-tab-id="t" role="tab">Notes<span data-press data-close>×</span></div>`;
    const close = document.querySelector('[data-close]') as HTMLElement;
    close.dispatchEvent(pointer('pointerdown', 10, 10));
    expect(document.querySelector(`[${HELD_ATTRIBUTE}]`)).toBeNull();
  });

  it('holds nothing that is off, nor what another button than the first presses', () => {
    follow();
    row.setAttribute('aria-disabled', 'true');
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    expect(row.hasAttribute(HELD_ATTRIBUTE)).toBe(false);
    row.removeAttribute('aria-disabled');
    row.dispatchEvent(pointer('pointerdown', 120, 215, { button: 2 }));
    expect(row.hasAttribute(HELD_ATTRIBUTE)).toBe(false);
  });

  it('does nothing where no glass is drawn (forced colours)', () => {
    root().removeAttribute('data-glass');
    follow();
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    expect(row.hasAttribute(HELD_ATTRIBUTE)).toBe(false);
    expect(row.style.cssText).toBe('');
  });

  it('with less motion lights where the pointer is and stretches nothing', () => {
    follow(true);
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    window.dispatchEvent(pointer('pointermove', 160, 260));
    play(16, 40);
    expect(row.hasAttribute(HELD_ATTRIBUTE)).toBe(true);
    expect(row.style.transform).toBe('');
    expect(Number.parseFloat(row.style.getPropertyValue('--press-x'))).toBeCloseTo(152, 0);
  });

  it('lets a tab go once it is dragged', () => {
    follow();
    document.body.innerHTML = `<div class="tab" data-tab-id="t" role="tab">Notes</div>`;
    const tab = document.querySelector('.tab') as HTMLElement;
    place(tab, 300, 6, 120, 32);
    tab.dispatchEvent(pointer('pointerdown', 330, 22));
    play(16, 10);
    tab.setAttribute('data-dragging', '');
    window.dispatchEvent(pointer('pointermove', 350, 22));
    play(16, 200);
    expect(tab.hasAttribute(HELD_ATTRIBUTE)).toBe(false);
    expect(tab.style.transform).toBe('');
  });

  it('stops: what it held is left as it was', () => {
    follow();
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    play(16, 10);
    stop?.();
    stop = null;
    expect(row.hasAttribute(HELD_ATTRIBUTE)).toBe(false);
    expect(row.style.cssText).toBe('');
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    expect(row.hasAttribute(HELD_ATTRIBUTE)).toBe(false);
  });
});
