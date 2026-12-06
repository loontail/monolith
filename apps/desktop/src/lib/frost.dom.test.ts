// Where what paints the panes' frost stands on the window: a rule per element in a sheet of its own,
// for each one that stands still while what is under it scrolls, read again when one comes or goes;
// a gutter placed on its own style while its scroller is scrolled sideways.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sideScroll } from './components/ui/scrollEdge';
import { anchorFrost, FROST_ATTRIBUTE, placeFrost, placeRule, standsStill } from './frost';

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

const sheet = () => document.head.querySelector('style[data-frost-places]')?.textContent ?? null;
/** The number of the rule that places `el`. */
const ruleOf = (el: Element) => {
  const id = Number(el.getAttribute(FROST_ATTRIBUTE) ?? Number.NaN);
  if (!Number.isInteger(id) || id === 0) throw new Error(`${el.outerHTML} has no place`);
  return id;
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
  </div>
  <div class="surface-ground" data-testid="outside"></div>`;

describe('what may paint the frost', () => {
  it('is a pane, the side bar’s and the dock’s, and what in an island stands still on the window', () => {
    const at = build(PANE);
    for (const name of ['side', 'island', 'head', 'foot', 'well'])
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
    vi.restoreAllMocks();
  });

  const play = () => {
    for (const frame of frames.splice(0)) frame(0);
  };

  it('writes each one’s place on the window as a rule of its own, and none for what moves', () => {
    const at = build(PANE);
    put(at('side'), 8, 44);
    put(at('island'), 256, 44);
    put(at('head'), 256, 44);
    put(at('foot'), 1056, 671.5);
    put(at('well'), 256, 600.25);
    stop = anchorFrost(document.documentElement);
    for (const name of ['side', 'island', 'head', 'foot', 'well']) {
      const el = at(name);
      expect(sheet(), name).toContain(placeRule(ruleOf(el), el.getBoundingClientRect()));
    }
    expect(sheet()).toContain('--frost-x:1056.0000px;--frost-y:671.5000px');
    expect(at('moving').hasAttribute(FROST_ATTRIBUTE)).toBe(false);
    expect(at('outside').hasAttribute(FROST_ATTRIBUTE)).toBe(false);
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
    const id = ruleOf(view);
    expect(sheet()).toContain(placeRule(id, { left: 300, top: 88 }));
    view.remove();
    await tick();
    expect(view.hasAttribute(FROST_ATTRIBUTE)).toBe(false);
    expect(sheet()).not.toContain(`"${id}"`);
  });

  it('takes in an element that becomes an island', async () => {
    const at = build(PANE);
    stop = anchorFrost(document.documentElement);
    const outside = at('outside');
    outside.setAttribute('data-island', '');
    put(outside, 40, 50);
    await tick();
    expect(sheet()).toContain(placeRule(ruleOf(outside), { left: 40, top: 50 }));
  });

  it('reads the places again at the frame after a scroller with one of them in it scrolls', () => {
    const at = build(PANE);
    put(at('foot'), 1056, 671);
    stop = anchorFrost(document.documentElement);
    put(at('foot'), 1056, 600);
    at('rows').dispatchEvent(new Event('scroll'));
    play();
    expect(sheet()).toContain(placeRule(ruleOf(at('foot')), { left: 1056, top: 600 }));
  });

  it('stops: no sheet, no marks', () => {
    const at = build(PANE);
    stop = anchorFrost(document.documentElement);
    stop();
    stop = null;
    expect(sheet()).toBeNull();
    expect(at('island').hasAttribute(FROST_ATTRIBUTE)).toBe(false);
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
