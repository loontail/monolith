// @vitest-environment happy-dom
// Find in a terminal, over a change of the look: while it is open the matches are drawn, and once it
// is closed, however it was closed, the terminal's selections are its own again.

import { SearchAddon } from '@xterm/addon-search';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { terminalFindTheme, terminalTheme } from '$lib/palette';
import { applyLook, type LookSettings, type Theme } from '$lib/theme.svelte';
import { openTerminal, type OpenTerminal } from './testing';

const apply = (theme: Theme) =>
  applyLook(
    { dataset: {}, style: { setProperty: () => {} } } as unknown as HTMLElement,
    { theme, textSize: 'normal', codeFont: 'geistMono' } satisfies LookSettings,
    true,
  );

let open: OpenTerminal;
beforeEach(() => {
  apply('dark');
  open = openTerminal({ search: true });
});
afterEach(() => {
  open.view.dispose();
  vi.restoreAllMocks();
});

const colours = () => open.view.term.options.theme;

describe('find', () => {
  it('selects the match in find’s colours, and says when there is none', async () => {
    await open.write('PS one\r\nPS two\r\n');
    expect(colours()).toEqual(terminalTheme('dark'));
    expect(open.view.find('PS')).toBe(true);
    expect(colours()).toEqual(terminalFindTheme('dark'));
    expect(open.view.term.getSelection()).toBe('PS');
    expect(open.view.find('nowhere')).toBe(false);
  });

  it('closed, it gives the selection back its colours and forgets the words', async () => {
    const next = vi.spyOn(SearchAddon.prototype, 'findNext');
    await open.write('PS one\r\nPS two\r\n');
    open.view.find('PS');
    open.view.clearFind();
    expect(colours()).toEqual(terminalTheme('dark'));
    expect(open.view.term.hasSelection()).toBe(false);

    // The user's own selection, and the theme changes: nothing searches, nothing is lost.
    open.view.term.select(3, 1, 3);
    next.mockClear();
    apply('light');
    expect(next).not.toHaveBeenCalled();
    expect(open.view.term.getSelection()).toBe('two');
    expect(colours()).toEqual(terminalTheme('light'));
  });

  it('emptied, it is closed too', async () => {
    await open.write('PS one\r\n');
    open.view.find('PS');
    expect(open.view.find('')).toBe(false);
    expect(colours()).toEqual(terminalTheme('dark'));
    expect(open.view.term.hasSelection()).toBe(false);
  });

  it('closing what was never used leaves the user’s selection', async () => {
    await open.write('PS one\r\n');
    open.view.term.select(0, 0, 2);
    open.view.clearFind();
    expect(open.view.term.getSelection()).toBe('PS');
  });

  it('open, it follows the theme and stays at its match', async () => {
    await open.write('PS one\r\nPS two\r\nPS three\r\n');
    open.view.find('PS');
    open.view.find('PS');
    const at = open.view.term.getSelectionPosition();
    expect(at?.start.y).toBe(1);
    apply('light');
    expect(colours()).toEqual(terminalFindTheme('light'));
    expect(open.view.term.getSelectionPosition()).toEqual(at);
  });

  it('a disposed terminal finds nothing and closes quietly', () => {
    open.view.dispose();
    expect(open.view.find('PS')).toBe(false);
    open.view.clearFind();
  });
});

describe('keys the window keeps', () => {
  it('a window key reaches the window and not the program; every other key is the program’s', () => {
    open.view.dispose();
    open = openTerminal({ windowKey: (e) => e.key === 'Escape' });
    const typed: string[] = [];
    open.view.term.onData((d) => typed.push(d));
    const heard: string[] = [];
    const listen = (e: KeyboardEvent) => heard.push(e.key);
    document.addEventListener('keydown', listen);
    try {
      const press = (key: string, code: string, keyCode: number) => {
        const e = new KeyboardEvent('keydown', { key, code, keyCode, bubbles: true, cancelable: true });
        open.view.term.textarea?.dispatchEvent(e);
        return e;
      };
      const esc = press('Escape', 'Escape', 27);
      expect(esc.defaultPrevented).toBe(false);
      const tab = press('Tab', 'Tab', 9);
      expect(tab.defaultPrevented).toBe(true);
      expect(typed).toEqual(['\t']);
      expect(heard).toContain('Escape');
    } finally {
      document.removeEventListener('keydown', listen);
    }
  });
});
