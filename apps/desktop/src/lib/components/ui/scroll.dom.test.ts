// A region that scrolls is a tab stop while it holds more than it shows (scroll.ts).

import { afterEach, describe, expect, it, vi } from 'vitest';
import { scrollStop } from './scroll';

/** happy-dom lays nothing out: the element says how high its content is. */
let over = 0;
vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => 100 + over);
vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(100);

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  over = 0;
  document.body.replaceChildren();
});

describe('a region that scrolls', () => {
  it('is a tab stop exactly while it overflows, as its children come and go', async () => {
    const el = document.createElement('div');
    document.body.append(el);
    const off = scrollStop(el);
    expect(el.hasAttribute('tabindex')).toBe(false);
    over = 300;
    el.append(document.createElement('p'));
    await settle();
    expect(el.getAttribute('tabindex')).toBe('0');
    over = 0;
    el.replaceChildren();
    await settle();
    expect(el.hasAttribute('tabindex')).toBe(false);
    if (typeof off === 'function') off();
  });

  it('leaves a tab stop it did not set alone', async () => {
    const el = document.createElement('div');
    el.tabIndex = -1;
    document.body.append(el);
    over = 300;
    const off = scrollStop(el);
    expect(el.getAttribute('tabindex')).toBe('-1');
    if (typeof off === 'function') off();
    expect(el.getAttribute('tabindex')).toBe('-1');
  });

  it('is a tab stop again when a focus given for once goes (focusInstead)', async () => {
    const el = document.createElement('div');
    document.body.append(el);
    const off = scrollStop(el);
    el.tabIndex = -1;
    over = 300;
    el.append(document.createElement('p'));
    await settle();
    expect(el.getAttribute('tabindex')).toBe('-1');
    el.removeAttribute('tabindex');
    await settle();
    expect(el.getAttribute('tabindex')).toBe('0');
    if (typeof off === 'function') off();
  });
});
