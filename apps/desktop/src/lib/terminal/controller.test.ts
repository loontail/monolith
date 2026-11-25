// @vitest-environment happy-dom
// An open terminal over a change of the look: it is drawn again in the new theme, in the new size and
// font, at the size that fits now, and what the user selected stays selected.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { terminalTheme } from '$lib/palette';
import { applyLook, codeFamily, type LookSettings } from '$lib/theme.svelte';
import { openTerminal, type OpenTerminal } from './testing';

const NORMAL: LookSettings = { theme: 'dark', textSize: 'normal', codeFont: 'geistMono' };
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
    expect(options().theme).toEqual(terminalTheme('dark'));
    open.view.term.select(3, 1, 3);
    apply({ theme: 'light' });
    expect(options().theme).toEqual(terminalTheme('light'));
    expect(open.view.term.getSelection()).toBe('two');
    // What xterm.js draws with, not only what it was told.
    const viewport = open.view.host.querySelector<HTMLElement>('.xterm-scrollable-element');
    expect(viewport?.style.backgroundColor).toBe(terminalTheme('light').background);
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
