// @vitest-environment happy-dom
// An open terminal over a change of the look: it is drawn again in the new theme, in the new size and
// font, at the size that fits now, and what the user selected stays selected.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { terminalTheme } from '$lib/palette';
import { applyLook, codeFamily, type LookSettings } from '$lib/theme.svelte';
import { openTerminal, type OpenTerminal } from './testing';

const NORMAL: LookSettings = {
  theme: 'dark',
  darkPalette: 'zinc',
  textSize: 'normal',
  codeFont: 'geistMono',
};
const apply = (chosen: Partial<LookSettings>) =>
  applyLook(
    { dataset: {}, style: { setProperty: () => {}, removeProperty: () => '' } } as unknown as HTMLElement,
    { ...NORMAL, ...chosen },
    true,
  );

let open: OpenTerminal;
beforeEach(() => {
  apply({});
  open = openTerminal();
});
afterEach(() => {
  open.view.dispose();
  vi.restoreAllMocks();
  apply({});
});

const options = () => open.view.term.options;

describe('a change of the look', () => {
  it('recolours an open terminal and keeps its selection', async () => {
    await open.write('PS one\r\nPS two\r\n');
    expect(options().theme).toEqual(terminalTheme('zinc'));
    open.view.term.select(3, 1, 3);
    apply({ theme: 'light' });
    expect(options().theme).toEqual(terminalTheme('fog'));
    expect(open.view.term.getSelection()).toBe('two');
    // What xterm.js draws with, not only what it was told.
    const viewport = open.view.host.querySelector<HTMLElement>('.xterm-scrollable-element');
    expect(viewport?.style.backgroundColor).toBe(terminalTheme('fog').background);
    // Black's palette too.
    apply({ darkPalette: 'midnight' });
    expect(options().theme).toEqual(terminalTheme('midnight'));
  });

  it('follows the text size and the code font, and fits again', () => {
    const fit = vi.spyOn(open.view, 'fit');
    apply({ textSize: 'large', codeFont: 'consolas' });
    expect(options().fontSize).toBe(13.5);
    expect(options().fontFamily).toBe(codeFamily('consolas'));
    expect(fit).toHaveBeenCalled();
  });

  it('is over for a terminal that is gone', () => {
    const theme = options().theme;
    open.view.dispose();
    apply({ theme: 'light' });
    expect(options().theme).toEqual(theme);
  });
});

describe('a terminal whose process ended', () => {
  const key = (init: KeyboardEventInit & { keyCode: number }) => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    open.view.term.textarea?.dispatchEvent(event);
    return event;
  };
  const tab = { key: 'Tab', code: 'Tab', keyCode: 9 };

  it('takes no more input, and its keys are the page’s', async () => {
    const write = vi.spyOn(open.view.source, 'write');
    await open.write('PS C:\\src> exit\r\n');
    expect(key(tab).defaultPrevented).toBe(true);
    expect(write).toHaveBeenLastCalledWith('\t');
    await open.write('');
    expect(open.view.host.querySelector('.xterm-cursor')).not.toBeNull();
    write.mockClear();

    open.view.end();
    // Tab and Shift+Tab move on to the page's controls; nothing is typed, pasted or put in.
    expect(key(tab).defaultPrevented).toBe(false);
    expect(key({ ...tab, shiftKey: true }).defaultPrevented).toBe(false);
    key({ key: 'x', code: 'KeyX', keyCode: 88 });
    open.view.term.paste('echo nobody typed this\r');
    open.view.term.input('y');
    expect(write).not.toHaveBeenCalled();
    // A right click without a selection pastes nothing, so the clipboard is not read.
    const readText = vi.fn(async () => 'dir\r');
    vi.stubGlobal('navigator', { ...navigator, clipboard: { readText, writeText: vi.fn(async () => {}) } });
    open.view.host.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(readText).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    // Its cursor is gone; what it printed stays to be selected and copied.
    await open.write('');
    expect(open.view.host.querySelector('.xterm-cursor')).toBeNull();
    open.view.term.selectAll();
    expect(open.view.term.getSelection()).toContain('PS C:\\src> exit');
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
