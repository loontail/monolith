// A region that scrolls is a tab stop while it holds more than it shows (scroll.ts).

import { afterEach, describe, expect, it, vi } from 'vitest';
import { scrollStop, textScrollStop } from './scroll';

/** happy-dom lays nothing out: the element says how high its content is. Each look reads it. */
let over = 0;
const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => 100 + over);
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

  it('of code follows its text, once a frame: a line that grows inside an inline child makes it one', async () => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
    const block = () => {
      const el = document.createElement('pre');
      const code = document.createElement('code');
      code.textContent = 'short';
      el.append(code);
      document.body.append(el);
      return { el, code };
    };
    const { el, code } = block();
    const off = textScrollStop(el);
    expect(el.hasAttribute('tabindex')).toBe(false);
    const looks = height.mock.calls.length;
    const frames = vi.spyOn(window, 'requestAnimationFrame');
    over = 300;
    // Three changes, each seen by the observer (its records come as a microtask): one look, with
    // the next frame, not one per change.
    for (const text of [
      'claude',
      'claude plugin install',
      'claude plugin install deploy-helper@acme-tools',
    ]) {
      code.textContent = text;
      await Promise.resolve();
    }
    expect(frames).toHaveBeenCalledTimes(1);
    frames.mockRestore();
    expect(height.mock.calls.length).toBe(looks);
    expect(el.hasAttribute('tabindex')).toBe(false);
    await frame();
    expect(height.mock.calls.length).toBe(looks + 1);
    expect(el.getAttribute('tabindex')).toBe('0');
    over = 0;
    (code.firstChild as Text).data = 'short';
    await frame();
    expect(el.hasAttribute('tabindex')).toBe(false);
    if (typeof off === 'function') off();
    // A list's region does not follow the text deep inside it.
    over = 0;
    const list = block();
    const offList = scrollStop(list.el);
    over = 300;
    list.code.textContent = 'a longer line';
    await frame();
    expect(list.el.hasAttribute('tabindex')).toBe(false);
    if (typeof offList === 'function') offList();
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
