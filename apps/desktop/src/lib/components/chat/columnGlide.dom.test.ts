// A chat's centred column glides to its new place when the right panel opening or closing beside it
// moves it, each part as its island changes its size, and follows any other change of its place at
// once; a view kept behind another tab is not read, and stands where it is laid out as it shows; a
// glide says as it ends or stops that the frost of what it holds is placed again.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FROST_SETTLE } from '@monolith/design-system/frost';
import { glide, PANEL_MOVE_MS, panelMoved } from './columnGlide';

/** The ResizeObservers made, by what they watch, and their callbacks. */
let observers: { targets: Element[]; told: ResizeObserverCallback }[] = [];
class FakeResizeObserver {
  #entry: { targets: Element[]; told: ResizeObserverCallback };
  constructor(told: ResizeObserverCallback) {
    this.#entry = { targets: [], told };
    observers.push(this.#entry);
  }
  observe(target: Element) {
    if (!this.#entry.targets.includes(target)) this.#entry.targets.push(target);
  }
  unobserve() {}
  disconnect() {
    this.#entry.targets = [];
  }
}
/** `box` changed its size: what watches it is told. */
const resized = (box: Element) => {
  for (const { targets, told } of observers) if (targets.includes(box)) told([], {} as ResizeObserver);
};
/** What the observers watch now. */
const watched = () => observers.flatMap(({ targets }) => targets);
/** The mutation observers' records are delivered. */
const settle = () => new Promise((done) => setTimeout(done, 0));

let left = 390;
let column: HTMLElement;
let box: HTMLElement;
let island: HTMLElement;
let view: HTMLElement;
let animate: ReturnType<typeof vi.fn>;
/** The glides started, in order. */
let glides: { cancel: ReturnType<typeof vi.fn>; onfinish: (() => void) | null }[];

beforeEach(() => {
  observers = [];
  glides = [];
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  document.body.innerHTML =
    '<div data-tab-view="chat" id="view"><div data-island id="island"><div id="box"><div id="column"></div></div></div></div>';
  view = document.getElementById('view') as HTMLElement;
  island = document.getElementById('island') as HTMLElement;
  box = document.getElementById('box') as HTMLElement;
  column = document.getElementById('column') as HTMLElement;
  left = 390;
  column.getBoundingClientRect = () => DOMRect.fromRect({ x: left, y: 0, width: 748, height: 40 });
  animate = vi.fn(() => {
    const made = { cancel: vi.fn(), onfinish: null };
    glides.push(made);
    return made as unknown as Animation;
  });
  column.animate = animate as unknown as typeof column.animate;
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('a chat’s column', () => {
  it('glides from where it stood when the panel moves it', () => {
    const stop = glide(column);
    resized(box);
    panelMoved();
    left = 256;
    resized(box);
    expect(animate).toHaveBeenCalledTimes(1);
    const [frames, timing] = animate.mock.calls[0] as [Keyframe[], KeyframeAnimationOptions];
    expect(frames).toEqual([{ translate: '134px 0' }, { translate: '0 0' }]);
    expect(timing).toEqual({ duration: 240, easing: 'cubic-bezier(0.2, 0, 0, 1)' });
    stop();
  });

  it('glides as its island narrows where its parent keeps its size (a padding takes the change)', () => {
    const stop = glide(column);
    expect(watched()).toEqual(expect.arrayContaining([box, island]));
    resized(island);
    panelMoved();
    left = 190;
    resized(island);
    expect(animate).toHaveBeenCalledTimes(1);
    expect((animate.mock.calls[0] as [Keyframe[]])[0][0]).toEqual({ translate: '200px 0' });
    stop();
  });

  it('follows a resize of the window or a dragged edge at once', () => {
    const stop = glide(column);
    resized(box);
    left = 300;
    resized(box);
    expect(animate).not.toHaveBeenCalled();
    stop();
  });

  it('follows at once a move long after the panel moved', () => {
    const stop = glide(column);
    resized(box);
    panelMoved(performance.now() - PANEL_MOVE_MS - 1);
    left = 256;
    resized(box);
    expect(animate).not.toHaveBeenCalled();
    stop();
  });

  it('glides one move per move of the panel, and a move after it leaves the glide going', () => {
    const stop = glide(column);
    resized(box);
    panelMoved();
    left = 256;
    resized(box);
    left = 250;
    resized(island);
    expect(animate).toHaveBeenCalledTimes(1);
    expect(glides[0]?.cancel).not.toHaveBeenCalled();
    stop();
  });

  it('is not read while kept behind another tab, and stands where it is laid out as it shows', async () => {
    const stop = glide(column);
    resized(box);
    view.setAttribute('inert', '');
    await settle();
    expect(watched()).toEqual([]);
    const read = vi.fn(() => DOMRect.fromRect({ x: 256, y: 0, width: 748, height: 40 }));
    column.getBoundingClientRect = read;
    // The panel moved while it was hidden, just before it shows: nothing glides from before.
    panelMoved();
    view.removeAttribute('inert');
    await settle();
    expect(watched()).toEqual(expect.arrayContaining([box, island]));
    expect(read).not.toHaveBeenCalled();
    resized(box);
    resized(island);
    expect(read).toHaveBeenCalled();
    expect(animate).not.toHaveBeenCalled();
    stop();
  });

  it('is not read at all while it comes in a view that is hidden', async () => {
    view.setAttribute('inert', '');
    const stop = glide(column);
    expect(watched()).toEqual([]);
    view.removeAttribute('inert');
    await settle();
    expect(watched()).toEqual(expect.arrayContaining([box, island]));
    stop();
  });
});

describe('a glide and the frost', () => {
  it('says as it ends, bubbling from the part, that the frost of what it holds is placed again', () => {
    const heard: EventTarget[] = [];
    const hear = (event: Event) => heard.push(event.target as EventTarget);
    document.addEventListener(FROST_SETTLE, hear);
    const stop = glide(column);
    resized(box);
    panelMoved();
    left = 256;
    resized(box);
    expect(heard).toEqual([]);
    glides[0]?.onfinish?.();
    expect(heard).toEqual([column]);
    document.removeEventListener(FROST_SETTLE, hear);
    stop();
  });

  it('says so as a glide under way stops: the view hides', async () => {
    const heard: EventTarget[] = [];
    const hear = (event: Event) => heard.push(event.target as EventTarget);
    document.addEventListener(FROST_SETTLE, hear);
    const stop = glide(column);
    resized(box);
    panelMoved();
    left = 256;
    resized(box);
    view.setAttribute('inert', '');
    await settle();
    expect(glides[0]?.cancel).toHaveBeenCalled();
    expect(heard).toEqual([column]);
    document.removeEventListener(FROST_SETTLE, hear);
    stop();
  });
});
