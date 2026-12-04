// @vitest-environment happy-dom
// The glass shows over the system's material while the window is active and the system lets windows
// be transparent; every other case is the solid frame.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { followGlass, glassShows, toldReduced, type GlassFacts, type GlassFollow } from './glass';

const SHOWS: GlassFacts = { material: true, reduced: false, forced: false, active: true };

describe('whether the glass shows', () => {
  it('shows over a material in an active window that may be transparent', () => {
    expect(glassShows(SHOWS)).toBe(true);
  });

  it('is the solid frame without a material, inactive, with less transparency or forced colours', () => {
    expect(glassShows({ ...SHOWS, material: false })).toBe(false);
    expect(glassShows({ ...SHOWS, active: false })).toBe(false);
    expect(glassShows({ ...SHOWS, reduced: true })).toBe(false);
    expect(glassShows({ ...SHOWS, forced: true })).toBe(false);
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

  it('shows where look.js said the material is there, and never without it', () => {
    follow();
    expect(glass()).toBe(false);
    followed?.stop();
    root().dataset.material = '';
    follow();
    expect(glass()).toBe(true);
  });

  it('follows Windows’ Transparency effects and forced colours as they change', () => {
    root().dataset.material = '';
    follow();
    reduced.set(true);
    expect(glass()).toBe(false);
    reduced.set(false);
    expect(glass()).toBe(true);
    forced.set(true);
    expect(glass()).toBe(false);
  });

  it('takes macOS’s Reduce transparency from the core, over the media feature WebKit lacks', async () => {
    root().dataset.material = '';
    root().dataset.reduceTransparency = 'true';
    follow();
    expect(glass()).toBe(false);
    await Promise.resolve();
    tell?.(false);
    expect(root().dataset.reduceTransparency).toBe('false');
    expect(glass()).toBe(true);
    // The core's word wins: the media feature says nothing there.
    reduced.set(true);
    expect(glass()).toBe(true);
    tell?.(true);
    expect(glass()).toBe(false);
  });

  it('reads what the core said as true, false or nothing', () => {
    expect(toldReduced(root())).toBeNull();
    root().dataset.reduceTransparency = 'true';
    expect(toldReduced(root())).toBe(true);
    root().dataset.reduceTransparency = 'false';
    expect(toldReduced(root())).toBe(false);
  });

  it('goes solid while the window is inactive, not while the keys are in a frame or the browser pane', () => {
    vi.useFakeTimers();
    root().dataset.material = '';
    follow();
    // Another window has the user.
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    window.dispatchEvent(new Event('blur'));
    vi.runAllTimers();
    expect(glass()).toBe(false);
    window.dispatchEvent(new Event('focus'));
    expect(glass()).toBe(true);
    // The keys go into a viewer's frame: the document still has the focus.
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    window.dispatchEvent(new Event('blur'));
    vi.runAllTimers();
    expect(glass()).toBe(true);
    // A page of the browser pane takes them: the document has lost it, the window has not.
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    engine = true;
    window.dispatchEvent(new Event('blur'));
    vi.runAllTimers();
    expect(glass()).toBe(true);
    engine = false;
    followed?.update();
    expect(glass()).toBe(false);
  });

  it('takes the glass away and stops listening when it stops', async () => {
    root().dataset.material = '';
    follow();
    await Promise.resolve();
    expect(glass()).toBe(true);
    followed?.stop();
    followed = null;
    expect(glass()).toBe(false);
    expect(tell).toBeNull();
    reduced.set(false);
    expect(glass()).toBe(false);
  });
});
