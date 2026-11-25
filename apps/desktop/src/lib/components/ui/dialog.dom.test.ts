// Dialogs (design-system.md 2.10): the parent closes them, and an action that settles takes one
// click of the user.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { $, all, cleanup, click, focused, press, settle, show, trusted } from './dom';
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
    expect(focused()).toBe('Remove');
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

  it('of an alert is not a click outside', async () => {
    show(Settling, { log, kind: 'alert' });
    await click('#opener');
    await click($('[data-overlay="dialog"]'));
    expect(seen).toEqual([]);
    expect(all('[role="alertdialog"]')).toHaveLength(1);
    await press('Escape');
    expect(seen).toEqual(['esc']);
  });

  it('is nothing while it is busy', async () => {
    show(Settling, { log, kind: 'form', busy: true });
    await click('#opener');
    await press('Escape');
    await click($('[data-overlay="dialog"]'));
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

  it('is named by its title, also where the title is not drawn', async () => {
    show(Settling, { log, kind: 'top' });
    await click('#opener');
    const id = $('[role="dialog"]').getAttribute('aria-labelledby') ?? '';
    const title = document.getElementById(id);
    expect(title?.textContent?.trim()).toBe('Add a remote');
    expect(title?.className).toContain('sr-only');
  });
});
