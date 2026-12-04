// @vitest-environment happy-dom
// The glass's look is always drawn but under forced colours; the frame lets the system's material
// through while the window is active and the system lets windows be transparent, and is opaque in
// every other case.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { followGlass, glassLook, toldReduced, type GlassFacts, type GlassFollow } from './glass';

const SHOWS: GlassFacts = { material: true, reduced: false, forced: false, active: true };

describe('what of the glass is drawn', () => {
  it('lets the material through in an active window that may be transparent', () => {
    expect(glassLook(SHOWS)).toEqual({ glass: true, seeThrough: true });
  });

  it('keeps the look over an opaque frame without a material, inactive or with less transparency', () => {
    for (const facts of [
      { ...SHOWS, material: false },
      { ...SHOWS, active: false },
      { ...SHOWS, reduced: true },
      { ...SHOWS, material: false, active: false, reduced: true },
    ])
      expect(glassLook(facts)).toEqual({ glass: true, seeThrough: false });
  });

  it('draws none of it under forced colours', () => {
    expect(glassLook({ ...SHOWS, forced: true })).toEqual({ glass: false, seeThrough: false });
    expect(glassLook({ ...SHOWS, material: false, forced: true })).toEqual({
      glass: false,
      seeThrough: false,
    });
  });
});

/** A media feature that can change. */
class Feature {
  matches = false;
  #listeners = new Set<() => void>();
  addEventListener(_: string, on: () => void) {
    this.#listeners.add(on);
  }
  removeEventListener(_: string, on: () => void) {
    this.#listeners.delete(on);
  }
  set(on: boolean) {
    this.matches = on;
    for (const listener of this.#listeners) listener();
  }
}

describe('the glass on the root element', () => {
  const root = () => document.documentElement;
  let reduced: Feature;
  let forced: Feature;
  let tell: ((reduced: boolean) => void) | null;
  let followed: GlassFollow | null;
  let engine: boolean;

  const follow = () => {
    followed = followGlass(root(), {
      media: (query) =>
        (query.includes('reduced-transparency') ? reduced : forced) as unknown as MediaQueryList,
      engine: () => engine,
      listen: (on) => {
        tell = on;
        return Promise.resolve(() => (tell = null));
      },
    });
    return followed;
  };
  const glass = () => root().hasAttribute('data-glass');
  const seeThrough = () => root().hasAttribute('data-see-through');

  beforeEach(() => {
    reduced = new Feature();
    forced = new Feature();
    tell = null;
    followed = null;
    engine = false;
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  });

  afterEach(() => {
    followed?.stop();
    vi.restoreAllMocks();
    vi.useRealTimers();
    delete root().dataset.material;
    delete root().dataset.reduceTransparency;
  });

  it('lets the material through where look.js said it is there, and never without it', () => {
    follow();
    expect([glass(), seeThrough()]).toEqual([true, false]);
    followed?.stop();
    root().dataset.material = '';
    follow();
    expect([glass(), seeThrough()]).toEqual([true, true]);
  });

  it('keeps the rims with Windows’ Transparency effects off, over an opaque frame', () => {
    root().dataset.material = '';
    reduced.set(true);
    follow();
    expect(glass()).toBe(true);
    expect(seeThrough()).toBe(false);
  });

  it('follows Windows’ Transparency effects and forced colours as they change', () => {
    root().dataset.material = '';
    follow();
    reduced.set(true);
    expect([glass(), seeThrough()]).toEqual([true, false]);
    reduced.set(false);
    expect([glass(), seeThrough()]).toEqual([true, true]);
    forced.set(true);
    expect([glass(), seeThrough()]).toEqual([false, false]);
    forced.set(false);
    expect([glass(), seeThrough()]).toEqual([true, true]);
  });

  it('takes macOS’s Reduce transparency from the core, over the media feature WebKit lacks', async () => {
    root().dataset.material = '';
    root().dataset.reduceTransparency = 'true';
    follow();
    expect([glass(), seeThrough()]).toEqual([true, false]);
    await Promise.resolve();
    tell?.(false);
    expect(root().dataset.reduceTransparency).toBe('false');
    expect(seeThrough()).toBe(true);
    // The core's word wins: the media feature says nothing there.
    reduced.set(true);
    expect(seeThrough()).toBe(true);
    tell?.(true);
    expect([glass(), seeThrough()]).toEqual([true, false]);
  });

  it('reads what the core said as true, false or nothing', () => {
    expect(toldReduced(root())).toBeNull();
    root().dataset.reduceTransparency = 'true';
    expect(toldReduced(root())).toBe(true);
    root().dataset.reduceTransparency = 'false';
    expect(toldReduced(root())).toBe(false);
  });

  it('makes the frame opaque while the window is inactive, not while the keys are in a frame or the browser pane', () => {
    vi.useFakeTimers();
    root().dataset.material = '';
    follow();
    // Another window has the user: the rims stay.
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    window.dispatchEvent(new Event('blur'));
    vi.runAllTimers();
    expect([glass(), seeThrough()]).toEqual([true, false]);
    window.dispatchEvent(new Event('focus'));
    expect(seeThrough()).toBe(true);
    // The keys go into a viewer's frame: the document still has the focus.
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    window.dispatchEvent(new Event('blur'));
    vi.runAllTimers();
    expect(seeThrough()).toBe(true);
    // A page of the browser pane takes them: the document has lost it, the window has not.
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    engine = true;
    window.dispatchEvent(new Event('blur'));
    vi.runAllTimers();
    expect(seeThrough()).toBe(true);
    engine = false;
    followed?.update();
    expect([glass(), seeThrough()]).toEqual([true, false]);
  });

  it('takes the glass away and stops listening when it stops', async () => {
    root().dataset.material = '';
    follow();
    await Promise.resolve();
    expect([glass(), seeThrough()]).toEqual([true, true]);
    followed?.stop();
    followed = null;
    expect([glass(), seeThrough()]).toEqual([false, false]);
    expect(tell).toBeNull();
    reduced.set(false);
    expect([glass(), seeThrough()]).toEqual([false, false]);
  });
});
