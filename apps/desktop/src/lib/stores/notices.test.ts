// A notice goes after its time on screen: one that came while the window was in the tray is still
// there when it is shown.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOTICE_MS, NoticeStore, whileShown } from './notices.svelte';

class Page extends EventTarget {
  visibilityState: DocumentVisibilityState = 'visible';
  listeners = 0;
  show(visible: boolean) {
    this.visibilityState = visible ? 'visible' : 'hidden';
    this.dispatchEvent(new Event('visibilitychange'));
  }
  override addEventListener(...args: Parameters<EventTarget['addEventListener']>) {
    this.listeners++;
    super.addEventListener(...args);
  }
  override removeEventListener(...args: Parameters<EventTarget['removeEventListener']>) {
    this.listeners--;
    super.removeEventListener(...args);
  }
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('a notice', () => {
  const follow = (page: Page) => {
    const gone = vi.fn();
    return { gone, cancel: whileShown(gone, NOTICE_MS, page as unknown as Document) };
  };

  it('goes after its time', () => {
    const { gone } = follow(new Page());
    vi.advanceTimersByTime(NOTICE_MS - 1);
    expect(gone).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(gone).toHaveBeenCalledTimes(1);
  });

  it('waits for the window, however long it is away', () => {
    const page = new Page();
    page.show(false);
    const { gone } = follow(page);
    vi.advanceTimersByTime(100 * NOTICE_MS);
    expect(gone).not.toHaveBeenCalled();
    page.show(true);
    vi.advanceTimersByTime(NOTICE_MS - 1);
    expect(gone).not.toHaveBeenCalled();
    // Away again before it was read.
    page.show(false);
    vi.advanceTimersByTime(NOTICE_MS);
    page.show(true);
    vi.advanceTimersByTime(NOTICE_MS);
    expect(gone).toHaveBeenCalledTimes(1);
  });

  it('dismissed by the user it follows nothing any more', () => {
    const page = new Page();
    const { gone, cancel } = follow(page);
    cancel();
    page.show(false);
    page.show(true);
    vi.advanceTimersByTime(2 * NOTICE_MS);
    expect(gone).not.toHaveBeenCalled();
    expect(page.listeners).toBe(0);
  });

  it('is there once per text, the last four', () => {
    const store = new NoticeStore();
    for (const text of ['a', 'b', 'a', 'c', 'd', 'e']) store.push('info', text);
    expect(store.items.map((n) => n.text)).toEqual(['a', 'c', 'd', 'e']);
  });
});
