// The notices (docs/design/redesign/shell.md 2.15): what they look like by their kind, what closes
// them, and where they stand without a side bar.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, settle, show } from '$lib/components/ui/dom';
import { notices } from '$lib/stores';
import { NOTICE_MS } from '$lib/stores/notices.svelte';
import Notices from './Notices.svelte';
import { keepClear, NOTICE_EDGE, noticeBottom, type Box } from './notices';

const cards = () => all('[data-notice]');
const clear = () => notices.items.forEach((n) => notices.dismiss(n.id));

beforeEach(clear);
afterEach(async () => {
  vi.useRealTimers();
  clear();
  await cleanup();
});

describe('a notice', () => {
  it('is a status, an error an alert; both have a way to close them', async () => {
    notices.push('info', 'Session id copied');
    notices.push('error', 'The folder could not be opened');
    show(Notices, {});
    await settle();
    expect(cards().map((el) => [el.getAttribute('role'), el.dataset.overlay])).toEqual([
      ['status', 'notice'],
      ['alert', 'notice'],
    ]);
    const close = cards()[1]?.querySelector<HTMLElement>('button[aria-label="Close"]');
    expect(close).not.toBeNull();
    if (close) await click(close);
    expect(notices.items.map((n) => n.text)).toEqual(['Session id copied']);
  });

  it('an info goes by itself, an error does not', async () => {
    vi.useFakeTimers();
    notices.push('info', 'Session id copied');
    notices.push('error', 'The folder could not be opened');
    show(Notices, {});
    await vi.advanceTimersByTimeAsync(NOTICE_MS + 50);
    expect(notices.items.map((n) => n.text)).toEqual(['The folder could not be opened']);
    await vi.advanceTimersByTimeAsync(100 * NOTICE_MS);
    expect(notices.items).toHaveLength(1);
  });

  it('runs its action and goes', async () => {
    const run = vi.fn();
    notices.push('info', 'Archived', { action: { label: 'Undo', run } });
    show(Notices, {});
    await settle();
    const undo = all('[data-notice] button').find((el) => el.textContent?.trim() === 'Undo');
    if (!undo) throw new Error('no Undo');
    await click(undo);
    expect(run).toHaveBeenCalledTimes(1);
    expect(notices.items).toEqual([]);
  });

  it('is text, whatever it says', async () => {
    notices.push('error', '<img src=x onerror=alert(1)> failed');
    show(Notices, {});
    await settle();
    expect(document.querySelector('[data-notice] img')).toBeNull();
    expect($('[data-notice]').textContent).toContain('<img src=x onerror=alert(1)> failed');
  });
});

describe('without a side bar', () => {
  const stack = { left: 12, width: 320, height: 60 };
  const box = (left: number, top: number, right: number, bottom: number): Box => ({
    left,
    top,
    right,
    bottom,
  });

  it('they stand at the foot', () => {
    expect(noticeBottom(stack, 900, [])).toBe(NOTICE_EDGE);
    // Beside the composer of a wide window, and under one in the middle of a page.
    expect(noticeBottom(stack, 900, [box(340, 780, 1100, 884)])).toBe(NOTICE_EDGE);
    expect(noticeBottom(stack, 900, [box(70, 400, 830, 520)])).toBe(NOTICE_EDGE);
  });

  it('over the composer, and over it on the terminal', () => {
    expect(noticeBottom(stack, 560, [box(70, 440, 830, 544)])).toBe(120 + NOTICE_EDGE);
    const terminal = box(0, 690, 1440, 900);
    expect(noticeBottom(stack, 900, [terminal])).toBe(210 + NOTICE_EDGE);
    // On the terminal they would cover the composer over it.
    expect(noticeBottom(stack, 900, [terminal, box(70, 570, 830, 674)])).toBe(330 + NOTICE_EDGE);
  });

  it('at the foot when there is no room over what must not be covered', () => {
    expect(noticeBottom({ ...stack, height: 500 }, 560, [box(0, 300, 800, 560)])).toBe(NOTICE_EDGE);
  });

  it('only what shows is kept clear', () => {
    document.body.innerHTML = `<div inert><p data-keep-clear id="behind"></p></div>
      <p data-keep-clear id="shown"></p><p data-keep-clear id="hidden"></p>`;
    const sized = (id: string, width: number) =>
      vi.spyOn($(`#${id}`), 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, width, width));
    sized('behind', 100);
    sized('shown', 100);
    sized('hidden', 0);
    expect(keepClear()).toHaveLength(1);
    document.body.innerHTML = '';
  });
});
