// What floats over the app in a page (design-system.md 2.8, 5.7): who hears Esc, where the focus
// goes, and that the registry knows everything that floats.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { overlays } from '$lib/overlays.svelte';
import { $, all, cleanup, click, focused, press, settle, show } from './dom';
import Layers from './fixtures/Layers.svelte';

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

  it('comes back into the popover a dialog was opened from', async () => {
    await click('#popover-trigger');
    await click('#in-popover');
    expect(kinds()).toContain('dialog');
    await press('Escape');
    expect(['in-popover', 'popover-trigger']).toContain(focused());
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
