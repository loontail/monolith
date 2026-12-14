// The scroll bars' layer over a page: which box shows a bar and when, what a drag and a press beside
// the thumb do, and that the page hears none of what a bar takes.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BAND_PX,
  FADE_MS,
  followScrollbars,
  HOLD_MS,
  INPUT_MS,
  INSET_PX,
  LEAVE_MS,
  PAGE,
  QUIET_MS,
  REPEAT_MS,
  scrollsForUser,
} from './scrollbars';

let stop: () => void = () => {};
const el = (id: string) => document.getElementById(id) as HTMLElement;
const bars = () => [...document.querySelectorAll<HTMLElement>('.scroll-layer > .scroll-bar')];
const shown = () => bars().filter((b) => b.hasAttribute('data-shown'));
const thumb = (bar: HTMLElement) => bar.querySelector<HTMLElement>('.scroll-thumb') as HTMLElement;
const wait = (ms: number) => vi.advanceTimersByTime(ms);
/** One frame. */
const frame = () => wait(20);

interface Size {
  x: number;
  y: number;
  w: number;
  h: number;
  /** How high and how wide the content is. */
  high: number;
  wide?: number;
}
/** What the page shows at a point: the topmost box there, or the body. */
let shows: (x: number, y: number) => Element | null = () => null;
const boxes: { el: HTMLElement; size: Size }[] = [];

/** Lays `id` out at `size`, scrolled to the top, as the browser would. */
function lay(id: string, size: Size): HTMLElement {
  const box = el(id);
  let top = 0;
  let left = 0;
  const wide = size.wide ?? size.w;
  Object.defineProperties(box, {
    clientWidth: { get: () => size.w, configurable: true },
    clientHeight: { get: () => size.h, configurable: true },
    offsetWidth: { get: () => size.w, configurable: true },
    offsetHeight: { get: () => size.h, configurable: true },
    clientLeft: { get: () => 0, configurable: true },
    clientTop: { get: () => 0, configurable: true },
    scrollHeight: { get: () => size.high, configurable: true },
    scrollWidth: { get: () => wide, configurable: true },
    scrollTop: {
      get: () => top,
      set: (v: number) => {
        const next = Math.max(0, Math.min(size.high - size.h, v));
        if (next === top) return;
        top = next;
        box.dispatchEvent(new Event('scroll'));
      },
      configurable: true,
    },
    scrollLeft: {
      get: () => left,
      set: (v: number) => {
        const next = Math.max(0, Math.min(wide - size.w, v));
        if (next === left) return;
        left = next;
        box.dispatchEvent(new Event('scroll'));
      },
      configurable: true,
    },
  });
  box.getBoundingClientRect = () => new DOMRect(size.x, size.y, size.w, size.h);
  boxes.unshift({ el: box, size });
  return box;
}

const point = (type: string, at: Element, x: number, y: number, init: PointerEventInit = {}) =>
  at.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
      pointerId: 1,
      ...init,
    }),
  );
const move = (at: Element, x: number, y: number) => point('pointermove', at, x, y);
const wheel = (at: Element) => at.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 100 }));

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'],
  });
  wait(10_000);
  document.body.innerHTML = `
    <div id="list" style="overflow-y: auto"><p id="row">A row</p>
      <div id="code" style="overflow-x: auto"><span id="word">x</span></div>
    </div>
    <div id="still" style="overflow-y: auto"><p id="line">All of it shows</p></div>
    <div id="other"></div>`;
  boxes.length = 0;
  lay('list', { x: 100, y: 50, w: 200, h: 100, high: 400 });
  lay('still', { x: 400, y: 50, w: 200, h: 100, high: 100 });
  // A code block inside the list that scrolls sideways, at its bottom left.
  lay('code', { x: 100, y: 100, w: 150, h: 40, high: 40, wide: 450 });
  shows = (x, y) =>
    boxes.find(({ size: s }) => x >= s.x && x < s.x + s.w && y >= s.y && y < s.y + s.h)?.el ?? document.body;
  document.elementFromPoint = (x, y) => shows(x, y);
  document.elementsFromPoint = (x, y) => [shows(x, y)].filter((e): e is Element => e !== null);
  stop = followScrollbars();
});

afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('the layer', () => {
  it('is one, hidden from assistive technology, and goes with the stop', () => {
    const layers = document.querySelectorAll('.scroll-layer');
    expect(layers.length).toBe(1);
    expect(layers[0]?.getAttribute('aria-hidden')).toBe('true');
    stop();
    stop = () => {};
    expect(document.querySelector('.scroll-layer')).toBeNull();
  });

  it('is heard before the page, and holds no scroll or move up: only a press can be taken', () => {
    stop();
    const add = vi.spyOn(window, 'addEventListener');
    stop = followScrollbars();
    const options = new Map(add.mock.calls.map(([type, , o]) => [type, o]));
    for (const type of ['scroll', 'wheel', 'keydown', 'touchstart', 'touchmove', 'pointermove'])
      expect(options.get(type), type).toEqual({ capture: true, passive: true });
    for (const type of ['pointerdown', 'click', 'contextmenu'])
      expect(options.get(type), type).toEqual({ capture: true });
  });
});

describe('a bar', () => {
  it('does not come when code scrolls a box: a chat that follows its stream shows none', () => {
    el('list').scrollTop = 120;
    frame();
    expect(bars()).toEqual([]);
  });

  it('comes when the user scrolls the box, as long as its content is high, where it is scrolled', () => {
    wheel(el('row'));
    el('list').scrollTop = 150;
    frame();
    const [bar] = shown();
    expect(bar?.dataset.axis).toBe('y');
    // Along the box's right edge, over it: the box keeps its whole width.
    expect(bar?.style.transform).toBe(`translate(${100 + 200 - BAND_PX}px, 50px)`);
    expect([bar?.style.width, bar?.style.height]).toEqual([`${BAND_PX}px`, '100px']);
    // A 96 px track, a quarter of it the thumb, half its room down.
    const track = 100 - 2 * INSET_PX;
    expect(thumb(bar as HTMLElement).style.height).toBe(`${track / 4}px`);
    expect(thumb(bar as HTMLElement).style.transform).toBe(`translateY(${INSET_PX + (track * 3) / 4 / 2}px)`);
    expect(bar?.hasAttribute('data-wide')).toBe(false);
  });

  it('keeps its track out of a round corner that clips its box: none of it stands over the frame', () => {
    // The sheet, rounded 12, clips a pane: its top right corner is the pane's, its bottom right
    // corner 20 px under the pane's foot.
    document.body.insertAdjacentHTML(
      'beforeend',
      '<div id="sheet" style="overflow: hidden; border-radius: 12px"><div id="pane" style="overflow-y: auto"><p id="text">A</p></div></div>',
    );
    el('sheet').getBoundingClientRect = () => new DOMRect(600, 200, 300, 120);
    lay('pane', { x: 700, y: 200, w: 200, h: 100, high: 200 });
    wheel(el('text'));
    el('pane').scrollTop = 0;
    el('pane').scrollTop = 1;
    frame();
    const [bar] = shown();
    // At the top the curve ends 12 px down: the track starts there, 10 past the inset. At the foot
    // the corner is 20 px further down, out of the bar's reach.
    const lead = 12 - INSET_PX;
    const track = 100 - 2 * INSET_PX - lead;
    expect(thumb(bar as HTMLElement).style.height).toBe(`${track / 2}px`);
    expect(thumb(bar as HTMLElement).style.transform).toMatch(
      new RegExp(`^translateY\\(${INSET_PX + lead}(?:\\.\\d+)?px\\)$`),
    );
  });

  it('keeps its track out of what floats over its box: from its scroll padding at the top to its foot', () => {
    // A pane's glass head over the top 44 px, the chat's dock over the foot's 120.
    document.body.insertAdjacentHTML(
      'beforeend',
      '<div id="pane" style="overflow-y: auto; scroll-padding-top: 44px; scroll-padding-bottom: 120px"><p id="text">A</p></div>',
    );
    lay('pane', { x: 700, y: 0, w: 200, h: 400, high: 800 });
    wheel(el('text'));
    el('pane').scrollTop = 0;
    el('pane').scrollTop = 1;
    frame();
    const [bar] = shown();
    const track = 400 - 2 * INSET_PX - 44 - 120;
    expect(thumb(bar as HTMLElement).style.height).toBe(`${track / 2}px`);
    expect(thumb(bar as HTMLElement).style.transform).toMatch(
      new RegExp(`^translateY\\(${INSET_PX + 44}(?:\\.\\d+)?px\\)$`),
    );
  });

  it('follows the scroll while it shows, also by code, and goes a second after the user’s last', () => {
    wheel(el('row'));
    el('list').scrollTop = 10;
    frame();
    wait(QUIET_MS - 100);
    el('list').scrollTop = 300;
    frame();
    const [bar] = shown();
    expect(thumb(bar as HTMLElement).style.transform).toBe(`translateY(${INSET_PX + (96 * 3) / 4}px)`);
    // The code's scroll kept it no longer.
    wait(100);
    expect(shown()).toEqual([]);
    expect(bars().length).toBe(1);
    wait(FADE_MS);
    expect(bars()).toEqual([]);
  });

  it('is not the user’s scroll when their wheel was in another box, or long ago', () => {
    wheel(el('other'));
    el('list').scrollTop = 120;
    frame();
    expect(bars()).toEqual([]);
    wheel(el('row'));
    wait(INPUT_MS + 1);
    el('list').scrollTop = 200;
    frame();
    expect(bars()).toEqual([]);
  });

  it('comes when code scrolls a box for the user’s wheel elsewhere, and says so', () => {
    // The wheel over the list moves the code block sideways, as the graph's rows move their lanes.
    wheel(el('other'));
    scrollsForUser(el('code'));
    el('code').scrollLeft = 120;
    frame();
    expect(shown().map((b) => b.dataset.axis)).toEqual(['x']);
  });

  it('comes with the keys too, and with a press that drags a selection out of the box', () => {
    el('row').dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true }));
    el('list').scrollTop = 90;
    frame();
    expect(shown().length).toBe(1);
    wait(QUIET_MS + FADE_MS);
    point('pointermove', el('row'), 150, 60, { buttons: 1 });
    el('list').scrollTop = 180;
    frame();
    expect(shown().length).toBe(1);
  });

  it('comes while the pointer is in the strip along the edge, wide, and goes soon after it left', () => {
    move(el('row'), 300 - BAND_PX + 1, 80);
    frame();
    const [bar] = shown();
    expect(bar?.hasAttribute('data-wide')).toBe(true);
    // The pointer goes through to the page: the wheel is the box's.
    expect(bar?.hasAttribute('data-live')).toBe(false);
    wait(QUIET_MS * 5);
    expect(shown().length).toBe(1);
    move(el('row'), 300 - BAND_PX - 1, 80);
    frame();
    expect(bar?.hasAttribute('data-wide')).toBe(false);
    wait(LEAVE_MS);
    frame();
    expect(shown()).toEqual([]);
  });

  it('is stronger while the pointer is over its thumb', () => {
    move(el('row'), 295, 80);
    frame();
    move(el('row'), 295, 80);
    frame();
    const [bar] = shown();
    // The thumb is at the top: 25 px from 2 px down.
    expect(bar?.hasAttribute('data-over')).toBe(false);
    move(el('row'), 295, 60);
    frame();
    expect(bar?.hasAttribute('data-over')).toBe(true);
  });

  it('is never there for a box whose content all shows, nor while a press drags something of the page', () => {
    move(el('line'), 595, 80);
    frame();
    expect(bars()).toEqual([]);
    point('pointermove', el('row'), 295, 80, { buttons: 1 });
    frame();
    expect(bars()).toEqual([]);
  });

  it('of the innermost box comes where boxes are inside each other, and the outer one’s at its own edge', () => {
    // The bottom edge of the code block, which scrolls sideways inside the list.
    move(el('word'), 150, 138);
    frame();
    expect(shown().map((b) => b.dataset.axis)).toEqual(['x']);
    expect(shown()[0]?.style.transform).toBe(`translate(100px, ${140 - BAND_PX}px)`);
    move(el('row'), 296, 120);
    frame();
    wait(LEAVE_MS);
    frame();
    expect(shown().map((b) => b.dataset.axis)).toEqual(['y']);
  });

  it('is cut where something else lies over its box, and drawn nowhere when all of it is covered', async () => {
    const menu = el('other');
    shows = (x, y) => (y >= 110 ? menu : el('list'));
    move(el('row'), 296, 80);
    frame();
    const [bar] = shown();
    expect(bar?.style.clipPath).toBe('polygon(0 0px, 100% 0px, 100% 60px, 0 60px)');
    expect(bar?.hasAttribute('data-covered')).toBe(false);

    // What a portal leaves in the body as it goes covers nothing: the bar is not cut again.
    shows = () => menu;
    document.body.append(document.createComment(''), document.createTextNode(''));
    await vi.advanceTimersByTimeAsync(40);
    expect(bar?.hasAttribute('data-covered')).toBe(false);

    // A dialog comes over all of it.
    document.body.append(document.createElement('div'));
    await vi.advanceTimersByTimeAsync(40);
    expect(bar?.hasAttribute('data-covered')).toBe(true);
  });

  it('is not there for a box that says all it holds shows, though it scrolls: by the pointer, the wheel or a shown one', () => {
    const list = el('list');
    list.setAttribute('data-no-scroll-bar', '');
    move(el('row'), 296, 80);
    frame();
    wheel(el('row'));
    list.scrollTop = 40;
    frame();
    expect(bars()).toEqual([]);
    // One that showed goes as soon as its box says so.
    list.removeAttribute('data-no-scroll-bar');
    wheel(el('row'));
    list.scrollTop = 80;
    frame();
    expect(shown()).toHaveLength(1);
    list.setAttribute('data-no-scroll-bar', '');
    list.scrollTop = 0;
    frame();
    expect(bars()).toEqual([]);
  });

  it('of a box that a terminal draws itself is not drawn', () => {
    document.body.insertAdjacentHTML(
      'beforeend',
      '<div class="xterm"><div id="viewport" style="overflow-y: scroll"><span id="cell">$</span></div></div>',
    );
    lay('viewport', { x: 700, y: 50, w: 200, h: 100, high: 1000 });
    move(el('cell'), 895, 80);
    frame();
    expect(bars()).toEqual([]);
  });
});

describe('the thumb', () => {
  /** The pointer in the list's strip, its bar wide. */
  const engage = () => {
    move(el('row'), 296, 60);
    frame();
    const [bar] = shown();
    if (!bar) throw new Error('no bar');
    return bar;
  };

  it('dragged, scrolls the box in proportion, and the page hears none of it', () => {
    const bar = engage();
    const page = vi.fn();
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'mousedown', 'click'])
      document.addEventListener(type, page, true);
    point('pointerdown', el('row'), 296, 60, { button: 0, buttons: 1 });
    expect(bar.hasAttribute('data-held')).toBe(true);
    expect(bar.hasAttribute('data-live')).toBe(true);
    // 72 px of room for 300 px of scrolling.
    point('pointermove', el('row'), 296, 60 + 36, { buttons: 1 });
    expect(el('list').scrollTop).toBe(150);
    point('pointermove', el('row'), 296, 60 + 500, { buttons: 1 });
    expect(el('list').scrollTop).toBe(300);
    point('pointerup', bar, 296, 560);
    el('row').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(page).not.toHaveBeenCalled();
    expect(bar.hasAttribute('data-held')).toBe(false);
    // The press ended: the next click is the page's.
    point('pointerdown', el('row'), 150, 80, { button: 0, buttons: 1 });
    expect(page).toHaveBeenCalledTimes(1);
  });

  it('stays while dragged, wherever the pointer goes, and goes soon after it is let go', () => {
    const bar = engage();
    point('pointerdown', el('row'), 296, 60, { button: 0, buttons: 1 });
    point('pointermove', el('other'), 900, 900, { buttons: 1 });
    frame();
    wait(QUIET_MS * 3);
    expect(bar.hasAttribute('data-shown')).toBe(true);
    point('pointerup', bar, 900, 900);
    frame();
    wait(LEAVE_MS + QUIET_MS);
    expect(bar.hasAttribute('data-shown')).toBe(false);
  });

  it('pages the box toward a press beside it, and again while it is held, until it reaches the pointer', () => {
    engage();
    point('pointerdown', el('row'), 296, 140, { button: 0, buttons: 1 });
    expect(el('list').scrollTop).toBe(PAGE * 100);
    frame();
    wait(HOLD_MS);
    frame();
    expect(el('list').scrollTop).toBe(2 * PAGE * 100);
    for (let i = 0; i < 10; i++) {
      wait(REPEAT_MS);
      frame();
    }
    // The thumb is under the pointer now (or at the end): no more pages.
    const at = el('list').scrollTop;
    wait(REPEAT_MS * 4);
    expect(el('list').scrollTop).toBe(at);
    expect(at).toBeGreaterThan(2 * PAGE * 100);
  });

  it('takes no press while the pointer is outside the strip', () => {
    const page = vi.fn();
    document.addEventListener('pointerdown', page, true);
    engage();
    move(el('row'), 200, 60);
    frame();
    point('pointerdown', el('row'), 200, 60, { button: 0, buttons: 1 });
    expect(page).toHaveBeenCalledTimes(1);
    expect(el('list').scrollTop).toBe(0);
  });
});
