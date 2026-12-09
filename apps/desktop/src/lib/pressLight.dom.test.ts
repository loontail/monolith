// What a press does to the page: what it holds and for how long, how far in it goes by its size,
// the scale it keeps till it is back, the cancel distance, a press of the keys, nothing
// with less motion but its colours, nothing under forced colours (no glass), nothing for what is
// pressed inside a plate, frames watched only while a press is under way and no transform written
// for a press, nothing shown late after a page too busy to draw it; and the light under the
// pointer, which follows it, goes after it, and comes back where a press is let go.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  followPress,
  HELD_ATTRIBUTE,
  HELD_OFF_ATTRIBUTE,
  PRESS_IN_ATTRIBUTE,
  BACK_MS,
  LIT_ATTRIBUTE,
  LIT_MS,
  PRESS_MS,
  scaleOf,
} from './pressLight';

/** A media feature that does not change. */
const feature = (matches: boolean) =>
  ({ matches, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList;

/** Puts `el` at a box on the screen, laid out as large. */
function place(el: Element, left: number, top: number, width: number, height: number): void {
  el.getBoundingClientRect = () => DOMRect.fromRect({ x: left, y: top, width, height });
  Object.defineProperty(el, 'offsetWidth', { value: width, configurable: true });
  Object.defineProperty(el, 'offsetHeight', { value: height, configurable: true });
}

const pointer = (type: string, x: number, y: number, init: PointerEventInit = {}) =>
  new PointerEvent(type, {
    bubbles: true,
    button: 0,
    buttons: type === 'pointerup' ? 0 : 1,
    isPrimary: true,
    pointerType: 'mouse',
    clientX: x,
    clientY: y,
    ...init,
  });

const key = (type: string, name: string, target: HTMLElement, init: KeyboardEventInit = {}) =>
  target.dispatchEvent(new KeyboardEvent(type, { key: name, bubbles: true, ...init }));

describe('a press', () => {
  const root = () => document.documentElement;
  /** The page's clock, its frames asked for, and its timers. */
  let now: number;
  let frames: FrameRequestCallback[];
  let asked: number;
  let timers: { id: number; at: number; run: () => void }[];
  let next: number;
  let stop: (() => void) | null;
  let row: HTMLElement;

  /** `ms` pass: each timer runs when it is due, the frames asked for every 16 ms. */
  function pass(ms: number): void {
    const end = now + ms;
    for (;;) {
      const timer = timers.reduce<(typeof timers)[number] | null>(
        (a, t) => (a && a.at <= t.at ? a : t),
        null,
      );
      const frame = frames.length > 0 ? (Math.floor(now / 16) + 1) * 16 : Infinity;
      const at = Math.min(timer?.at ?? Infinity, frame);
      if (at > end) break;
      now = at;
      if (timer && timer.at === at) {
        timers = timers.filter((t) => t !== timer);
        timer.run();
      } else for (const run of frames.splice(0)) run(now);
    }
    now = end;
  }

  beforeEach(() => {
    now = 1000;
    frames = [];
    asked = 0;
    timers = [];
    next = 0;
    stop = null;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) => {
      asked++;
      return frames.push(frame);
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.spyOn(window, 'setTimeout').mockImplementation(((run: () => void, ms = 0) => {
      timers.push({ id: ++next, at: now + ms, run });
      return next;
    }) as unknown as typeof setTimeout);
    vi.spyOn(window, 'clearTimeout').mockImplementation(((id: number) => {
      timers = timers.filter((t) => t.id !== id);
    }) as unknown as typeof clearTimeout);
    root().setAttribute('data-glass', '');
    document.body.innerHTML = `
      <div data-list>
        <button class="row-press" data-row>Clamp terminal resize<button class="glass-ghost" data-inner>…</button></button>
      </div>`;
    row = document.querySelector('[data-row]') as HTMLElement;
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
  const scale = (el: HTMLElement) => el.style.getPropertyValue('--press-depth');
  const state = (el: HTMLElement) => ({
    held: el.hasAttribute(HELD_ATTRIBUTE),
    off: el.hasAttribute(HELD_OFF_ATTRIBUTE),
    scaled: el.hasAttribute(PRESS_IN_ATTRIBUTE),
  });

  it('holds what it presses, scaled, and lets it go back in its time', () => {
    follow();
    row.dispatchEvent(pointer('pointerdown', 68, 215));
    expect(state(row)).toEqual({ held: true, off: false, scaled: true });
    // In by a px and a half at each end of its long side: one scale, by its size.
    expect(scale(row)).toBe(scaleOf({ width: 232, height: 30 }).toFixed(4));
    expect(Number(scale(row))).toBeCloseTo(1 - 3 / 232, 4);
    pass(120);
    expect(state(row).held).toBe(true);
    row.dispatchEvent(pointer('pointerup', 68, 215));
    // Held longer than its least time: let go at once; its scale till it is back.
    expect(state(row)).toEqual({ held: false, off: false, scaled: true });
    pass(BACK_MS - 1);
    expect(state(row).scaled).toBe(true);
    pass(1);
    expect(state(row)).toEqual({ held: false, off: false, scaled: false });
    expect(scale(row)).toBe('');
    expect(row.style.cssText).toBe('');
  });

  it('holds a quick click its least time, so it shows whole', () => {
    follow();
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    pass(15);
    row.dispatchEvent(pointer('pointerup', 120, 215));
    expect(state(row).held).toBe(true);
    pass(PRESS_MS - 15 - 1);
    expect(state(row).held).toBe(true);
    pass(1);
    expect(state(row)).toEqual({ held: false, off: false, scaled: true });
    pass(BACK_MS);
    expect(state(row).scaled).toBe(false);
  });

  it('watches its frames only while it is under way and writes no transform, however the pointer moves', () => {
    follow();
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    for (const [x, y] of [
      [140, 215],
      [200, 230],
      [230, 260],
      [100, 205],
    ] as const) {
      window.dispatchEvent(pointer('pointermove', x, y));
      pass(16);
    }
    row.dispatchEvent(pointer('pointerup', 100, 205));
    pass(BACK_MS + 100);
    // A frame each while it was under way (none drawn late), none asked for once it is back.
    expect(state(row)).toEqual({ held: false, off: false, scaled: false });
    const watched = asked;
    expect(watched).toBeGreaterThan(0);
    expect(frames).toHaveLength(0);
    pass(500);
    expect(asked).toBe(watched);
    for (const name of ['transform', 'scale', 'translate', 'z-index'])
      expect(row.style.getPropertyValue(name), name).toBe('');
  });

  it('a press again on its way back keeps its scale', () => {
    follow();
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    pass(100);
    row.dispatchEvent(pointer('pointerup', 120, 215));
    pass(BACK_MS - 50);
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    // The way back of the press before would be over by now; this press keeps its scale.
    pass(100);
    expect(state(row)).toEqual({ held: true, off: false, scaled: true });
    row.dispatchEvent(pointer('pointerup', 120, 215));
    pass(BACK_MS - 1);
    expect(state(row).scaled).toBe(true);
    pass(1);
    expect(state(row).scaled).toBe(false);
  });

  it('a quick double click is held its least time from the second press', () => {
    follow();
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    pass(15);
    row.dispatchEvent(pointer('pointerup', 120, 215));
    pass(25);
    row.dispatchEvent(pointer('pointerdown', 120, 215, { detail: 2 }));
    pass(15);
    row.dispatchEvent(pointer('pointerup', 120, 215));
    // The first press's least time is over; the second's is not.
    pass(PRESS_MS - 15 - 1);
    expect(state(row).held).toBe(true);
    pass(1);
    expect(state(row).held).toBe(false);
  });

  it('goes back past the cancel distance, at once if let go there, and comes back within it', () => {
    follow();
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    window.dispatchEvent(pointer('pointermove', 120, 230 + 56));
    expect(state(row)).toEqual({ held: true, off: false, scaled: true });
    window.dispatchEvent(pointer('pointermove', 120, 230 + 57));
    expect(state(row)).toEqual({ held: true, off: true, scaled: true });
    window.dispatchEvent(pointer('pointermove', 120, 230 + 20));
    expect(state(row).off).toBe(false);
    window.dispatchEvent(pointer('pointermove', 400, 215));
    expect(state(row).off).toBe(true);
    // Let go there, within its least time: it is back already, nothing waits.
    window.dispatchEvent(pointer('pointerup', 400, 215));
    expect(state(row)).toEqual({ held: false, off: false, scaled: true });
    pass(BACK_MS);
    expect(state(row).scaled).toBe(false);
  });

  it('lets a button go sooner than a row: its cancel distance is shorter', () => {
    follow();
    document.body.innerHTML = `<button class="glass-ghost" data-plate>Fetch</button>`;
    const plate = document.querySelector('[data-plate]') as HTMLElement;
    place(plate, 400, 300, 80, 32);
    plate.dispatchEvent(pointer('pointerdown', 440, 316));
    window.dispatchEvent(pointer('pointermove', 440, 332 + 44));
    expect(state(plate).off).toBe(false);
    window.dispatchEvent(pointer('pointermove', 440, 332 + 45));
    expect(state(plate).off).toBe(true);
  });

  it('is pressed by the keys: held with Space, its least time with Enter, the pointer not moving it', () => {
    follow();
    document.body.innerHTML = `<button class="glass-ghost" data-plate>Fetch</button><a class="glass-ghost" href="#a" data-link>Docs</a>`;
    const plate = document.querySelector('[data-plate]') as HTMLElement;
    const link = document.querySelector('[data-link]') as HTMLElement;
    place(plate, 400, 300, 80, 32);
    place(link, 500, 300, 80, 32);
    key('keydown', ' ', plate);
    expect(state(plate)).toEqual({ held: true, off: false, scaled: true });
    expect(Number(scale(plate))).toBeCloseTo(1 - 3 / 80, 4);
    // The pointer moving, its button up, does not let it go.
    window.dispatchEvent(pointer('pointermove', 700, 600, { buttons: 0 }));
    pass(300);
    expect(state(plate)).toEqual({ held: true, off: false, scaled: true });
    key('keyup', ' ', plate);
    expect(state(plate).held).toBe(false);
    pass(BACK_MS);
    expect(state(plate).scaled).toBe(false);

    key('keydown', 'Enter', link);
    expect(state(link).held).toBe(true);
    pass(PRESS_MS - 1);
    expect(state(link).held).toBe(true);
    pass(1);
    expect(state(link)).toEqual({ held: false, off: false, scaled: true });
    pass(BACK_MS);
    // Space on a link does nothing there, nor a key held down (it repeats), nor one with Ctrl.
    key('keydown', ' ', link);
    expect(state(link).held).toBe(false);
    key('keydown', 'Enter', plate, { repeat: true });
    key('keydown', 'Enter', plate, { ctrlKey: true });
    expect(state(plate).held).toBe(false);
    pass(32);
    expect(frames).toHaveLength(0);
  });

  it('is never shown late by a page too busy to draw it: one let go goes back, one held stays as it is', () => {
    follow();
    /** The page draws nothing for `ms` (what the press chose comes on screen), then its frame. */
    const busy = (ms: number) => {
      now += ms;
      for (const run of frames.splice(0)) run(now);
    };
    // A quick click whose chat comes on screen: no frame came while it should have gone in.
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    pass(16);
    row.dispatchEvent(pointer('pointerup', 120, 215));
    busy(300);
    expect(state(row)).toEqual({ held: false, off: false, scaled: false });
    pass(BACK_MS + 100);
    expect(state(row).scaled).toBe(false);
    expect(frames).toHaveLength(0);
    // Held through it: it stays held, with no scale, till it is let go.
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    busy(300);
    expect(state(row)).toEqual({ held: true, off: false, scaled: false });
    row.dispatchEvent(pointer('pointerup', 120, 215));
    expect(state(row)).toEqual({ held: false, off: false, scaled: false });
    // In before the page was busy, and held: it stays in; let go, it goes back in its time.
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    pass(PRESS_MS + 32);
    busy(300);
    expect(state(row)).toEqual({ held: true, off: false, scaled: true });
    row.dispatchEvent(pointer('pointerup', 120, 215));
    pass(BACK_MS - 1);
    expect(state(row).scaled).toBe(true);
    pass(1);
    expect(state(row).scaled).toBe(false);
  });

  it('presses nothing for a key on what is in a plate, not the plate', () => {
    follow();
    document.body.innerHTML = `<div class="row-press" role="button" tabindex="0" data-row><input data-field /></div>`;
    const field = document.querySelector('[data-field]') as HTMLElement;
    key('keydown', 'Enter', field);
    key('keydown', ' ', field);
    expect(document.querySelector(`[${HELD_ATTRIBUTE}]`)).toBeNull();
  });

  it('lights a plate under the pointer, follows it, and lets its light go after it', () => {
    follow();
    document.body.innerHTML = `<button class="glass-ghost" data-plate>Fetch</button><button class="row-press" data-row>Row</button>`;
    const plate = document.querySelector('[data-plate]') as HTMLElement;
    const other = document.querySelector('[data-row]') as HTMLElement;
    place(plate, 400, 300, 80, 32);
    place(other, 400, 400, 200, 28);
    const move = (target: HTMLElement, x: number, y: number, init: PointerEventInit = {}) =>
      target.dispatchEvent(pointer('pointermove', x, y, { buttons: 0, ...init }));
    move(plate, 420, 310);
    expect(plate.hasAttribute(LIT_ATTRIBUTE)).toBe(true);
    expect(plate.style.getPropertyValue('--press-x')).toBe('20.0px');
    expect(plate.style.getPropertyValue('--press-half')).toBe('16.0px');
    expect(plate.style.getPropertyValue('--press-round')).toBe('60.0px');
    move(plate, 460, 310);
    pass(16 * 40);
    expect(Number.parseFloat(plate.style.getPropertyValue('--press-x'))).toBeCloseTo(60, 0);
    // Lit and still, it asks for no frame; nothing of a press is on it.
    expect(frames).toHaveLength(0);
    expect(state(plate)).toEqual({ held: false, off: false, scaled: false });
    // Over a row: it is lit; the button's light goes a little after the hover's time.
    move(other, 450, 410);
    expect(other.hasAttribute(LIT_ATTRIBUTE)).toBe(true);
    expect(other.style.getPropertyValue('--press-x')).toBe('50.0px');
    expect(other.style.getPropertyValue('--press-round')).toBe('120.0px');
    pass(LIT_MS - 20);
    expect(plate.hasAttribute(LIT_ATTRIBUTE)).toBe(true);
    pass(40);
    expect(plate.hasAttribute(LIT_ATTRIBUTE)).toBe(false);
    expect(plate.style.getPropertyValue('--press-x')).toBe('');
    // A touch or a pen lights nothing.
    move(plate, 420, 310, { pointerType: 'touch' });
    move(plate, 420, 310, { pointerType: 'pen' });
    expect(plate.hasAttribute(LIT_ATTRIBUTE)).toBe(false);
  });

  it('lights the plate where a press is let go, as the press put its light out', () => {
    follow();
    row.dispatchEvent(pointer('pointermove', 30, 215, { buttons: 0 }));
    pass(16 * 40);
    expect(row.style.getPropertyValue('--press-x')).toBe('22.0px');
    row.dispatchEvent(pointer('pointerdown', 30, 215));
    window.dispatchEvent(pointer('pointermove', 180, 220));
    pass(100);
    row.dispatchEvent(pointer('pointerup', 180, 220));
    expect(row.style.getPropertyValue('--press-x')).toBe('172.0px');
    expect(row.hasAttribute(LIT_ATTRIBUTE)).toBe(true);
  });

  it('holds a glass button pressed inside a row, not the row', () => {
    follow();
    const inner = document.querySelector('[data-inner]') as HTMLElement;
    place(inner, 200, 205, 20, 20);
    inner.dispatchEvent(pointer('pointerdown', 210, 215));
    expect(state(inner).held).toBe(true);
    expect(state(row)).toEqual({ held: false, off: false, scaled: false });
    // A small button goes in by no more than four hundredths of it.
    expect(scale(inner)).toBe('0.9600');
  });

  it('holds the row whose body is a button of its own (FileRow), not that body', () => {
    follow();
    document.body.innerHTML = `
      <div class="row-press" data-row-file>
        <button data-row-open>crates/runtime/src/session.rs</button><button class="glass-ghost" data-extra>+</button>
      </div>`;
    const file = document.querySelector('[data-row-file]') as HTMLElement;
    place(file, 8, 200, 232, 30);
    const body = document.querySelector('[data-row-open]') as HTMLElement;
    body.dispatchEvent(pointer('pointerdown', 40, 215));
    expect(state(file).held).toBe(true);
    expect(state(body).held).toBe(false);
    file.dispatchEvent(pointer('pointerup', 40, 215));
    pass(300);
    // An extra action in it is still pressed as itself.
    const extra = document.querySelector('[data-extra]') as HTMLElement;
    place(extra, 210, 205, 20, 20);
    extra.dispatchEvent(pointer('pointerdown', 220, 215));
    expect(state(extra).held).toBe(true);
    expect(state(file).held).toBe(false);
  });

  it('holds nothing pressed inside a plate that is no plate of its own (a tab’s close mark)', () => {
    follow();
    document.body.innerHTML = `<div class="tab" data-tab-id="t" role="tab">Notes<span data-press data-close>×</span></div>`;
    const close = document.querySelector('[data-close]') as HTMLElement;
    close.dispatchEvent(pointer('pointerdown', 10, 10));
    expect(document.querySelector(`[${HELD_ATTRIBUTE}], [${PRESS_IN_ATTRIBUTE}]`)).toBeNull();
  });

  it('holds nothing that is off, nor what another button than the first presses', () => {
    follow();
    row.setAttribute('aria-disabled', 'true');
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    expect(state(row).held).toBe(false);
    row.removeAttribute('aria-disabled');
    row.dispatchEvent(pointer('pointerdown', 120, 215, { button: 2 }));
    expect(state(row).held).toBe(false);
    row.closest('[data-list]')?.setAttribute('inert', '');
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    expect(state(row).held).toBe(false);
  });

  it('does nothing where no glass is drawn (forced colours)', () => {
    root().removeAttribute('data-glass');
    follow();
    row.dispatchEvent(pointer('pointermove', 120, 215, { buttons: 0 }));
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    key('keydown', ' ', row);
    expect(state(row)).toEqual({ held: false, off: false, scaled: false });
    expect(row.hasAttribute(LIT_ATTRIBUTE)).toBe(false);
    expect(row.style.cssText).toBe('');
  });

  it('with less motion holds it and nothing goes in: no scale', () => {
    follow(true);
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    expect(state(row)).toEqual({ held: true, off: false, scaled: false });
    expect(scale(row)).toBe('');
    window.dispatchEvent(pointer('pointermove', 120, 300));
    expect(state(row).off).toBe(true);
    row.dispatchEvent(pointer('pointerup', 120, 300));
    pass(BACK_MS);
    expect(state(row)).toEqual({ held: false, off: false, scaled: false });
    expect(row.style.cssText).toBe('');
  });

  it('lets a tab go once it is dragged, and as it is dropped after the last move it heard', () => {
    follow();
    document.body.innerHTML = `<div class="tab" data-tab-id="t" role="tab">Notes</div>`;
    const tab = document.querySelector('.tab') as HTMLElement;
    place(tab, 300, 6, 120, 32);
    tab.dispatchEvent(pointer('pointerdown', 330, 22));
    pass(100);
    tab.setAttribute('data-dragging', '');
    window.dispatchEvent(pointer('pointermove', 350, 22));
    expect(state(tab).held).toBe(false);
    pass(BACK_MS);
    expect(state(tab).scaled).toBe(false);

    tab.removeAttribute('data-dragging');
    tab.dispatchEvent(pointer('pointerdown', 330, 22));
    window.dispatchEvent(pointer('pointermove', 350, 22));
    // The strip marks it dragged after this module heard the move; no move comes after.
    tab.setAttribute('data-dragging', '');
    pass(100);
    tab.dispatchEvent(pointer('pointerup', 350, 22));
    expect(state(tab).held).toBe(false);
    // A tab dragged is pressed no more.
    tab.dispatchEvent(pointer('pointerdown', 330, 22));
    expect(state(tab).held).toBe(false);
  });

  it('lets go as a drag takes the pointer, the pointer is cancelled or the window loses it', () => {
    follow();
    for (const end of [
      () => row.dispatchEvent(new Event('dragstart', { bubbles: true })),
      () => window.dispatchEvent(pointer('pointercancel', 120, 215)),
      () => window.dispatchEvent(new Event('blur')),
    ]) {
      row.dispatchEvent(pointer('pointerdown', 120, 215));
      pass(100);
      end();
      expect(state(row).held).toBe(false);
      pass(BACK_MS);
    }
  });

  it('measures it as laid out, not as it is drawn on its way back', () => {
    follow();
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    pass(100);
    row.dispatchEvent(pointer('pointerup', 120, 215));
    // Drawn a little smaller on its way back; laid out as it was.
    row.getBoundingClientRect = () => DOMRect.fromRect({ x: 9.5, y: 200.2, width: 229, height: 29.6 });
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    expect(Number(scale(row))).toBeCloseTo(1 - 3 / 232, 4);
  });

  it('stops: what it held is left as it was, and nothing it waited for comes', () => {
    follow();
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    pass(10);
    row.dispatchEvent(pointer('pointerup', 120, 215));
    stop?.();
    stop = null;
    expect(state(row)).toEqual({ held: false, off: false, scaled: false });
    expect(row.style.cssText).toBe('');
    expect(timers).toHaveLength(0);
    row.dispatchEvent(pointer('pointerdown', 120, 215));
    expect(state(row).held).toBe(false);
  });
});
