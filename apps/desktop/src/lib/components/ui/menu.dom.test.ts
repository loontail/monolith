// Menus: a menu that picks only picks.

import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { $, all, cleanup, click, focused, press, settle, show, trusted } from './dom';
import Menus from './fixtures/Menus.svelte';
import { menuPanel, menuRow } from './menu/look';
import { SUB_OPEN_DELAY } from './menu/place';
import TipLayer from './TipLayer.svelte';

let seen: string[] = [];
const log = (what: string) => void seen.push(what);

beforeEach(() => void (seen = []));
afterEach(cleanup);

const rows = () => all('[role^="menuitem"]');
const row = (text: string) => {
  const el = rows().find((r) => r.textContent?.includes(text));
  if (!el) throw new Error(`no row ${text}`);
  return el;
};

describe('a menu that picks', () => {
  it.each(['item', 'toggle', 'stepper'] as const)('throws when a %s stands in it', (wrong) => {
    expect(() => show(Menus, { log, wrong, open: true })).toThrow(/picks only picks/);
  });

  it('opens on what is picked, moves with the arrows and picks', async () => {
    show(Menus, { log });
    await click('#pick');
    expect(focused()).toContain('Claude Work');
    expect(row('Claude Work').getAttribute('aria-checked')).toBe('true');
    await press('ArrowDown');
    expect(focused()).toContain('Claude Personal');
    await press('Enter');
    expect(all('[role="menu"]')).toEqual([]);
    expect($('#pick').textContent).toContain('personal');
    expect(seen).toEqual(['personal']);
  });

  it('opened by the pointer, lights what is picked only once a key or the pointer moves', async () => {
    show(Menus, { log });
    await click('#pick');
    const panel = () => $('[role="menu"]');
    expect(focused()).toContain('Claude Work');
    expect(panel().hasAttribute('data-quiet')).toBe(true);
    await press('ArrowDown');
    expect(panel().hasAttribute('data-quiet')).toBe(false);
    await press('Escape');
    await click('#pick');
    expect(panel().hasAttribute('data-quiet')).toBe(true);
    panel().dispatchEvent(new PointerEvent('pointermove', { bubbles: true }));
    await settle();
    expect(panel().hasAttribute('data-quiet')).toBe(false);
    await press('Escape');
    // By a key: lit at once.
    $('#pick').focus();
    await press('Enter');
    expect(focused()).toContain('Claude Work');
    expect(panel().hasAttribute('data-quiet')).toBe(false);
  });

  it('with a listener leaves the choice to its parent', async () => {
    show(Menus, { log, decides: true });
    await click('#pick');
    await click(row('Claude Personal'));
    expect(seen).toEqual(['personal', 'asked personal']);
    expect($('#pick').textContent).toContain('work');
  });

  it('asks nothing when the current one is picked again, but says so to its row', async () => {
    show(Menus, { log, decides: true });
    await click('#pick');
    await click(row('Claude Work'));
    expect(seen).toEqual(['work']);
    expect(all('[role="menu"]')).toEqual([]);
  });

  it('names its groups by the label over them', async () => {
    show(Menus, { log });
    await click('#pick');
    const group = $('[role="menu"] [role="group"]');
    expect(document.getElementById(group.getAttribute('aria-labelledby') ?? '')?.textContent).toBe('Account');
  });

  it('is named by what opens it, or by its own name', async () => {
    show(Menus, { log });
    await click('#pick');
    expect($('[role="menu"]').getAttribute('aria-labelledby')).toBe('pick');
    await press('Escape');
    await click('#action');
    expect($('[role="menu"]').getAttribute('aria-label')).toBe('More');
  });

  it('opens on its first row while nothing is picked; an empty value is one like any other', async () => {
    const models = [
      ['', 'As the account'],
      ['opus', 'Opus'],
    ] as const;
    show(Menus, { log, models });
    await click('#plain');
    expect(focused()).toBe('As the account');
    expect(rows().map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'false']);
    await press('Enter');
    expect(seen).toEqual(['model ']);
    await click('#plain');
    expect(rows().map((r) => r.getAttribute('aria-checked'))).toEqual(['true', 'false']);
  });

  it('says that there is nothing to pick, to the keys too', async () => {
    show(Menus, { log });
    await click('#plain');
    expect(focused()).toBe('Nothing to choose');
    expect(row('Nothing to choose').getAttribute('aria-disabled')).toBe('true');
    await press('Enter');
    expect(all('[role="menu"]')).toHaveLength(1);
  });

  it('is not used by the key that opened it, while that is held', async () => {
    show(Menus, { log });
    $('#pick').focus();
    await press('Enter');
    await press('ArrowDown');
    for (const held of ['Enter', ' ']) await press(held, { repeat: true });
    expect(all('[role="menu"]')).toHaveLength(1);
    expect(seen).toEqual([]);
    await press('Enter');
    expect(seen).toEqual(['personal']);
  });

  it('gives the focus back to its trigger when a press outside leaves it nowhere', async () => {
    show(Menus, { log });
    await click('#pick');
    await click(document.body);
    expect(all('[role="menu"]')).toEqual([]);
    expect(focused()).toBe('pick');
  });

  it('keeps a row that cannot be picked reachable, says why, and stays open', async () => {
    show(TipLayer, {});
    show(Menus, { log });
    await click('#pick');
    const off = row('Claude Client');
    expect(off.getAttribute('aria-disabled')).toBe('true');
    expect(off.getAttribute('aria-description')).toBe('Off for Claude Work chats');
    await click(off);
    expect(all('[role="menu"]')).toHaveLength(1);
    // The click says the reason at the row, at once.
    expect($('[role="tooltip"][data-state="open"]').textContent.trim()).toBe('Off for Claude Work chats');
    await click(row('Claude Shared'));
    expect(row('Claude Shared').getAttribute('aria-busy')).toBe('true');
    expect(all('[role="menu"]')).toHaveLength(1);
    expect($('#pick').textContent).toContain('work');
  });

  it('a row whose thing is at work elsewhere shows a spinner and still leads there', async () => {
    show(Menus, { log });
    await click('#pick');
    const side = row('Claude Side');
    expect(side.querySelectorAll('.spinner')).toHaveLength(1);
    expect(side.getAttribute('aria-busy')).toBeNull();
    expect(row('Claude Work').querySelectorAll('.spinner')).toHaveLength(0);
    await click(side);
    expect(seen).toEqual(['side']);
    expect(all('[role="menu"]')).toEqual([]);
  });

  it('shows what is on its way and what failed, and reads it again without closing', async () => {
    show(Menus, { log });
    await click('#pick');
    expect($('[role="menu"]').textContent).toContain('Loading…');
    // A menu holds menu items: the reason is one that cannot be chosen, and describes Try again.
    const why = $('[role="menu"] [data-menu-failed]');
    expect([why.getAttribute('role'), why.getAttribute('aria-disabled')]).toEqual(['menuitem', 'true']);
    expect(why.textContent?.trim()).toBe('The rest could not be read');
    expect(row('Try again').getAttribute('aria-describedby')).toBe(why.id);
    await click(row('Try again'));
    expect(seen).toEqual(['retry']);
    expect(all('[role="menu"]')).toHaveLength(1);
    await click(row('Link an AI account'));
    expect(seen).toEqual(['retry', 'add']);
    expect(all('[role="menu"]')).toEqual([]);
  });

  it('closes on a second click on its trigger', async () => {
    show(Menus, { log });
    await click('#pick');
    expect(all('[role="menu"]')).toHaveLength(1);
    await click('#pick');
    expect(all('[role="menu"]')).toEqual([]);
    expect(focused()).toBe('pick');
  });
});

describe('a menu of actions', () => {
  /** A press of the mouse, which gives the focus to what it is on unless that is prevented. */
  const mouse = async (name: string) => {
    const el = $(`[aria-label="${name}"]`);
    if (el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))) el.focus();
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    await settle();
  };

  it('runs one and closes; a disabled row does nothing', async () => {
    show(Menus, { log });
    await click('#action');
    expect(row('Disabled').getAttribute('aria-disabled')).toBe('true');
    await click(row('Disabled'));
    expect(seen).toEqual([]);
    await click(row('Find in page'));
    expect(seen).toEqual(['find']);
    expect(all('[role="menu"]')).toEqual([]);
  });

  it('runs a row once: the second click of a quick double one lands on a menu that is going', async () => {
    show(Menus, { log });
    await click('#action');
    const find = row('Find in page');
    // Both clicks before the menu has gone from the page.
    find.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    find.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 }));
    await settle();
    expect(seen).toEqual(['find']);
  });

  it('takes no click while it goes, and shades a row at once while it is pressed', () => {
    // What is going lets the pointer through to what is under it, over bits-ui's own style.
    expect(menuPanel).toContain('data-[state=closed]:pointer-events-none!');
    expect(menuRow()).toContain(
      '[&[data-highlighted]:active:not([data-why],[data-disabled],[aria-disabled=true])]:[--veil:var(--row-pressed,var(--pressed))]',
    );
  });

  it("says whether the user's own pointer or key chose a row, and not of a script's click", async () => {
    show(Menus, { log });
    await click('#action');
    await click(row('Delete'));
    await click('#action');
    await trusted(row('Delete'));
    await click('#action');
    row('Delete').focus();
    const enter = new KeyboardEvent('keydown', {
      key: 'Enter',
      code: 'Enter',
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(enter, 'isTrusted', { value: true });
    row('Delete').dispatchEvent(enter);
    await settle();
    expect(seen).toEqual(['delete', 'delete by the user', 'delete by the user']);
  });

  it('steps a value with the arrows, the buttons and Enter, and stays open', async () => {
    show(Menus, { log });
    await click('#action');
    row('Zoom').focus();
    await press('ArrowRight');
    expect(row('Zoom').getAttribute('aria-label')).toBe('Zoom 110%');
    await press('ArrowLeft');
    await press('ArrowLeft');
    expect(row('Zoom').getAttribute('aria-label')).toBe('Zoom 90%');
    await mouse('Larger');
    await mouse('Larger');
    expect(focused()).toBe('Zoom 110%');
    await press('Enter');
    expect(focused()).toBe('Zoom 100%');
    expect(all('[role="menu"]')).toHaveLength(1);
    // The value's button goes with a press on it; the row has the keys.
    await mouse('Smaller');
    // Its name begins with what it shows (WCAG 2.5.3), then says what a press does.
    await mouse('90%, Reset zoom');
    expect(all('[aria-label$="Reset zoom"]')).toEqual([]);
    expect(focused()).toBe('Zoom 100%');
    await press('ArrowRight');
    expect(focused()).toBe('Zoom 110%');
    await press('ArrowDown');
    expect(focused()).toBe('Word wrap');
  });

  it('opens a submenu beside its row, runs its choice and closes both', async () => {
    show(Menus, { log });
    await click('#action');
    const ignore = row('Ignore');
    expect(ignore.getAttribute('aria-haspopup')).toBe('menu');
    ignore.focus();
    await press('ArrowRight');
    expect(all('[role="menu"]')).toHaveLength(2);
    expect(focused()).toBe('This file');
    await press('ArrowLeft');
    expect(all('[role="menu"]')).toHaveLength(1);
    expect(focused()).toBe('Ignore');
    await press('ArrowRight');
    await press('ArrowDown');
    await press('Enter');
    expect(seen).toEqual(['ignore folder']);
    expect(all('[role="menu"]')).toEqual([]);
  });

  it('opens a submenu where the pointer rests on its row, not where it passes over it', async () => {
    show(Menus, { log });
    await click('#action');
    const ignore = row('Ignore');
    const move = () =>
      ignore.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' }));
    move();
    ignore.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
    await new Promise((done) => setTimeout(done, SUB_OPEN_DELAY + 40));
    await settle();
    expect(all('[role="menu"]')).toHaveLength(1);
    move();
    // At once, not after a wait that a busy machine stretches past the delay.
    flushSync();
    expect(all('[role="menu"]')).toHaveLength(1);
    await new Promise((done) => setTimeout(done, SUB_OPEN_DELAY + 40));
    await settle();
    expect(all('[role="menu"]')).toHaveLength(2);
  });

  it('toggles', async () => {
    show(Menus, { log });
    await click('#action');
    expect(row('Word wrap').getAttribute('aria-checked')).toBe('false');
    await click(row('Word wrap'));
    await click('#action');
    expect(row('Word wrap').getAttribute('aria-checked')).toBe('true');
  });

  it('says the keys of a row to a screen reader once', async () => {
    show(Menus, { log });
    await click('#action');
    const find = row('Find in page');
    expect(find.getAttribute('aria-keyshortcuts')).toBe('Control+F');
    expect(find.querySelector('[aria-hidden="true"]')?.textContent).toBe('Ctrl F');
  });
});
