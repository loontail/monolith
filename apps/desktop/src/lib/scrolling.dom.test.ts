// A box's scroll bar shows while it scrolls and for a second after, then fades; nothing else of the
// page is touched, and the listener costs a scroll nothing.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FADE_STEPS, followScrolling, QUIET_MS, SCROLLING_ATTRIBUTE, STEP_MS } from './scrolling';

let stop: () => void = () => {};
const el = (id: string) => document.getElementById(id) as HTMLElement;
const mark = (id: string) => el(id).getAttribute(SCROLLING_ATTRIBUTE);
const scroll = (id: string) => el(id).dispatchEvent(new Event('scroll'));
const wait = (ms: number) => vi.advanceTimersByTime(ms);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  document.body.innerHTML = '<div id="list"><div id="inner"></div></div><div id="other"></div>';
  stop = followScrolling();
});

afterEach(() => {
  stop();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('a box that scrolls', () => {
  it('is marked until a second after its last scroll, then fades in steps and is unmarked', () => {
    scroll('list');
    expect([mark('list'), mark('inner'), mark('other')]).toEqual(['', null, null]);
    wait(QUIET_MS - 100);
    scroll('list');
    wait(QUIET_MS - 1);
    expect(mark('list')).toBe('');
    const seen: (string | null)[] = [];
    for (let i = 0; i <= FADE_STEPS.length; i++) {
      wait(i === 0 ? 1 : STEP_MS);
      seen.push(mark('list'));
    }
    expect(seen).toEqual(['3', '2', '1', null]);
  });

  it('shows in full again when it scrolls while its thumb fades', () => {
    scroll('list');
    wait(QUIET_MS + STEP_MS);
    expect(mark('list')).toBe('2');
    scroll('list');
    expect(mark('list')).toBe('');
    wait(QUIET_MS + STEP_MS * FADE_STEPS.length);
    expect(mark('list')).toBeNull();
  });

  it('goes at once with less motion', () => {
    stop();
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduced-motion') }));
    stop = followScrolling();
    scroll('list');
    wait(QUIET_MS);
    expect(mark('list')).toBeNull();
  });

  it('is unmarked when the page stops following, and later scrolls mark nothing', () => {
    scroll('list');
    scroll('other');
    wait(QUIET_MS);
    stop();
    expect([mark('list'), mark('other')]).toEqual([null, null]);
    scroll('list');
    wait(QUIET_MS);
    expect(mark('list')).toBeNull();
  });

  it('is heard once, before the page, without holding the scroll up', () => {
    stop();
    const add = vi.spyOn(document, 'addEventListener');
    stop = followScrolling();
    expect(add.mock.calls.filter(([type]) => type === 'scroll').map(([, , options]) => options)).toEqual([
      { capture: true, passive: true },
    ]);
  });
});
