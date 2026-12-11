// What floats over the app in a page: who hears Esc, where the focus
// goes, and that the registry knows everything that floats.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { overlays } from './base/overlays.svelte';
import { $, all, cleanup, click, focused, press, settle, show } from './dom';
import Anchored from './fixtures/Anchored.svelte';
import Layers from './fixtures/Layers.svelte';
import Nested from './fixtures/Nested.svelte';
import Swapping from './fixtures/Swapping.svelte';

let seen: string[] = [];

beforeEach(() => {
  seen = [];
  show(Layers, { log: (what: string) => void seen.push(what) });
});
afterEach(cleanup);

const kinds = () => overlays.list.map((o) => o.kind);

describe('Esc', () => {
  it('closes the menu first, then the dialog, then the window, and never reaches the chat before', async () => {
    await click('#open-settings');
    await click('#in-settings');
    await click('#dialog-menu');
    expect(kinds()).toEqual(['sheet', 'dialog', 'menu']);
    await press('Escape');
    expect(kinds()).toEqual(['sheet', 'dialog']);
    expect(seen).toEqual([]);
    await press('Escape');
    expect(kinds()).toEqual(['sheet']);
    expect(seen).toEqual(['dialog esc']);
    await press('Escape');
    expect(kinds()).toEqual([]);
    expect(seen).toEqual(['dialog esc', 'settings esc']);
    await press('Escape');
    expect(seen).toEqual(['dialog esc', 'settings esc', 'chat']);
  });

  it('closes a popover and a context menu without reaching the chat', async () => {
    await click('#popover-trigger');
    expect(kinds()).toEqual(['popover']);
    await press('Escape');
    expect(kinds()).toEqual([]);
    $('#context-trigger').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await settle();
    expect(kinds()).toEqual(['menu']);
    await press('Escape');
    expect(kinds()).toEqual([]);
    expect(seen).toEqual([]);
  });

  it('is marked as the overlay’s own on everything that has the focus', async () => {
    await click('#open-settings');
    await click('#in-settings');
    await click('#dialog-menu');
    for (const o of overlays.list) expect(o.el.hasAttribute('data-own-esc'), o.kind).toBe(true);
  });
});

describe('a click outside', () => {
  it('closes the dialog over the window alone', async () => {
    await click('#open-settings');
    await click('#in-settings');
    await click($('[data-overlay="dialog"]'));
    expect(kinds()).toEqual(['sheet']);
    expect(seen).toEqual(['dialog outside']);
    await click($('[data-overlay="sheet"]'));
    expect(kinds()).toEqual([]);
    expect(seen).toEqual(['dialog outside', 'settings outside']);
  });

  it('on a notice is none', async () => {
    const notice = document.body.appendChild(document.createElement('div'));
    notice.dataset.overlay = 'notice';
    await click('#open-dialog');
    await click(notice);
    expect(kinds()).toEqual(['dialog']);
    expect(seen).toEqual([]);
  });
});

describe('the focus', () => {
  it('goes into the overlay and back to what opened it', async () => {
    for (const [trigger, overlay] of [
      ['#menu-trigger', '[role="menu"]'],
      ['#popover-trigger', '[data-overlay="popover"]'],
      ['#open-dialog', '[data-overlay="dialog"]'],
      ['#open-settings', '[data-overlay="sheet"]'],
    ] as const) {
      await click(trigger);
      expect($(overlay).contains(document.activeElement), trigger).toBe(true);
      await press('Escape');
      expect(`#${focused()}`, trigger).toBe(trigger);
    }
  });

  it('comes back to the trigger of the menu a dialog was opened from', async () => {
    await click('#menu-trigger');
    await click(all('[role="menuitem"]')[1] as HTMLElement);
    expect(kinds()).toEqual(['dialog']);
    await press('Escape');
    expect(focused()).toBe('menu-trigger');
  });

  it('comes back to the row a context menu was opened on', async () => {
    const row = $('#context-trigger');
    row.tabIndex = 0;
    row.focus();
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await settle();
    await click(all('[role="menuitem"]')[1] as HTMLElement);
    expect(kinds()).toEqual(['dialog']);
    await press('Escape');
    expect(focused()).toBe('context-trigger');
  });

  it('is the popover’s trigger’s as the mouse opens it on the press, and comes back to it', async () => {
    $('#outside').focus();
    const trigger = $('#popover-trigger');
    const down = new PointerEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      button: 0,
      pointerType: 'mouse',
    });
    trigger.dispatchEvent(down);
    await settle();
    // Open as the button went down, as a menu opens; its click opens nothing more.
    expect([kinds(), down.defaultPrevented]).toEqual([['popover'], true]);
    trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    await settle();
    expect(kinds()).toEqual(['popover']);
    expect($('[data-overlay="popover"]').contains(document.activeElement)).toBe(true);
    await press('Escape');
    expect(focused()).toBe('popover-trigger');
    // ArrowDown opens it from the keys, as a menu's trigger.
    await press('ArrowDown');
    expect(kinds()).toEqual(['popover']);
    await press('Escape');
    expect(focused()).toBe('popover-trigger');
  });

  it('comes back to the trigger of the popover a dialog was opened from', async () => {
    await click('#popover-trigger');
    await click('#in-popover');
    expect(kinds()).toEqual(['dialog']);
    await press('Escape');
    expect(kinds()).toEqual([]);
    expect(focused()).toBe('popover-trigger');
  });

  it('comes back from a dialog whose field takes it at once', async () => {
    $('#outside').focus();
    await press('k', { ctrlKey: true });
    expect(focused()).toBe('Search');
    await press('Escape');
    expect(focused()).toBe('outside');
  });
});

describe('a dialog or the window', () => {
  it.each([
    ['#menu-trigger', 'k', 'dialog'],
    ['#popover-trigger', 'k', 'dialog'],
    ['#menu-trigger', ',', 'sheet'],
    ['#popover-trigger', ',', 'sheet'],
  ])('that a key opens over %s closes it first', async (trigger, key, kind) => {
    await click(trigger);
    await press(key, { ctrlKey: true });
    expect(kinds()).toEqual([kind]);
    expect($(`[data-overlay="${kind}"]`).contains(document.activeElement)).toBe(true);
    await press('Escape');
    expect(kinds()).toEqual([]);
    expect(`#${focused()}`).toBe(trigger);
    expect(seen).toEqual([kind === 'dialog' ? 'search esc' : 'settings esc']);
  });

  it('that a key opens over a context menu closes it first', async () => {
    const row = $('#context-trigger');
    row.tabIndex = 0;
    row.focus();
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await settle();
    await press('k', { ctrlKey: true });
    expect(kinds()).toEqual(['dialog']);
    await press('Escape');
    expect(focused()).toBe('context-trigger');
  });

  it('throws where it stands in a menu or popover, which would close with it', () => {
    expect(() => show(Nested, { inner: 'dialog' })).toThrow(/stands beside/);
  });
});

describe('the right button of the mouse', () => {
  const pressRight = async (target: string | Element) => {
    const el = typeof target === 'string' ? $(target) : target;
    const init = { bubbles: true, cancelable: true, button: 2, clientX: 5, clientY: 5 };
    el.dispatchEvent(new PointerEvent('pointerdown', { ...init, pointerType: 'mouse', pointerId: 1 }));
    el.dispatchEvent(new MouseEvent('contextmenu', init));
    await settle();
  };

  it.each(['#menu-trigger', '#popover-trigger'])('outside closes %s', async (trigger) => {
    await click(trigger);
    await pressRight('#outside');
    expect(kinds()).toEqual([]);
  });

  it('opens a context menu in the place of what was open', async () => {
    await click('#menu-trigger');
    await pressRight('#context-trigger');
    expect(kinds()).toEqual(['menu']);
    expect(all('[role="menu"]').map((m) => m.getAttribute('aria-label'))).toEqual(['Row']);
    await pressRight('#context-trigger');
    expect(kinds()).toEqual(['menu']);
    await press('Escape');
    expect(kinds()).toEqual([]);
  });

  it('inside a popover closes nothing, also in a menu over it', async () => {
    await click('#popover-trigger');
    await pressRight('#in-popover');
    expect(kinds()).toEqual(['popover']);
    await pressRight('#in-popover-row');
    expect(kinds()).toEqual(['popover', 'menu']);
    await pressRight('#in-popover');
    expect(kinds()).toEqual(['popover']);
  });
});

describe('closeFloating', () => {
  it('closes menus and popovers by their own state, not by an Esc the chat could hear', async () => {
    await click('#open-dialog');
    await click('#dialog-menu');
    expect(kinds()).toEqual(['dialog', 'menu']);
    overlays.closeFloating();
    await settle();
    expect(kinds()).toEqual(['dialog']);
    await press('Escape');
    await click('#popover-trigger');
    overlays.closeFloating();
    await settle();
    expect(kinds()).toEqual([]);
    expect(seen).toEqual(['dialog esc']);
  });
});

describe('a popover that hangs from a field it does not belong to', () => {
  beforeEach(async () => {
    await cleanup();
    show(Anchored, {});
  });

  it('closes on a press in that field, and the field gets the focus', async () => {
    await click('#opener');
    expect(kinds()).toEqual(['popover']);
    expect($('[data-overlay="popover"]').contains(document.activeElement)).toBe(true);
    await click('#field');
    expect(kinds()).toEqual([]);
    expect(focused()).toBe('field');
  });

  it('closes again from the button that opened it, which keeps the focus', async () => {
    await click('#opener');
    expect(kinds()).toEqual(['popover']);
    await click('#opener');
    expect(kinds()).toEqual([]);
    expect(focused()).toBe('opener');
  });

  it('gives the focus back to its opener when a press lands on nothing that takes it', async () => {
    await click('#opener');
    await click('#box');
    expect(kinds()).toEqual([]);
    expect(focused()).toBe('opener');
  });
});

describe('the registry', () => {
  it('keeps a dialog that comes in the flush where another overlay leaves and one comes', async () => {
    show(Swapping, {});
    await settle();
    expect(kinds()).toEqual(['notice']);
    await click('#open-dialog');
    await settle();
    expect(all('#over')).toHaveLength(1);
    expect(kinds()).toEqual(['dialog', 'notice']);
    await press('Escape');
    await settle();
    expect([all('#side'), kinds()]).toEqual([[$('#side')], ['notice']]);
  });
});

describe('a field in a layer of a settings row', () => {
  it('has its own name, not the row’s', async () => {
    await cleanup();
    show(Nested, { inner: 'layers' });
    await settle();
    for (const words of ['In the row', 'In the popover', 'In the dialog']) {
      const label = all('label').find((l) => l.textContent === words);
      const input = document.getElementById(label?.getAttribute('for') ?? '');
      expect(input?.tagName, words).toBe('INPUT');
      expect(input?.hasAttribute('aria-labelledby'), words).toBe(false);
    }
    for (const id of ['#loose', '#switch']) expect($(id).hasAttribute('aria-describedby')).toBe(false);
  });
});

describe('roles', () => {
  it('say what each overlay is, and its name', async () => {
    await click('#open-settings');
    await click('#in-settings');
    const [settings, dialog] = all('[role="dialog"]');
    expect(settings?.getAttribute('aria-label')).toBe('Settings');
    expect(settings?.getAttribute('aria-modal')).toBe('true');
    const titled = dialog?.getAttribute('aria-labelledby') ?? '';
    expect(document.getElementById(titled)?.textContent?.trim()).toBe('Dialog');
  });
});
