// Dialogs: the parent closes them, and an action that settles takes one
// click of the user.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, focused, press, settle, show, trusted } from './dom';
import Band from './fixtures/Band.svelte';
import Settling from './fixtures/Settling.svelte';

let seen: string[] = [];
const log = (what: string) => void seen.push(what);

beforeEach(() => void (seen = []));
afterEach(cleanup);

const button = (text: string) => {
  const el = all('button').find((b) => b.textContent?.trim() === text);
  if (!el) throw new Error(`no button ${text}`);
  return el;
};

describe('the focus of a dialog', () => {
  it('starts in its first control', async () => {
    show(Settling, { log, kind: 'form' });
    await click('#opener');
    expect(focused()).toBe('name');
  });

  it('of a danger starts on Cancel, of a plain question on the action', async () => {
    show(Settling, { log, kind: 'danger' });
    await click('#opener');
    expect(focused()).toBe('Cancel');
    await cleanup();
    show(Settling, { log, kind: 'confirm' });
    await click('#opener');
    // Enter presses it: it says so.
    expect(focused()).toBe('Remove Enter');
  });

  it.each(['alert', 'text'] as const)('without a control starts on its safe button, %s', async (kind) => {
    show(Settling, { log, kind });
    await click('#opener');
    expect(focused()).toBe('Cancel');
    await press('Enter');
    expect(seen).toEqual([]);
  });

  it('goes back to the opener however it closes', async () => {
    show(Settling, { log, kind: 'form' });
    await click('#opener');
    await click(button('Cancel'));
    expect(all('[role="dialog"]')).toEqual([]);
    expect(focused()).toBe('opener');
  });

  it('is not given back where the parent gives it to what the dialog opened', async () => {
    const focusBack = () => {
      log('asked');
      return false;
    };
    show(Settling, { log, kind: 'form', focusBack });
    await click('#opener');
    await click(button('Cancel'));
    expect(all('[role="dialog"]')).toEqual([]);
    expect(seen).toEqual(['button', 'asked']);
    expect(focused()).not.toBe('opener');
  });
});

describe('a steady dialog', () => {
  it('opens centred, then keeps its top; a new size centres it again', async () => {
    // happy-dom places nothing: the panel says where it is.
    let at = { top: 300, height: 200 };
    const box = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      () =>
        ({
          ...at,
          left: 0,
          width: 440,
          right: 440,
          bottom: at.top + at.height,
          x: 0,
          y: at.top,
        }) as DOMRect,
    );
    const tall = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => at.height);
    // What its body cannot show under its top, and the window's height.
    let cut = 0;
    const body = (el: HTMLElement) => el.hasAttribute('data-dialog-body');
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return body(this) ? 100 + cut : 0;
    });
    const client = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return body(this) ? 100 : 0;
    });
    const screen = vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(900);
    const grow = async (by: number) => {
      cut = by;
      $('[data-dialog-body]').append(document.createElement('p'));
      await settle();
    };
    try {
      show(Settling, { log, kind: 'steady' });
      await click('#opener');
      const overlay = () => $('[data-overlay="dialog"]');
      expect(overlay().style.paddingTop).toBe('300px');
      expect(overlay().className).toContain('items-start');
      expect($('[role="dialog"]').hasAttribute('data-steady')).toBe(true);
      // Its content grows: the top stays.
      at = { top: 290, height: 220 };
      await settle();
      expect(overlay().style.paddingTop).toBe('300px');
      // It grows past the room under its top (220 + 400 high): it rises just enough, 900 - 24 - 620.
      await grow(400);
      expect(overlay().style.paddingTop).toBe('256px');
      // It shrinks again: the top stays; it would not fit the window: the margin.
      await grow(0);
      expect(overlay().style.paddingTop).toBe('256px');
      await grow(2_000);
      expect(overlay().style.paddingTop).toBe('24px');
      // Another size: centred, and kept from there.
      cut = 0;
      at = { top: 150, height: 500 };
      await click('#wider');
      expect(overlay().style.paddingTop).toBe('150px');
    } finally {
      box.mockRestore();
      tall.mockRestore();
      scroll.mockRestore();
      client.mockRestore();
      screen.mockRestore();
    }
    await cleanup();
    show(Settling, { log, kind: 'form' });
    await click('#opener');
    expect($('[data-overlay="dialog"]').style.paddingTop).toBe('');
    expect($('[role="dialog"]').hasAttribute('data-steady')).toBe(false);
  });
});

describe('what closes a dialog', () => {
  it('is Esc or a click outside, as the parent decides', async () => {
    show(Settling, { log, kind: 'form' });
    await click('#opener');
    await press('Escape');
    expect(seen).toEqual(['esc']);
    await click('#opener');
    await click($('[data-overlay="dialog"]'));
    expect(seen).toEqual(['esc', 'outside']);
  });

  it('is no click outside once something was typed into it: what was typed stays', async () => {
    show(Settling, { log, kind: 'form' });
    await click('#opener');
    const name = $('#name') as HTMLInputElement;
    name.value = 'notes';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    await click($('[data-overlay="dialog"]'));
    expect(seen).toEqual([]);
    expect(all('[role="dialog"]')).toHaveLength(1);
    expect(name.value).toBe('notes');
    await press('Escape');
    expect(seen).toEqual(['esc']);
    // Opened again, with nothing typed yet, a click outside closes it.
    await click('#opener');
    await click($('[data-overlay="dialog"]'));
    expect(seen).toEqual(['esc', 'outside']);
  });

  it('as the command bar is a click outside whatever was typed', async () => {
    show(Settling, { log, kind: 'top' });
    await click('#opener');
    $('[role="dialog"] p').dispatchEvent(new Event('input', { bubbles: true }));
    await click($('[data-overlay="dialog"]'));
    expect(seen).toEqual(['outside']);
  });

  it('of an alert is not a click outside', async () => {
    show(Settling, { log, kind: 'alert' });
    await click('#opener');
    await click($('[data-overlay="dialog"]'));
    expect(seen).toEqual([]);
    expect(all('[role="alertdialog"]')).toHaveLength(1);
    await press('Escape');
    expect(seen).toEqual(['esc']);
  });

  it('is its close mark too, the last stop of the Tab key', async () => {
    show(Settling, { log, kind: 'form' });
    await click('#opener');
    const mark = $('[data-dialog-close]');
    expect(mark.getAttribute('aria-label')).toBe('Close');
    expect([...$('[role="dialog"]').querySelectorAll('button')].at(-1)).toBe(mark);
    await click(mark);
    expect(seen).toEqual(['button']);
  });

  it('is nothing while it is busy', async () => {
    show(Settling, { log, kind: 'form', busy: true });
    await click('#opener');
    await press('Escape');
    await click($('[data-overlay="dialog"]'));
    expect($('[data-dialog-close]').hasAttribute('disabled')).toBe(true);
    expect(seen).toEqual([]);
    expect($('[role="dialog"]').getAttribute('aria-busy')).toBe('true');
  });
});

describe('an action that settles', () => {
  it('is off until the dialog was on screen that long, then takes one trusted click', async () => {
    show(Settling, { log, kind: 'settle' });
    await click('#opener');
    const remove = button('Remove') as HTMLButtonElement;
    expect(focused()).toBe('Cancel');
    expect(remove.disabled).toBe(true);
    await trusted(remove);
    expect(seen).toEqual([]);
    await new Promise((done) => setTimeout(done, 750));
    await settle();
    expect(remove.disabled).toBe(false);
    // Not a script's, and not the second half of a double click.
    await click(remove);
    await trusted(remove, 2);
    expect(seen).toEqual([]);
    await trusted(remove);
    expect(seen).toEqual(['confirmed']);
  });

  it('settles again each time it opens', async () => {
    show(Settling, { log, kind: 'settle' });
    await click('#opener');
    await new Promise((done) => setTimeout(done, 750));
    await press('Escape');
    await click('#opener');
    expect((button('Remove') as HTMLButtonElement).disabled).toBe(true);
  });

  it('without a time is on at once, for the user only', async () => {
    show(Settling, { log, kind: 'form' });
    await click('#opener');
    await click(button('Add'));
    expect(seen).toEqual([]);
    await trusted(button('Add'));
    expect(seen).toEqual(['done']);
  });
});

describe('a dialog', () => {
  it('that asks is described by what it says', async () => {
    show(Settling, { log, kind: 'danger' });
    await click('#opener');
    const id = $('[role="alertdialog"]').getAttribute('aria-describedby') ?? '';
    expect(document.getElementById(id)?.textContent?.trim()).toBe('From atlas');
  });

  it('is described by the line under its title', async () => {
    show(Settling, { log, kind: 'waits' });
    await click('#opener');
    const id = $('[role="dialog"]').getAttribute('aria-describedby') ?? '';
    expect(document.getElementById(id)?.textContent?.trim()).toBe('Where it fetches from');
  });

  it('whose action waits says why in its own tooltip only, and its keys once it can be used', async () => {
    show(Settling, { log, kind: 'waits' });
    await click('#opener');
    const add = () => all('button').find((b) => b.textContent?.trim().startsWith('Add'));
    // The foot's left holds what stands aside, never words about the action.
    expect(all('[data-dialog-why]')).toEqual([]);
    expect($('#aside').parentElement?.textContent?.trim()).toBe('Help');
    expect(add()?.getAttribute('data-tip')).toBe('Type a name');
    expect(add()?.getAttribute('aria-description')).toBe('Type a name');
    expect(add()?.textContent?.trim()).toBe('Add');
    const field = $('#name') as HTMLInputElement;
    field.value = 'origin';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(all('[data-dialog-why]')).toEqual([]);
    expect(add()?.textContent?.replace(/\s+/gu, ' ').trim()).toBe('Add Enter');
    expect(add()?.getAttribute('aria-keyshortcuts')).toBe('Enter');
  });

  it('as a band holds its sign, its words and its buttons in one row, and no close mark', async () => {
    show(Band, { log });
    await click('#opener');
    const band = $('[role="alertdialog"]');
    expect([...band.children].map((el) => el.id || el.tagName.toLowerCase())).toEqual(['sign', 'div', 'div']);
    const id = (name: string) => document.getElementById(band.getAttribute(name) ?? '')?.textContent?.trim();
    expect(id('aria-labelledby')).toBe('Bypass permissions in this chat?');
    expect(id('aria-describedby')).toBe('Commands and edits go through without asking.');
    expect(all('[data-dialog-close], [data-dialog-body]')).toEqual([]);
    expect(focused()).toBe('Cancel');
    await press('Escape');
    expect(seen).toEqual(['esc']);
  });

  it('is named by its title, also where the title is not drawn', async () => {
    show(Settling, { log, kind: 'top' });
    await click('#opener');
    const id = $('[role="dialog"]').getAttribute('aria-labelledby') ?? '';
    const title = document.getElementById(id);
    expect(title?.textContent?.trim()).toBe('Add a remote');
    expect(title?.className).toContain('sr-only');
  });

  it('whose body holds more than it shows is a tab stop there, else not', async () => {
    // happy-dom lays nothing out: the body says how high it is.
    let over = 0;
    const scroll = vi
      .spyOn(HTMLElement.prototype, 'scrollHeight', 'get')
      .mockImplementation(() => 100 + over);
    const client = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(100);
    try {
      show(Settling, { log, kind: 'text' });
      await click('#opener');
      expect($('[data-dialog-body]').hasAttribute('tabindex')).toBe(false);
      await cleanup();
      over = 200;
      show(Settling, { log, kind: 'text' });
      await click('#opener');
      await settle();
      expect($('[data-dialog-body]').getAttribute('tabindex')).toBe('0');
      // It does not take the focus a control would.
      expect(focused()).toBe('Cancel');
    } finally {
      scroll.mockRestore();
      client.mockRestore();
    }
  });
});
