// The glass is always drawn but under forced colours, and nothing else takes it away: not an
// inactive window, not the system's transparency. The root says the OS the window runs on, for what
// the glass draws otherwise on one of them.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { followGlass, glassLook, type GlassFollow } from './glass';
import { useOs } from './platform';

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

describe('the glass', () => {
  const root = () => document.documentElement;
  const glass = () => root().hasAttribute('data-glass');
  let forced: Feature;
  let reduced: Feature;
  let followed: GlassFollow | null;

  const follow = () => {
    followed = followGlass(
      root(),
      (query) => (query.includes('forced-colors') ? forced : reduced) as unknown as MediaQueryList,
    );
    return followed;
  };

  beforeEach(() => {
    forced = new Feature();
    reduced = new Feature();
    followed = null;
  });
  afterEach(() => {
    followed?.stop();
    vi.useRealTimers();
    useOs(null);
  });

  it('is drawn but under forced colours', () => {
    expect(glassLook(false)).toBe(true);
    expect(glassLook(true)).toBe(false);
  });

  it('follows forced colours as they change', () => {
    follow();
    expect(glass()).toBe(true);
    forced.set(true);
    expect(glass()).toBe(false);
    forced.set(false);
    expect(glass()).toBe(true);
  });

  it('stays in an inactive window and with less transparency asked for', () => {
    vi.useFakeTimers();
    follow();
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    window.dispatchEvent(new Event('blur'));
    vi.runAllTimers();
    reduced.set(true);
    expect(glass()).toBe(true);
    window.dispatchEvent(new Event('focus'));
    expect(glass()).toBe(true);
  });

  it('says the OS the window runs on, under forced colours too', () => {
    follow();
    expect(root().dataset.os).toBe('windows');
    followed?.stop();
    useOs('macos');
    forced.set(true);
    follow();
    expect(root().dataset.os).toBe('macos');
  });

  it('goes when it stops, and stops listening', () => {
    follow().stop();
    followed = null;
    expect(glass()).toBe(false);
    expect(root().hasAttribute('data-os')).toBe(false);
    forced.set(false);
    expect(glass()).toBe(false);
  });
});
