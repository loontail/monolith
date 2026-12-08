// Where what paints the panes' frost stands on the window: written on each element's own style, for
// each one that stands still while what is under it scrolls, read again (all, then written) when one
// comes or goes and when a move of the app's own that holds one ends, not read while it stands in a
// view kept behind another tab, and written again when a component writes the element's whole style;
// a gutter placed on its own style while its scroller is scrolled sideways.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sideScroll } from './components/ui/scrollEdge';
import { anchorFrost, FROST_SETTLE, placeFrost, standsStill } from './frost';

/** Puts `el` at a box on the window. */
function put(el: Element, left: number, top: number, width = 100, height = 40): void {
  el.getBoundingClientRect = () => DOMRect.fromRect({ x: left, y: top, width, height });
}

/** Builds `html` in the body and returns what finds the element `name` (`data-testid`) in it. */
function build(html: string): (name: string) => HTMLElement {
  document.body.innerHTML = html;
  return (name) => {
    const el = document.querySelector<HTMLElement>(`[data-testid="${name}"]`);
    if (!el) throw new Error(`no ${name}`);
    return el;
  };
}

/** Where `el` stands as its own style says: `x, y`, or '' while it has no place. */
const placeOf = (el: HTMLElement) => {
  const [x, y] = ['--frost-x', '--frost-y'].map((p) => el.style.getPropertyValue(p));
  return x || y ? `${x}, ${y}` : '';
};
const tick = () => new Promise((done) => setTimeout(done, 0));

const PANE = `
  <div data-side-pane data-testid="side"></div>
  <div data-island data-testid="island">
    <div data-pane-head data-over data-testid="head"></div>
    <div class="overflow-y-auto" data-testid="rows">
      <div class="surface-ground" data-testid="moving"></div>
      <div class="sticky bottom-0 surface-own" data-testid="foot"></div>
    </div>
    <div class="surface-side" data-testid="well"></div>
    <div data-dock data-testid="dock"></div>
  </div>
  <div class="surface-ground" data-testid="outside"></div>`;

describe('what may paint the frost', () => {
  it('is a pane, the side bar’s and the dock’s, and what in an island stands still on the window', () => {
    const at = build(PANE);
    for (const name of ['side', 'island', 'head', 'foot', 'well', 'dock'])
      expect(standsStill(at(name)), name).toBe(true);
  });

  it('is not what moves with a scroller, nor a ground outside an island', () => {
    const at = build(PANE);
    expect(standsStill(at('moving'))).toBe(false);
    expect(standsStill(at('outside'))).toBe(false);
    expect(standsStill(at('rows'))).toBe(false);
  });
});

describe('the places of the frost', () => {
  let stop: (() => void) | null = null;
  let frames: FrameRequestCallback[];

  beforeEach(() => {
    frames = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) => frames.push(frame));
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
  });

  afterEach(() => {
    stop?.();
    stop = null;
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    vi.restoreAllMocks();
  });

  const play = () => {
    for (const frame of frames.splice(0)) frame(0);
  };

  it('writes each one’s place on the window on its own style, and none on what moves', () => {
    const at = build(PANE);
    put(at('side'), 8, 44);
    put(at('island'), 256, 44);
    put(at('head'), 256, 44);
    put(at('foot'), 1056, 671.5);
    put(at('well'), 256, 600.25);
    put(at('dock'), 480, 700);
    stop = anchorFrost(document.documentElement);
    expect(placeOf(at('side'))).toBe('8.0000px, 44.0000px');
    expect(placeOf(at('island'))).toBe('256.0000px, 44.0000px');
    expect(placeOf(at('foot'))).toBe('1056.0000px, 671.5000px');
    expect(placeOf(at('well'))).toBe('256.0000px, 600.2500px');
    expect(placeOf(at('dock'))).toBe('480.0000px, 700.0000px');
    expect(placeOf(at('moving'))).toBe('');
    expect(placeOf(at('outside'))).toBe('');
    // No sheet of rules: WebKit would style the whole document again at each change of one.
    expect(document.head.querySelector('style')).toBeNull();
  });

  it('reads every place before it writes one', () => {
    const at = build(PANE);
    const log: string[] = [];
    for (const name of ['side', 'island', 'head', 'dock']) {
      const el = at(name);
      el.getBoundingClientRect = () => {
        log.push(`read ${name}`);
        return DOMRect.fromRect({ x: 10, y: 20, width: 100, height: 40 });
      };
      const set = el.style.setProperty.bind(el.style);
      el.style.setProperty = (property: string, value: string | null) => {
        log.push(`write ${name}`);
        set(property, value);
      };
    }
    stop = anchorFrost(document.documentElement);
    const lastRead = log.findLastIndex((entry) => entry.startsWith('read'));
    const firstWrite = log.findIndex((entry) => entry.startsWith('write'));
    expect(firstWrite).toBeGreaterThan(lastRead);
    expect(log.filter((entry) => entry === 'read dock')).toHaveLength(1);
  });

  it('places one that comes before its frame is drawn, and forgets one that goes', async () => {
    const at = build(PANE);
    stop = anchorFrost(document.documentElement);
    const island = at('island');
    const view = document.createElement('div');
    view.className = 'surface-ground';
    put(view, 300, 88);
    island.append(view);
    await tick();
    expect(placeOf(view)).toBe('300.0000px, 88.0000px');
    view.remove();
    await tick();
    // Gone, it is read no more.
    const read = vi.fn(() => DOMRect.fromRect({ x: 1, y: 1, width: 1, height: 1 }));
    view.getBoundingClientRect = read;
    window.dispatchEvent(new Event('resize'));
    at('rows').dispatchEvent(new Event('scroll'));
    play();
    expect(read).not.toHaveBeenCalled();
  });

  it('takes in an element that becomes an island', async () => {
    const at = build(PANE);
    stop = anchorFrost(document.documentElement);
    const outside = at('outside');
    outside.setAttribute('data-island', '');
    put(outside, 40, 50);
    await tick();
    expect(placeOf(outside)).toBe('40.0000px, 50.0000px');
  });

  it('reads the places again at the frame after a scroller with one of them in it scrolls', () => {
    const at = build(PANE);
    put(at('foot'), 1056, 671);
    stop = anchorFrost(document.documentElement);
    put(at('foot'), 1056, 600);
    at('rows').dispatchEvent(new Event('scroll'));
    play();
    expect(placeOf(at('foot'))).toBe('1056.0000px, 600.0000px');
  });

  it('reads the places again at the frame after a move of the app’s own that holds one ends', () => {
    const at = build(PANE);
    put(at('foot'), 1056, 671);
    stop = anchorFrost(document.documentElement);
    // Read while a column it is in was drawn 42 px aside, on its way.
    put(at('foot'), 1098, 671);
    at('rows').dispatchEvent(new Event('scroll'));
    play();
    expect(placeOf(at('foot'))).toBe('1098.0000px, 671.0000px');
    // The column stands where it is laid out: the place follows it.
    put(at('foot'), 1056, 671);
    at('rows').dispatchEvent(new Event(FROST_SETTLE, { bubbles: true }));
    play();
    expect(placeOf(at('foot'))).toBe('1056.0000px, 671.0000px');
    // A move that holds none of them reads nothing.
    const read = vi.fn(() => DOMRect.fromRect({ x: 1, y: 1, width: 1, height: 1 }));
    at('foot').getBoundingClientRect = read;
    at('moving').dispatchEvent(new Event(FROST_SETTLE, { bubbles: true }));
    play();
    expect(read).not.toHaveBeenCalled();
  });

  it('writes a place again where a component wrote the element’s whole style', async () => {
    const at = build(PANE);
    put(at('island'), 256, 44);
    stop = anchorFrost(document.documentElement);
    at('island').setAttribute('style', 'left: 320px');
    await tick();
    expect(at('island').style.left).toBe('320px');
    expect(placeOf(at('island'))).toBe('256.0000px, 44.0000px');
  });

  it('reads nothing in a view kept behind another tab, and places it as it shows', async () => {
    const at = build(`
      <div data-island data-tab-view="git" inert data-testid="kept">
        <div data-pane-head data-over data-testid="head"></div>
      </div>`);
    const read = vi.fn(() => DOMRect.fromRect({ x: 256, y: 44, width: 900, height: 44 }));
    at('head').getBoundingClientRect = read;
    stop = anchorFrost(document.documentElement);
    expect(read).not.toHaveBeenCalled();
    expect(placeOf(at('head'))).toBe('');
    at('kept').removeAttribute('inert');
    await tick();
    expect(read).toHaveBeenCalled();
    expect(placeOf(at('head'))).toBe('256.0000px, 44.0000px');
  });

  it('stops: no place left on any style', () => {
    const at = build(PANE);
    stop = anchorFrost(document.documentElement);
    expect(placeOf(at('island'))).not.toBe('');
    stop();
    stop = null;
    expect(placeOf(at('island'))).toBe('');
    expect(placeOf(at('dock'))).toBe('');
  });

  it('puts a gutter at its place on its own style', () => {
    const at = build('<span data-gutter data-testid="gutter"></span>');
    put(at('gutter'), 270.5, -1200);
    placeFrost(at('gutter'));
    expect(at('gutter').style.getPropertyValue('--frost-x')).toBe('270.5000px');
    expect(at('gutter').style.getPropertyValue('--frost-y')).toBe('-1200.0000px');
  });

  it('places a scroller’s gutters while it is scrolled sideways, as it scrolls', () => {
    const at = build(`
      <div class="overflow-auto" data-testid="scroller">
        <div><span data-gutter data-testid="one"></span></div>
        <div><span data-gutter data-testid="two"></span></div>
      </div>`);
    const scroller = at('scroller');
    put(at('one'), 300, 100);
    put(at('two'), 300, 120);
    const done = sideScroll(scroller) as () => void;
    play();
    expect(at('one').style.getPropertyValue('--frost-y')).toBe('');
    scroller.scrollLeft = 40;
    scroller.dispatchEvent(new Event('scroll'));
    play();
    expect(scroller.hasAttribute('data-scrolled-x')).toBe(true);
    expect(at('two').style.getPropertyValue('--frost-y')).toBe('120.0000px');
    // Scrolled down, the rows move up.
    put(at('one'), 300, 60);
    put(at('two'), 300, 80);
    scroller.dispatchEvent(new Event('scroll'));
    play();
    expect(at('one').style.getPropertyValue('--frost-y')).toBe('60.0000px');
    expect(at('two').style.getPropertyValue('--frost-y')).toBe('80.0000px');
    done();
    expect(scroller.hasAttribute('data-scrolled-x')).toBe(false);
  });
});
