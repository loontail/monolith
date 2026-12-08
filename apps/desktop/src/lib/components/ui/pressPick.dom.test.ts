// What chooses as the pointer presses it (press-pick.ts): the press of the mouse's or a pen's primary
// button chooses, once, and its click is the same choice; a key, a touch, a key held and a control
// inside the row choose on the click; what opens a list opens and closes on the press.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { pressOpen, pressPick } from './press-pick';

const pointer = (type: string, more: PointerEventInit = {}) =>
  new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    buttons: type === 'pointerup' ? 0 : 1,
    pointerType: 'mouse',
    pointerId: 1,
    ...more,
  });
const click = (detail = 1, more: MouseEventInit = {}) =>
  new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, detail, ...more });

/** A press as the user makes it on `el` (`at` inside it): down, up, the click; whether its down was taken. */
function press(el: HTMLElement, more: PointerEventInit = {}, at: HTMLElement = el): boolean {
  const down = pointer('pointerdown', more);
  at.dispatchEvent(down);
  at.dispatchEvent(pointer('pointerup', more));
  at.dispatchEvent(click(1, more));
  return down.defaultPrevented;
}

/** A row on the page with `pressPick(act, focus)`, as Svelte would wire its handlers. */
function row(
  html = '<button>Row</button>',
  focus = false,
): { el: HTMLElement; act: ReturnType<typeof vi.fn> } {
  const box = document.createElement('div');
  box.innerHTML = html;
  const el = box.firstElementChild as HTMLElement;
  document.body.append(box);
  const act = vi.fn();
  const handlers = pressPick(act, focus);
  el.addEventListener('pointerdown', handlers.onpointerdown);
  el.addEventListener('click', handlers.onclick);
  return { el, act };
}

afterEach(() => document.body.replaceChildren());

describe('a row that chooses', () => {
  it('chooses as the mouse’s button goes down, once: its click is the same choice', () => {
    const { el, act } = row();
    const down = pointer('pointerdown');
    el.dispatchEvent(down);
    expect(act).toHaveBeenCalledTimes(1);
    expect(act.mock.calls[0]?.[0]).toBe(down);
    el.dispatchEvent(pointer('pointerup'));
    el.dispatchEvent(click());
    expect(act).toHaveBeenCalledTimes(1);
    // A pen's press too.
    press(el, { pointerType: 'pen' });
    expect(act).toHaveBeenCalledTimes(2);
  });

  it('chooses again on the next press, and on each press of a double click', () => {
    const { el, act } = row();
    press(el);
    press(el);
    expect(act).toHaveBeenCalledTimes(2);
  });

  it('keeps the focus where it is for a button, and moves it to a list’s row or a place, as the press would', () => {
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    const { el: button } = row();
    expect(press(button)).toBe(true);
    expect(document.activeElement).toBe(field);
    for (const role of ['tab', 'option', 'treeitem', 'row']) {
      field.focus();
      const { el } = row(`<div role="${role}" tabindex="-1">Row</div>`);
      expect(press(el)).toBe(true);
      expect(document.activeElement, role).toBe(el);
    }
    // A button that asks for it (a place of the side bar) takes it before it acts, which may move it.
    field.focus();
    const { el: place, act } = row('<button>Inbox</button>', true);
    act.mockImplementation(() => expect(document.activeElement).toBe(place));
    expect(press(place)).toBe(true);
    expect([document.activeElement, act.mock.calls.length]).toEqual([place, 1]);
  });

  it('chooses on the click for the keys, a touch, a key held and the other buttons', () => {
    const { el, act } = row();
    // Enter or Space: a click of no count, which no press began.
    el.dispatchEvent(click(0));
    expect(act).toHaveBeenCalledTimes(1);
    expect(press(el, { pointerType: 'touch' })).toBe(false);
    expect(act).toHaveBeenCalledTimes(2);
    for (const key of ['ctrlKey', 'shiftKey', 'altKey', 'metaKey'] as const) {
      expect(press(el, { [key]: true }), key).toBe(false);
      expect(act.mock.calls.at(-1)?.[0]).toBeInstanceOf(MouseEvent);
      expect(act.mock.calls.at(-1)?.[0].type, key).toBe('click');
    }
    expect(act).toHaveBeenCalledTimes(6);
    // The middle and the right button choose nothing here.
    el.dispatchEvent(pointer('pointerdown', { button: 1 }));
    el.dispatchEvent(pointer('pointerdown', { button: 2 }));
    expect(act).toHaveBeenCalledTimes(6);
  });

  it('leaves a press on a control inside it to that control, and chooses nothing that is off', () => {
    const { el, act } = row(
      '<div role="option" tabindex="-1">Row <button>Menu</button> <span data-press>×</span></div>',
    );
    const inner = el.querySelector('button') as HTMLElement;
    const mark = el.querySelector('[data-press]') as HTMLElement;
    const down = pointer('pointerdown');
    inner.dispatchEvent(down);
    mark.dispatchEvent(pointer('pointerdown'));
    expect(act).not.toHaveBeenCalled();
    expect(down.defaultPrevented).toBe(false);
    for (const off of ['disabled', 'aria-disabled', 'data-why']) {
      const { el: button, act: used } = row(
        `<button ${off === 'disabled' ? 'disabled' : `${off}="true"`}>Off</button>`,
      );
      button.dispatchEvent(pointer('pointerdown'));
      expect(used, off).not.toHaveBeenCalled();
    }
  });

  it('takes no later click for the same choice once a press went elsewhere', () => {
    const { el, act } = row();
    // Pressed here and let go elsewhere: no click comes to it.
    el.dispatchEvent(pointer('pointerdown'));
    expect(act).toHaveBeenCalledTimes(1);
    // A press somewhere else, then a touch on it: that click chooses.
    document.body.dispatchEvent(pointer('pointerdown'));
    el.dispatchEvent(pointer('pointerdown', { pointerType: 'touch' }));
    el.dispatchEvent(click());
    expect(act).toHaveBeenCalledTimes(2);
  });
});

describe('what opens a list', () => {
  function opener(): { el: HTMLElement; open: () => boolean; toggles: () => number } {
    const el = document.createElement('button');
    document.body.append(el);
    let [open, toggles] = [false, 0];
    const handlers = pressOpen(
      () => {
        open = !open;
        toggles++;
      },
      () => open,
    );
    el.addEventListener('pointerdown', handlers.onpointerdown);
    el.addEventListener('click', handlers.onclick);
    el.addEventListener('keydown', handlers.onkeydown);
    return { el, open: () => open, toggles: () => toggles };
  }

  it('opens as the button goes down and closes on the next press; neither click toggles again', () => {
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    const { el, open, toggles } = opener();
    // Opening, it has the focus first, for the popover to give it back there; nothing moves it after.
    expect(press(el)).toBe(true);
    expect([open(), toggles(), document.activeElement]).toEqual([true, 1, el]);
    field.focus();
    expect(press(el)).toBe(true);
    expect([open(), toggles(), document.activeElement]).toEqual([false, 2, field]);
  });

  it('opens from the keys on the click and on ArrowDown, and by a touch on the click', () => {
    const { el, open, toggles } = opener();
    el.dispatchEvent(click(0));
    expect(open()).toBe(true);
    el.dispatchEvent(click(0));
    const down = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
    el.dispatchEvent(down);
    expect([open(), down.defaultPrevented]).toEqual([true, true]);
    // Open, ArrowDown is the list's.
    const again = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
    el.dispatchEvent(again);
    expect([open(), again.defaultPrevented]).toEqual([true, false]);
    press(el, { pointerType: 'touch' });
    expect([open(), toggles()]).toEqual([false, 4]);
  });
});
