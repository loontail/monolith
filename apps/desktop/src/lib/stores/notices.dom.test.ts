// A notice goes after its time on screen: one that came while the window was in the tray is still
// there when it is shown, and it stays while the user is at it.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expires, MAX_NOTICES, NOTICE_MS, NoticeStore } from './notices.svelte';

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

let card: HTMLElement;
let button: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers();
  card = document.createElement('div');
  button = document.createElement('button');
  card.append(button);
});
afterEach(() => void vi.useRealTimers());

const follow = (page = new Page()) => {
  const gone = vi.fn();
  return { gone, page, cancel: expires(card, gone, NOTICE_MS, page as unknown as Document) };
};
const pointer = (type: 'pointerenter' | 'pointerleave') => card.dispatchEvent(new PointerEvent(type));
const focus = (type: 'focusin' | 'focusout', relatedTarget: EventTarget | null = null) =>
  button.dispatchEvent(new FocusEvent(type, { bubbles: true, relatedTarget }));

describe('a notice', () => {
  it('goes after its time', () => {
    const { gone } = follow();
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
    vi.advanceTimersByTime(1000);
    expect(gone).not.toHaveBeenCalled();
    vi.advanceTimersByTime(NOTICE_MS);
    expect(gone).toHaveBeenCalledTimes(1);
  });

  it('stays while the pointer or the focus is on it, and a moment after', () => {
    const { gone } = follow();
    vi.advanceTimersByTime(NOTICE_MS - 500);
    pointer('pointerenter');
    vi.advanceTimersByTime(10 * NOTICE_MS);
    focus('focusin');
    pointer('pointerleave');
    vi.advanceTimersByTime(10 * NOTICE_MS);
    // From one of its controls to another.
    focus('focusout', card);
    vi.advanceTimersByTime(10 * NOTICE_MS);
    expect(gone).not.toHaveBeenCalled();
    focus('focusout', document.body);
    vi.advanceTimersByTime(1000);
    expect(gone).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(gone).toHaveBeenCalledTimes(1);
  });

  it('has what was left of its time once the pointer is gone', () => {
    const { gone } = follow();
    vi.advanceTimersByTime(1000);
    pointer('pointerenter');
    pointer('pointerleave');
    vi.advanceTimersByTime(NOTICE_MS - 1001);
    expect(gone).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(gone).toHaveBeenCalledTimes(1);
  });

  it('dismissed by the user it follows nothing any more', () => {
    const { gone, page, cancel } = follow();
    cancel();
    page.show(false);
    page.show(true);
    pointer('pointerenter');
    pointer('pointerleave');
    focus('focusin');
    focus('focusout');
    vi.advanceTimersByTime(2 * NOTICE_MS);
    expect(gone).not.toHaveBeenCalled();
    expect(page.listeners).toBe(0);
  });
});

describe('the notices', () => {
  const texts = (store: NoticeStore) => store.items.map((n) => n.text);

  it('are there once per text, the last four', () => {
    const store = new NoticeStore();
    for (const text of ['a', 'b', 'a', 'c', 'd', 'e']) store.push('info', text);
    expect(texts(store)).toEqual(['a', 'c', 'd', 'e']);
  });

  it('an error stays until it is closed; the oldest info gives way', () => {
    const store = new NoticeStore();
    store.push('error', 'failed');
    const undo = store.push('info', 'archived', { sticky: true });
    for (const text of ['a', 'b', 'c']) store.push('info', text);
    expect(texts(store)).toEqual(['failed', 'archived', 'b', 'c']);
    for (let i = 0; i < MAX_NOTICES; i++) store.push('error', `error ${i}`);
    expect(texts(store)).toEqual(['failed', 'error 0', 'error 1', 'error 2', 'error 3']);
    expect(store.items.every((n) => n.sticky)).toBe(true);
    store.dismiss(undo);
    store.dismiss(store.items[0]?.id ?? 0);
    expect(store.items).toHaveLength(4);
  });

  it('run their action once', () => {
    const store = new NoticeStore();
    const run = vi.fn();
    const id = store.push('info', 'archived', { action: { label: 'Undo', run } });
    store.act(id);
    store.act(id);
    expect(run).toHaveBeenCalledTimes(1);
    expect(store.items).toEqual([]);
  });
});
