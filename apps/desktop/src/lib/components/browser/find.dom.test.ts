// The Find strip (docs/design/redesign/browser.md 2.7): it opens with the focus, its keys step and
// close, and it never takes the focus back from the page.

import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notConnectedBrowser, useBrowserPort, type BrowserPort } from '$lib/browser/port';
import { Page } from '$lib/browser/store.svelte';
import { browser } from '$lib/stores';
import FindStrip from './FindStrip.svelte';

let strip: Record<string, unknown> | null = null;
let focus: ReturnType<typeof vi.fn>;

beforeEach(() => {
  focus = vi.fn(async () => ({ status: 'ok' as const, data: null }));
  useBrowserPort({ ...notConnectedBrowser, focus } as BrowserPort);
});
afterEach(async () => {
  if (strip) await unmount(strip);
  strip = null;
  browser.focusedTab = null;
  document.body.innerHTML = '';
  useBrowserPort(notConnectedBrowser);
  vi.restoreAllMocks();
});

async function open(text: string, count: number | null = 0) {
  const page = new Page('browser:1', { kind: 'private' }, null);
  page.tab = 7;
  page.find = { text, active: count ? 1 : 0, count };
  strip = mount(FindStrip, { target: document.body, props: { page, find: page.find } });
  flushSync();
  await tick();
  const input = document.querySelector<HTMLInputElement>('[data-browser-find-text]');
  if (!input) throw new Error('no field');
  return { page, input };
}

const key = (input: HTMLElement, name: string, shiftKey = false) => {
  const event = new KeyboardEvent('keydown', { key: name, shiftKey, bubbles: true, cancelable: true });
  input.dispatchEvent(event);
  return event;
};

describe('the Find strip', () => {
  it('opens with the focus and its text selected', async () => {
    const { input } = await open('needle', 12);
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 6]);
    expect(document.querySelector('[data-browser-find-count]')?.textContent?.trim()).toBe('1 of 12');
    expect(focus).not.toHaveBeenCalled();
  });

  it('takes the focus out of the page once, and leaves it there when the user goes back', async () => {
    browser.focusedTab = 7;
    const { input } = await open('');
    expect(focus.mock.calls).toEqual([[null]]);
    browser.focusedTab = null;
    input.blur();
    // A click in the page.
    browser.focusedTab = 7;
    flushSync();
    await tick();
    expect(focus.mock.calls).toEqual([[null]]);
    expect(document.activeElement).not.toBe(input);
  });

  it('steps with Enter and closes with Escape, which goes no further', async () => {
    const step = vi.spyOn(browser, 'findStep').mockImplementation(() => {});
    const close = vi.spyOn(browser, 'closeFind').mockImplementation(() => {});
    const outside = vi.fn();
    document.addEventListener('keydown', outside);
    const { input } = await open('needle', 3);
    key(input, 'Enter');
    key(input, 'Enter', true);
    expect(step.mock.calls).toEqual([
      ['browser:1', 1],
      ['browser:1', -1],
    ]);
    expect(key(input, 'Escape').defaultPrevented).toBe(true);
    expect(close.mock.calls).toEqual([['browser:1']]);
    expect(focus.mock.calls, 'the page has the focus').toEqual([[7]]);
    expect(outside).not.toHaveBeenCalled();
    key(input, 'a');
    expect(outside).toHaveBeenCalledTimes(1);
    document.removeEventListener('keydown', outside);
  });

  it('says what there is, and steps only through something', async () => {
    const { input } = await open('zebra');
    expect(document.querySelector('[data-browser-find-count]')?.textContent?.trim()).toBe('No results');
    const steps = [...document.querySelectorAll<HTMLButtonElement>('button')].slice(0, 2);
    expect(steps.map((b) => b.disabled)).toEqual([true, true]);
    const find = vi.spyOn(browser, 'find').mockImplementation(() => {});
    input.value = 'zeb';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(find.mock.calls).toEqual([['browser:1', 'zeb']]);
    expect(input.maxLength).toBe(256);
  });

  it('says nothing while the engine has not answered, and steps at once', async () => {
    const step = vi.spyOn(browser, 'findStep').mockImplementation(() => {});
    await open('zebra', null);
    expect(document.querySelector('[data-browser-find-count]')?.textContent?.trim()).toBe('');
    const steps = [...document.querySelectorAll<HTMLButtonElement>('button')].slice(0, 2);
    expect(steps.map((b) => b.disabled)).toEqual([false, false]);
    steps[1]?.click();
    expect(step.mock.calls).toEqual([['browser:1', 1]]);
  });
});
