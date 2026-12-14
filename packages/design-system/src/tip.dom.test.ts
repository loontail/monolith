// The page's one tooltip (TipLayer): when it comes, when it goes, what it says.

import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Tipped from './fixtures/Tipped.svelte';
import { flashTip, tipProps } from './tip';
import TipLayer from './TipLayer.svelte';

let layer: Record<string, unknown>;

function element(
  tag: string,
  attributes: Record<string, string>,
  parent: Element = document.body,
): HTMLElement {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  parent.append(el);
  return el;
}

const pointer = (type: string, target: Element, pointerType = 'mouse', at = { x: 0, y: 0 }) => {
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType, clientX: at.x, clientY: at.y }));
  flushSync();
};
/** The pointer moves to `at` over what it is on. */
const move = (target: Element, x: number, y: number) => pointer('pointermove', target, 'mouse', { x, y });
const key = (name: string, target: Element = document.body) => {
  target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
  flushSync();
};
const wait = (ms: number) => {
  vi.advanceTimersByTime(ms);
  flushSync();
};
/** The text of the tooltip, or null. One that fades out is gone. */
const shown = (): string | null => {
  const tip = document.querySelector<HTMLElement>('[role="tooltip"][data-state="open"]');
  return tip ? tip.textContent.trim().replace(/\s+/g, ' ') : null;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  document.body.innerHTML = '';
  layer = mount(TipLayer, { target: document.body });
  flushSync();
});
afterEach(async () => {
  await unmount(layer);
  vi.useRealTimers();
});

describe('the pointer', () => {
  it('shows a tooltip after it rested for 500 ms, and hides it once it rests elsewhere', () => {
    const button = element('button', tipProps({ text: 'Close' }));
    const inside = element('span', {}, button);
    pointer('pointerover', inside);
    wait(499);
    expect(shown()).toBeNull();
    wait(1);
    expect(shown()).toBe('Close');
    pointer('pointerover', document.body);
    wait(119);
    expect(shown()).toBe('Close');
    wait(1);
    expect(shown()).toBeNull();
    // It fades out for a moment, and is gone.
    expect(document.querySelectorAll('[role="tooltip"]')).toHaveLength(1);
    wait(90);
    expect(document.querySelectorAll('[role="tooltip"]')).toHaveLength(0);
  });

  it('does not show it when it only passes', () => {
    const button = element('button', tipProps({ text: 'Close' }));
    pointer('pointerover', button);
    wait(200);
    pointer('pointerover', document.body);
    wait(1000);
    expect(shown()).toBeNull();
  });

  it('waits for the pointer to rest: moving on the element starts the wait again, a tremble does not', () => {
    const button = element('button', tipProps({ text: 'Close' }));
    pointer('pointerover', button, 'mouse', { x: 10, y: 10 });
    wait(400);
    move(button, 20, 10);
    wait(400);
    expect(shown()).toBeNull();
    // Three pixels or less is a hand at rest.
    move(button, 22, 12);
    wait(99);
    expect(shown()).toBeNull();
    wait(1);
    expect(shown()).toBe('Close');
    // Open, it stays while the pointer moves on its element.
    move(button, 40, 10);
    wait(1000);
    expect(shown()).toBe('Close');
  });

  it('waits longer on a row of a list and on what is written in it than on a control in it', () => {
    const row = element('div', { role: 'option', ...tipProps({ text: 'Fix flaky migration, Work' }) });
    const words = element('span', tipProps({ text: 'Fix flaky migration' }), row);
    const menu = element('button', tipProps({ text: 'Chat menu' }), row);
    const chat = element('button', { class: 'row-press', ...tipProps({ text: 'Billing, Work' }) });
    for (const [el, text] of [
      [row, 'Fix flaky migration, Work'],
      [words, 'Fix flaky migration'],
      [chat, 'Billing, Work'],
    ] as const) {
      pointer('pointerover', el);
      wait(749);
      expect(shown(), text).toBeNull();
      wait(1);
      expect(shown()).toBe(text);
      pointer('pointerdown', el);
      pointer('pointerover', document.body);
    }
    pointer('pointerover', menu);
    wait(500);
    expect(shown()).toBe('Chat menu');
  });

  it('starts no run of tooltips with a press or a click: the next one waits for its rest', () => {
    const one = element('button', tipProps({ text: 'One' }));
    const two = element('button', tipProps({ text: 'Two' }));
    pointer('pointerover', one);
    wait(500);
    pointer('pointerdown', one);
    pointer('pointerover', two);
    expect(shown()).toBeNull();
    wait(500);
    expect(shown()).toBe('Two');
    one.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    flushSync();
    expect(shown()).toBeNull();
    pointer('pointerover', one);
    expect(shown()).toBeNull();
    wait(500);
    expect(shown()).toBe('One');
  });

  it('gives the next its place once the pointer rests there, and shows it at once for a moment after', () => {
    const one = element('button', tipProps({ text: 'One' }));
    const two = element('button', tipProps({ text: 'Two' }));
    pointer('pointerover', one);
    wait(500);
    pointer('pointerover', two);
    expect(shown()).toBe('One');
    wait(120);
    expect(shown()).toBe('Two');
    pointer('pointerover', document.body);
    wait(120);
    expect(shown()).toBeNull();
    wait(200);
    pointer('pointerover', one);
    expect(shown()).toBe('One');
    pointer('pointerover', document.body);
    wait(120 + 301);
    pointer('pointerover', two);
    expect(shown()).toBeNull();
  });

  it('never goes and comes back between neighbours: what the pointer passes over changes nothing', () => {
    // A chat's tile: its tooltip, and in it ⋯ and the account, a gap of the tile between them.
    const tile = element('div', tipProps({ text: 'Fix flaky migration, Work' }));
    const menu = element('button', tipProps({ text: 'Chat menu' }), tile);
    const gap = element('span', {}, tile);
    const account = element('span', tipProps({ text: 'Work' }), tile);
    const tooltip = () => document.querySelector<HTMLElement>('[role="tooltip"]');
    pointer('pointerover', menu);
    wait(500);
    const box = tooltip();
    expect([shown(), box?.classList.contains('animate-in')]).toEqual(['Chat menu', true]);
    pointer('pointerover', gap);
    wait(40);
    pointer('pointerover', account);
    // The tile's own never showed; the menu's stays until the pointer rests on the account.
    expect(shown()).toBe('Chat menu');
    wait(120);
    expect(shown()).toBe('Work');
    // The same box, open all along, does not fade in again.
    expect([tooltip(), tooltip()?.dataset.state, tooltip()?.classList.contains('animate-in')]).toEqual([
      box,
      'open',
      false,
    ]);
    // Off it and back before it rests elsewhere: the account's stays.
    pointer('pointerover', gap);
    pointer('pointerover', account);
    wait(200);
    expect(shown()).toBe('Work');
  });

  it('shows none by touch', () => {
    const button = element('button', tipProps({ text: 'Close' }));
    pointer('pointerover', button, 'touch');
    wait(1000);
    expect(shown()).toBeNull();
  });

  it('hides it with a press, until it left and came back', () => {
    const button = element('button', tipProps({ text: 'Menu' }));
    const inside = element('span', {}, button);
    pointer('pointerover', button);
    wait(500);
    pointer('pointerdown', button);
    expect(shown()).toBeNull();
    pointer('pointerover', inside);
    wait(1000);
    expect(shown()).toBeNull();
    pointer('pointerover', document.body);
    wait(1000);
    pointer('pointerover', button);
    wait(500);
    expect(shown()).toBe('Menu');
  });

  it('takes the nearest of two elements that have one', () => {
    const row = element('div', tipProps({ text: 'Row' }));
    const mark = element('span', tipProps({ text: 'Working' }), row);
    pointer('pointerover', mark);
    wait(500);
    expect(shown()).toBe('Working');
  });

  it('opens none that only repeats what its element shows whole, and one where it is cut', () => {
    const name = element('span', tipProps({ text: 'main' }));
    name.textContent = ' main ';
    const more = element('span', tipProps({ text: 'Rename…' }));
    more.textContent = 'Rename';
    pointer('pointerover', name);
    wait(1000);
    expect(shown()).toBeNull();
    pointer('pointerover', more);
    wait(1000);
    expect(shown()).toBeNull();
    // Keys or a note say more than the words.
    const keyed = element('button', tipProps({ text: 'Send', keys: ['Enter'] }));
    keyed.textContent = 'Send';
    pointer('pointerover', keyed);
    wait(500);
    expect(shown()).toBe('Send Enter');
    pointer('pointerover', document.body);
    wait(1000);
    // Cut, it says the whole name.
    const cut = element('span', {
      ...tipProps({ text: 'feature/a-long-branch' }),
      style: 'overflow: hidden',
    });
    cut.textContent = 'feature/a-long-branch';
    Object.defineProperty(cut, 'scrollWidth', { value: 200 });
    Object.defineProperty(cut, 'clientWidth', { value: 80 });
    pointer('pointerover', cut);
    wait(500);
    expect(shown()).toBe('feature/a-long-branch');
    // A name that is not the element's words is shown.
    pointer('pointerover', document.body);
    wait(1000);
    const other = element('span', tipProps({ text: 'Branch main' }));
    other.textContent = 'main';
    pointer('pointerover', other);
    wait(500);
    expect(shown()).toBe('Branch main');
  });

  it('is not disturbed by the focus of other elements', () => {
    // A menu's rows take the focus from the pointer.
    const row = element('div', { ...tipProps({ text: 'It is signed out' }), tabindex: '-1' });
    const trigger = element('button', {});
    trigger.focus();
    pointer('pointerover', row);
    row.focus();
    wait(500);
    expect(shown()).toBe('It is signed out');
  });
});

describe('the keyboard', () => {
  it('shows it at once where Tab moves the focus, and none where an arrow moves it in a list', () => {
    const one = element('button', tipProps({ text: 'One' }));
    const two = element('button', tipProps({ text: 'Two' }));
    key('Tab');
    one.focus();
    flushSync();
    expect(shown()).toBe('One');
    key('ArrowRight', one);
    two.focus();
    flushSync();
    expect(shown()).toBeNull();
    key('Tab', two);
    one.focus();
    flushSync();
    expect(shown()).toBe('One');
    one.blur();
    flushSync();
    expect(shown()).toBeNull();
    // An arrow to a control that is off says its reason.
    const off = element('button', { ...tipProps({ text: 'The host refuses it' }), 'data-why': '' });
    key('ArrowDown', one);
    off.focus();
    flushSync();
    expect(shown()).toBe('The host refuses it');
  });

  it('shows none for focus that a closing menu or a dialog hands back', () => {
    const trigger = element('button', tipProps({ text: 'Menu' }));
    for (const name of ['Escape', 'Enter', ' ']) {
      key('Tab');
      key(name);
      trigger.focus();
      flushSync();
      expect(shown(), name).toBeNull();
      trigger.blur();
    }
    // Nor for focus that comes long after the key.
    key('Tab');
    wait(500);
    trigger.focus();
    flushSync();
    expect(shown()).toBeNull();
  });

  it('is for the focused element itself, not for what it stands in', () => {
    const row = element('div', tipProps({ text: 'Row' }));
    const button = element('button', {}, row);
    key('Tab');
    button.focus();
    flushSync();
    expect(shown()).toBeNull();
  });

  it('goes with a focused element that leaves while the page is drawn', async () => {
    // As the browser does: the focused element that is taken out says so at once, while the list
    // that holds it is drawn.
    const remove = Element.prototype.remove;
    const spy = vi.spyOn(Element.prototype, 'remove').mockImplementation(function (this: Element) {
      const focused = document.activeElement;
      if (focused && this.contains(focused))
        focused.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      remove.call(this);
    });
    const list = mount(Tipped, { target: document.body });
    flushSync();
    key('Tab');
    document.querySelector<HTMLElement>('[data-name="b"]')?.focus();
    flushSync();
    expect(shown()).toBe('Tip b');
    list.drop('b');
    expect(() => flushSync()).not.toThrow();
    expect(shown()).toBeNull();
    expect(document.querySelector('[data-name="b"]')).toBeNull();
    spy.mockRestore();
    await unmount(list);
  });

  it('hides it with Esc, which still reaches the rest of the page', () => {
    const heard = vi.fn();
    const button = element('button', tipProps({ text: 'Close' }));
    document.addEventListener('keydown', heard, { once: true });
    pointer('pointerover', button);
    wait(500);
    document.removeEventListener('keydown', heard);
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    const bubbled = vi.fn();
    document.body.addEventListener('keydown', bubbled, { once: true });
    button.dispatchEvent(escape);
    flushSync();
    expect(shown()).toBeNull();
    expect(escape.defaultPrevented).toBe(false);
    expect(bubbled).toHaveBeenCalledTimes(1);
  });
});

describe('what it says', () => {
  it('has the keys after the words, and is never markup', () => {
    const button = element('button', tipProps({ text: '<b>Search</b>', keys: ['Ctrl', 'K'] }));
    pointer('pointerover', button);
    wait(500);
    expect(shown()).toBe('<b>Search</b> Ctrl K');
    expect(document.querySelectorAll('[role="tooltip"] b')).toHaveLength(0);
    expect(document.querySelectorAll('[role="tooltip"] kbd')).toHaveLength(2);
  });

  it('has its note after the words, quieter', () => {
    const head = element('div', tipProps({ text: 'Map the runtime', note: 'Working' }));
    pointer('pointerover', head);
    wait(500);
    expect(shown()).toBe('Map the runtime Working');
    const parts = [
      ...document.querySelectorAll('[role="tooltip"][data-state="open"] [data-tip-words] > span'),
    ];
    expect(parts.map((el) => [el.textContent, el.classList.contains('text-muted')])).toEqual([
      ['Map the runtime', false],
      ['Working', true],
    ]);
  });

  it('wraps its words beside its keys, never a letter to a line', () => {
    // The text and a long note wrap as one block of lines that may shrink (the note under the text
    // where both do not fit on one line); the keys stand beside it, at its top, and never shrink.
    const tool = element(
      'button',
      tipProps({
        text: 'Filters',
        note: 'Branches, pull requests, worktrees, stashes and tags',
        keys: ['Alt', 'F'],
      }),
    );
    pointer('pointerover', tool);
    wait(500);
    const tip = document.querySelector<HTMLElement>('[role="tooltip"][data-state="open"]') as HTMLElement;
    expect(tip.classList.contains('items-start')).toBe(true);
    const [words, keys] = [...tip.children] as HTMLElement[];
    expect(words.dataset.tipWords).toBe('');
    expect(['flex-wrap', 'min-w-0'].every((c) => words.classList.contains(c))).toBe(true);
    expect(keys.classList.contains('shrink-0')).toBe(true);
    // Text and note both shrink: neither is held whole while the other is squeezed.
    for (const part of words.children) {
      expect([part.classList.contains('min-w-0'), part.classList.contains('shrink-0')]).toEqual([
        true,
        false,
      ]);
    }
  });

  it('keeps line breaks only where its element asks for them', () => {
    const name = element('button', tipProps({ text: 'one\ntwo' }));
    pointer('pointerover', name);
    wait(500);
    const text = () =>
      document.querySelector('[role="tooltip"][data-state="open"] [data-tip-words] > span') as HTMLElement;
    expect(text().classList.contains('whitespace-pre-line')).toBe(false);
    pointer('pointerover', document.body);
    wait(120);
    const two = element('button', tipProps({ text: 'one\ntwo', lines: true }));
    pointer('pointerover', two);
    wait(500);
    expect(text().classList.contains('whitespace-pre-line')).toBe(true);
  });

  it('follows its element, and goes with it', async () => {
    const button = element('button', tipProps({ text: 'Copy' }));
    pointer('pointerover', button);
    wait(500);
    button.setAttribute('data-tip', 'Copied');
    await Promise.resolve();
    await Promise.resolve();
    flushSync();
    expect(shown()).toBe('Copied');
    button.removeAttribute('data-tip');
    await Promise.resolve();
    await Promise.resolve();
    flushSync();
    expect(shown()).toBeNull();
  });

  it('is nothing for an element that is gone before its time', () => {
    const button = element('button', tipProps({ text: 'Close' }));
    pointer('pointerover', button);
    button.remove();
    wait(1000);
    expect(shown()).toBeNull();
  });

  it('cancels a pending tooltip when its list scrolls under the pointer', () => {
    const list = element('div', {});
    const button = element('button', tipProps({ text: 'Close' }), list);
    pointer('pointerover', button);
    wait(400);
    list.dispatchEvent(new Event('scroll'));
    wait(500);
    expect(shown()).toBeNull();

    pointer('pointerover', document.body);
    pointer('pointerover', button);
    element('div', {}).dispatchEvent(new Event('scroll'));
    wait(500);
    expect(shown()).toBe('Close');
  });

  it('hides with a scroll of what holds its element, and with the window’s focus', () => {
    const list = element('div', {});
    const button = element('button', tipProps({ text: 'Close' }), list);
    const other = element('div', {});
    pointer('pointerover', button);
    wait(500);
    other.dispatchEvent(new Event('scroll'));
    flushSync();
    expect(shown()).toBe('Close');
    list.dispatchEvent(new Event('scroll'));
    flushSync();
    expect(shown()).toBeNull();

    pointer('pointerover', document.body);
    wait(1000);
    pointer('pointerover', button);
    wait(500);
    // The focus of an element is not the window's.
    button.dispatchEvent(new FocusEvent('blur'));
    flushSync();
    expect(shown()).toBe('Close');
    window.dispatchEvent(new FocusEvent('blur'));
    flushSync();
    expect(shown()).toBeNull();
  });
});

describe('a flashed one', () => {
  it('leaves the next tooltip open when the flash would have ended', () => {
    const copy = element('button', tipProps({ text: 'Copy' }));
    const next = element('button', tipProps({ text: 'Close' }));
    flashTip(copy, 'Copied', 1200);
    pointer('pointerover', next);
    wait(500);
    expect(shown()).toBe('Close');
    wait(700);
    expect(shown()).toBe('Close');
  });

  it('opens at once at its element, wherever the pointer is, and goes after its time', () => {
    const copy = element('button', tipProps({ text: 'Copy command' }));
    const other = element('div', {});
    pointer('pointerover', other);
    flashTip(copy, 'Copied', 1200);
    flushSync();
    expect(shown()).toBe('Copied');
    // The pointer that goes on, and words its element changes, leave it as it is.
    pointer('pointerover', document.body);
    pointer('pointerover', copy);
    copy.setAttribute('data-tip', 'Copy it');
    wait(1199);
    expect(shown()).toBe('Copied');
    wait(1);
    expect(shown()).toBeNull();
  });

  it('goes sooner with a press or Esc, and takes the place of one that was open', () => {
    const copy = element('button', tipProps({ text: 'Copy' }));
    pointer('pointerover', copy);
    wait(500);
    expect(shown()).toBe('Copy');
    flashTip(copy, 'Copied', 1200);
    flushSync();
    expect(shown()).toBe('Copied');
    pointer('pointerdown', document.body);
    expect(shown()).toBeNull();
    flashTip(copy, 'The clipboard could not be used.', 1200, 'left');
    flushSync();
    expect(shown()).toBe('The clipboard could not be used.');
    key('Escape');
    expect(shown()).toBeNull();
  });
});
