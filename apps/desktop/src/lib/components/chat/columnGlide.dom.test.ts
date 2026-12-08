// A chat's centred column glides to its new place when the right panel opening or closing beside it
// moves it, and follows any other change of its place at once; it says as its glide ends or stops
// that the frost of what it holds is placed again.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FROST_SETTLE } from '$lib/frost';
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
    this.#entry.targets.push(target);
  }
  unobserve() {}
  disconnect() {
    this.#entry.targets = [];
  }
}
/** The parent changed its size: what watches it is told. */
const resized = (box: Element) => {
  for (const { targets, told } of observers) if (targets.includes(box)) told([], {} as ResizeObserver);
};

let left = 390;
let column: HTMLElement;
let box: HTMLElement;
let animate: ReturnType<typeof vi.fn>;

beforeEach(() => {
  observers = [];
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  document.body.innerHTML = '<div data-tab-view="chat"><div id="box"><div id="column"></div></div></div>';
  box = document.getElementById('box') as HTMLElement;
  column = document.getElementById('column') as HTMLElement;
  left = 390;
  column.getBoundingClientRect = () => DOMRect.fromRect({ x: left, y: 0, width: 748, height: 40 });
  animate = vi.fn(() => ({ cancel: vi.fn(), onfinish: null }) as unknown as Animation);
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

  it('follows a resize of the window or a dragged edge at once', () => {
    const stop = glide(column);
    resized(box);
    left = 300;
    resized(box);
    expect(animate).not.toHaveBeenCalled();
    stop();
  });

  it('follows at once a move long after the panel moved (a view shown again)', () => {
    const stop = glide(column);
    resized(box);
    panelMoved(performance.now() - PANEL_MOVE_MS - 1);
    left = 256;
    resized(box);
    expect(animate).not.toHaveBeenCalled();
    stop();
  });

  it('stands still while kept behind another tab', () => {
    const stop = glide(column);
    resized(box);
    box.parentElement?.setAttribute('inert', '');
    panelMoved();
    left = 256;
    resized(box);
    expect(animate).not.toHaveBeenCalled();
    stop();
  });

  it('glides one move per move of the panel', () => {
    const stop = glide(column);
    resized(box);
    panelMoved();
    left = 256;
    resized(box);
    left = 250;
    resized(box);
    expect(animate).toHaveBeenCalledTimes(1);
    stop();
  });
});

describe('a glide and the frost', () => {
  /** The glides started, in order, and what the frost heard. */
  let glides: { cancel: ReturnType<typeof vi.fn>; onfinish: (() => void) | null }[];
  let heard: EventTarget[];
  const hear = (event: Event) => heard.push(event.target as EventTarget);

  beforeEach(() => {
    glides = [];
    heard = [];
    animate.mockImplementation(() => {
      const made = { cancel: vi.fn(), onfinish: null };
      glides.push(made);
      return made as unknown as Animation;
    });
    document.addEventListener(FROST_SETTLE, hear);
  });

  afterEach(() => document.removeEventListener(FROST_SETTLE, hear));

  it('says as it ends, bubbling from the column, that the frost of what it holds is placed again', () => {
    const stop = glide(column);
    resized(box);
    panelMoved();
    left = 256;
    resized(box);
    expect(heard).toEqual([]);
    glides[0]?.onfinish?.();
    expect(heard).toEqual([column]);
    stop();
  });

  it('says so as a glide under way stops for a move that is not the panel’s', () => {
    const stop = glide(column);
    resized(box);
    panelMoved();
    left = 256;
    resized(box);
    left = 250;
    resized(box);
    expect(glides[0]?.cancel).toHaveBeenCalled();
    expect(heard).toEqual([column]);
    stop();
  });
});
