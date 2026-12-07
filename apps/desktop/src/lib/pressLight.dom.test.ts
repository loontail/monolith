// What a press does to the page: what it holds and when it lets go, the light's place, how gathered
// and how near it is, its bloom's, the give, the spring past its size and the stretch written on the
// element held, never past what clips it nor halfway to the control beside it (found in a few looks in
// a long list), a press of the keys, the light under the pointer, the root while a row let go becomes
// what was chosen, nothing under forced colours (no glass), nothing given, stretched or bloomed with
// less motion, nothing for what is pressed inside a plate.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FOCUS_LIT,
  followPress,
  HELD_ATTRIBUTE,
  HELD_OFF_ATTRIBUTE,
  LIT_ATTRIBUTE,
  OVER_PX,
  PICKING_ATTRIBUTE,
} from './pressLight';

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

  it('holds what it presses, lights it where the pointer is and gives, then lets it go', () => {
    follow();
    row.dispatchEvent(pointer('pointerdown', 68, 215));
    expect(row.hasAttribute(HELD_ATTRIBUTE)).toBe(true);
    expect(row.style.getPropertyValue('--press-x')).toBe('60.0px');
    expect(row.style.getPropertyValue('--press-y')).toBe('15.0px');
    play(16, 5);
    expect(row.style.transform).toMatch(/^translate\(.*\) scale\(.*\)$/u);
    // It gives at once, within its own box, by a few hundredths of its size.
    const held = edges(row, { left: 8, top: 200, width: 232, height: 30 });
    expect(held.right - held.left).toBeLessThan(232 * 0.985);
    expect(held.right - held.left).toBeGreaterThan(232 * 0.96);
    expect(held.bottom - held.top).toBeLessThan(30 - 0.5);
    expect(held.left).toBeGreaterThanOrEqual(8);
    expect(held.right).toBeLessThanOrEqual(240);
    expect(held.top).toBeGreaterThanOrEqual(200);
    expect(held.bottom).toBeLessThanOrEqual(230);
    // Its light gathers where the pointer is, whole on the plate, its core no higher than the row.
    const number = (name: string) => Number(row.style.getPropertyValue(name));
    play(16, 20);
    expect(number('--press-focus')).toBeCloseTo(1, 2);
    expect(number('--press-near')).toBe(1);
    expect(row.style.getPropertyValue('--press-half')).toBe('15.0px');
    expect(row.style.getPropertyValue('--press-round')).toBe('120.0px');

    // The light follows the pointer.
    window.dispatchEvent(pointer('pointermove', 128, 222));
    play(16, 40);
    expect(Number.parseFloat(row.style.getPropertyValue('--press-x'))).toBeCloseTo(120, 0);

    row.dispatchEvent(pointer('pointerup', 128, 222));
    // Still held while what it chose comes and it springs back; its light blooms from the pointer;
    // meanwhile the root says a row is becoming what was chosen.
    play(16, 5);
    expect(row.hasAttribute(HELD_ATTRIBUTE)).toBe(true);
    expect(root().hasAttribute(PICKING_ATTRIBUTE)).toBe(true);
    expect(Number(row.style.getPropertyValue('--press-bloom'))).toBeGreaterThan(0.5);
    expect(row.style.getPropertyValue('--press-bloom-x')).toBe('120.0px');
    // The light that gathered under the pointer lets go.
    expect(number('--press-focus')).toBeLessThan(0.6);
    play(16, 200);
    expect(root().hasAttribute(PICKING_ATTRIBUTE)).toBe(false);
    expect(row.hasAttribute(HELD_ATTRIBUTE)).toBe(false);
    expect(row.style.transform).toBe('');
    expect(row.style.getPropertyValue('--press-x')).toBe('');
    expect(row.style.getPropertyValue('--press-bloom')).toBe('');
    expect(frames).toHaveLength(0);
  });

  it('springs back past its size by about a px where it has room, once, and its bloom spreads and fades', () => {
    follow();
    document.body.innerHTML = `<button class="glass-plate" data-plate>Fetch</button>`;
    const plate = document.querySelector('[data-plate]') as HTMLElement;
    place(plate, 400, 300, 80, 32);
    const box = { left: 400, top: 300, width: 80, height: 32 };
    plate.dispatchEvent(pointer('pointerdown', 440, 316));
    play(16, 10);
    expect(root().hasAttribute(PICKING_ATTRIBUTE)).toBe(false);
    plate.dispatchEvent(pointer('pointerup', 440, 316));
    // A button chooses nothing in a list.
    expect(root().hasAttribute(PICKING_ATTRIBUTE)).toBe(false);
    let [widest, tallest, after] = [0, 0, Infinity];
    const blooms: [number, number][] = [];
    for (let i = 0; i < 30; i++) {
      play(16, 1);
      const now = edges(plate, box);
      if (plate.style.transform !== '') {
        const [width, height] = [now.right - now.left, now.bottom - now.top];
        if (width > widest) [widest, after] = [width, Infinity];
        else after = Math.min(after, width);
        tallest = Math.max(tallest, height);
      }
      const bloom = plate.style.getPropertyValue('--press-bloom');
      if (bloom !== '')
        blooms.push([Number(bloom), Number.parseFloat(plate.style.getPropertyValue('--press-bloom-r'))]);
    }
    // About a px each edge, the low side as well as the long one; no more than its most.
    expect(widest).toBeGreaterThan(80 + 2 * 0.9);
    expect(widest).toBeLessThanOrEqual(80 + 2 * OVER_PX[1] + 0.01);
    expect(tallest).toBeGreaterThan(32 + 2 * 0.8);
    // Once: what swings back after it is a fraction of a px.
    expect(after).toBeGreaterThan(80 - 2 * 0.3);
    // Over its time: it spreads all the while, and fades once it has come up.
    expect(blooms.length).toBeGreaterThan(14);
    expect(blooms.length).toBeLessThan(22);
    for (let i = 1; i < blooms.length; i++)
      expect(blooms[i]?.[1]).toBeGreaterThanOrEqual(blooms[i - 1]?.[1] ?? Infinity);
    expect(blooms.at(-1)?.[1]).toBeGreaterThan((blooms[0]?.[1] ?? Infinity) * 2);
    expect(blooms.at(-1)?.[1]).toBeGreaterThan(Math.hypot(40, 16));
    expect(blooms.at(-1)?.[0]).toBeLessThan(0.05);
  });

  it('gives for its least time on a quick click', () => {
    follow();
    const box = { left: 8, top: 200, width: 232, height: 30 };
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    play(16, 1);
    row.dispatchEvent(pointer('pointerup', 120, 215));
    play(16, 3);
    const quick = edges(row, box);
    expect(quick.right - quick.left).toBeLessThan(232 * 0.98);
    // Its bloom waits for the give to be let go.
    expect(row.style.getPropertyValue('--press-bloom')).toBe('');
    play(16, 3);
    expect(Number(row.style.getPropertyValue('--press-bloom'))).toBeGreaterThan(0);
  });

  it('does not bloom let go off what it pressed, nor past the cancel distance', () => {
    follow();
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    play(16, 5);
    document.body.dispatchEvent(pointer('pointerup', 120, 245));
    play(16, 10);
    expect(row.style.getPropertyValue('--press-bloom')).toBe('');
    play(16, 200);
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    window.dispatchEvent(pointer('pointermove', 120, 230 + 60));
    row.dispatchEvent(pointer('pointerup', 120, 230 + 60));
    play(16, 10);
    expect(row.style.getPropertyValue('--press-bloom')).toBe('');
  });

  it('is pressed by the keys from its middle: held with Space, at once with Enter', () => {
    follow();
    document.body.innerHTML = `<button class="glass-ghost" data-plate>Fetch</button><a class="glass-ghost" href="#a" data-link>Docs</a>`;
    const plate = document.querySelector('[data-plate]') as HTMLElement;
    const link = document.querySelector('[data-link]') as HTMLElement;
    place(plate, 400, 300, 80, 32);
    place(link, 500, 300, 80, 32);
    const key = (type: string, key: string, target: HTMLElement) =>
      target.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true }));
    key('keydown', ' ', plate);
    expect(plate.hasAttribute(HELD_ATTRIBUTE)).toBe(true);
    expect(plate.style.getPropertyValue('--press-x')).toBe('40.0px');
    expect(plate.style.getPropertyValue('--press-y')).toBe('16.0px');
    // The pointer moving does not move it.
    window.dispatchEvent(pointer('pointermove', 700, 600, { buttons: 0 }));
    play(16, 10);
    expect(plate.hasAttribute(HELD_ATTRIBUTE)).toBe(true);
    expect(edges(plate, { left: 400, top: 300, width: 80, height: 32 }).left).toBeGreaterThan(400);
    key('keyup', ' ', plate);
    play(16, 2);
    expect(Number(plate.style.getPropertyValue('--press-bloom'))).toBeGreaterThan(0);
    expect(plate.style.getPropertyValue('--press-bloom-x')).toBe('40.0px');
    play(16, 200);
    expect(plate.hasAttribute(HELD_ATTRIBUTE)).toBe(false);

    key('keydown', 'Enter', link);
    expect(link.hasAttribute(HELD_ATTRIBUTE)).toBe(true);
    play(16, 8);
    expect(Number(link.style.getPropertyValue('--press-bloom'))).toBeGreaterThan(0);
    play(16, 200);
    // Space on a link does nothing there, nor a key held down (it repeats), nor one with Ctrl.
    key('keydown', ' ', link);
    expect(link.hasAttribute(HELD_ATTRIBUTE)).toBe(false);
    plate.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true }));
    plate.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    expect(plate.hasAttribute(HELD_ATTRIBUTE)).toBe(false);
  });

  it('presses nothing for a key on what is in a plate, not the plate', () => {
    follow();
    document.body.innerHTML = `<div class="row-press" role="button" tabindex="0" data-row><input data-field /></div>`;
    const field = document.querySelector('[data-field]') as HTMLElement;
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    field.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    expect(document.querySelector(`[${HELD_ATTRIBUTE}]`)).toBeNull();
  });

  it('lights a button or a row under the pointer, and lets its light go after it', () => {
    follow();
    document.body.innerHTML = `<button class="glass-ghost" data-plate>Fetch</button><button class="row-press" data-row>Row</button>`;
    const plate = document.querySelector('[data-plate]') as HTMLElement;
    const other = document.querySelector('[data-row]') as HTMLElement;
    place(plate, 400, 300, 80, 32);
    place(other, 400, 400, 200, 28);
    const move = (target: HTMLElement, x: number, y: number) =>
      target.dispatchEvent(pointer('pointermove', x, y, { buttons: 0, pointerType: 'mouse' }));
    move(plate, 420, 310);
    expect(plate.hasAttribute(LIT_ATTRIBUTE)).toBe(true);
    expect(plate.style.getPropertyValue('--press-x')).toBe('20.0px');
    move(plate, 460, 310);
    play(16, 40);
    expect(Number.parseFloat(plate.style.getPropertyValue('--press-x'))).toBeCloseTo(60, 0);
    // Not stretched, nor lit by a press: only the light's place.
    expect(plate.style.transform).toBe('');
    expect(plate.hasAttribute(HELD_ATTRIBUTE)).toBe(false);
    expect(frames).toHaveLength(0);
    // A press raises the light that is there, then it is lit again under the pointer.
    plate.dispatchEvent(pointer('pointerdown', 460, 310, { pointerType: 'mouse' }));
    expect(plate.hasAttribute(HELD_ATTRIBUTE)).toBe(true);
    plate.dispatchEvent(pointer('pointerup', 460, 310, { pointerType: 'mouse' }));
    play(16, 200);
    expect(plate.hasAttribute(HELD_ATTRIBUTE)).toBe(false);
    expect(plate.hasAttribute(LIT_ATTRIBUTE)).toBe(true);
    expect(plate.style.transform).toBe('');
    // Under the pointer the wide glow carries the light; the core gathers only as it presses.
    expect(Number(plate.style.getPropertyValue('--press-focus'))).toBeCloseTo(FOCUS_LIT, 2);
    expect(plate.style.getPropertyValue('--press-round')).toBe('60.0px');
    // Over a row: it is lit; the button's light goes in the hover's time.
    move(other, 450, 410);
    expect(other.hasAttribute(LIT_ATTRIBUTE)).toBe(true);
    expect(other.style.getPropertyValue('--press-x')).toBe('50.0px');
    play(16, 3);
    expect(plate.hasAttribute(LIT_ATTRIBUTE)).toBe(true);
    play(16, 20);
    expect(plate.hasAttribute(LIT_ATTRIBUTE)).toBe(false);
    expect(plate.style.getPropertyValue('--press-x')).toBe('');
    // A touch lights nothing it does not press.
    plate.dispatchEvent(pointer('pointermove', 420, 310, { buttons: 0, pointerType: 'touch' }));
    expect(plate.hasAttribute(LIT_ATTRIBUTE)).toBe(false);
  });

  it('reaches toward the pointer dragged past its edge, never past the list that clips it', () => {
    follow();
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    window.dispatchEvent(pointer('pointermove', 120, 260));
    play(16, 60);
    const below = edges(row, { left: 8, top: 200, width: 232, height: 30 });
    expect(below.bottom).toBeGreaterThan(231);
    expect(below.top).toBeGreaterThan(200);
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
    expect(edges(head, box).left).toBeLessThan(256 - 1);
  });

  it('does not reach toward a row it touches (rows flush in a list), and gives along it', () => {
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
      expect(now.left).toBeGreaterThan(8);
      expect(now.right).toBeLessThan(240);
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

  it('thins the light out dragged off the plate, lets it go past the cancel distance, and comes back within it', () => {
    follow();
    const near = () => Number(row.style.getPropertyValue('--press-near'));
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    play(16, 20);
    expect(near()).toBe(1);
    window.dispatchEvent(pointer('pointermove', 120, 230 + 28));
    play(16, 20);
    expect(near()).toBeGreaterThan(0.1);
    expect(near()).toBeLessThan(0.5);
    window.dispatchEvent(pointer('pointermove', 120, 230 + 57));
    expect(row.hasAttribute(HELD_OFF_ATTRIBUTE)).toBe(true);
    play(16, 60);
    expect(near()).toBe(0);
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

  it('with less motion lights where the pointer is, and nothing gives, stretches or blooms', () => {
    follow(true);
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    window.dispatchEvent(pointer('pointermove', 160, 228));
    play(16, 40);
    expect(row.hasAttribute(HELD_ATTRIBUTE)).toBe(true);
    expect(row.style.transform).toBe('');
    expect(Number.parseFloat(row.style.getPropertyValue('--press-x'))).toBeCloseTo(152, 0);
    expect(Number(row.style.getPropertyValue('--press-focus'))).toBeCloseTo(1, 2);
    row.dispatchEvent(pointer('pointerup', 160, 228));
    for (let i = 0; i < 20; i++) {
      play(16, 1);
      expect(row.style.getPropertyValue('--press-bloom')).toBe('');
      expect(row.style.transform).toBe('');
    }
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

  it('lets a tab go as it is dragged after the last move it heard', () => {
    follow();
    document.body.innerHTML = `<div class="tab" data-tab-id="t" role="tab">Notes</div>`;
    const tab = document.querySelector('.tab') as HTMLElement;
    place(tab, 300, 6, 120, 32);
    tab.dispatchEvent(pointer('pointerdown', 330, 22));
    window.dispatchEvent(pointer('pointermove', 350, 22));
    // The strip marks it dragged after this module heard the move; no move comes after. Its next
    // frame lets it go: dropped there, it does not bloom, as a click would.
    tab.setAttribute('data-dragging', '');
    play(16, 2);
    tab.dispatchEvent(pointer('pointerup', 350, 22));
    play(16, 10);
    expect(tab.style.getPropertyValue('--press-bloom')).toBe('');
    play(16, 200);
    expect(tab.hasAttribute(HELD_ATTRIBUTE)).toBe(false);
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
