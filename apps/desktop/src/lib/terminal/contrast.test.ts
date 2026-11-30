// @vitest-environment happy-dom
// What xterm.js's own renderer draws for inverse and dim text, in both themes. A failure after an
// update of xterm.js means `fixContrast` no longer finds the renderer's function.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANSI, contrast, dimmed, mix, parseHex, TOKENS, type Rgb } from '$lib/palette';
import { applyLook, type LookSettings, type Theme } from '$lib/theme.svelte';
import { openTerminal, type OpenTerminal } from './testing';

const apply = (theme: Theme) =>
  applyLook(
    { dataset: {}, style: { setProperty: () => {}, removeProperty: () => '' } } as unknown as HTMLElement,
    { theme, darkPalette: 'zinc', textSize: 'normal', codeFont: 'geistMono' } satisfies LookSettings,
    true,
  );
/** Black's default palette and Fog: what the terminal is drawn in here. */
const tokensOf = (theme: Theme) => TOKENS[theme === 'dark' ? 'zinc' : 'fog'];
const rgb = (hex: string): Rgb => {
  const value = parseHex(hex);
  if (!value) throw new Error(`not a colour: ${hex}`);
  return value;
};

let open: OpenTerminal | null = null;
beforeEach(() => apply('dark'));
afterEach(() => {
  open?.view.dispose();
  open = null;
  vi.restoreAllMocks();
});

/** Draws `sgr` text in a terminal of a theme: the classes and the ink set on the cell itself. */
async function drawn(theme: Theme, sgr: string, text = 'text') {
  apply(theme);
  open?.view.dispose();
  open = openTerminal();
  await open.write(`\x1b[${sgr}m${text}\x1b[m`);
  const cell = open.row(0)[0];
  if (!cell) throw new Error('nothing was drawn');
  const color = cell.style.color;
  return { classes: [...cell.classList].sort(), ink: color === '' ? null : color };
}

describe('inverse text', () => {
  it('has the terminal’s ground as its ink, through xterm’s own class', async () => {
    for (const theme of ['dark', 'light'] as const) {
      expect(await drawn(theme, '7')).toEqual({ classes: ['xterm-bg-257', 'xterm-fg-257'], ink: null });
    }
  });

  it('on a program’s colour too: the ground of red inverse text is red, its ink the terminal’s', async () => {
    for (const theme of ['dark', 'light'] as const) {
      for (const n of [1, 2, 3, 4, 5, 6, 9, 10, 12]) {
        const sgr = n < 8 ? `3${n}` : `9${n - 8}`;
        expect(await drawn(theme, `${sgr};7`), `${sgr} in ${theme}`).toEqual({
          classes: ['xterm-bg-' + n, 'xterm-fg-257'],
          ink: null,
        });
      }
      // On a ground too close to the terminal's the ink is moved until it reads, as any other.
      const { ink } = await drawn(theme, '38;2;70;70;70;7');
      const ground: Rgb = [70, 70, 70];
      if (contrast(rgb(tokensOf(theme).side), ground) >= 4.5) expect(ink).toBeNull();
      else expect(contrast(rgb(ink as string), ground)).toBeGreaterThanOrEqual(4.4);
    }
  });

  it('keeps the tint of a ground the program chose', async () => {
    const { classes, ink } = await drawn('dark', '41;7');
    expect(classes).toEqual(['xterm-bg-257']);
    // Red, moved until it reads on the light ground.
    const [r, g, b] = rgb(ink as string);
    expect(r).toBeGreaterThan(g + 40);
    expect(r).toBeGreaterThan(b + 40);
    expect(contrast([r, g, b], rgb(TOKENS.zinc.fg))).toBeGreaterThanOrEqual(4.4);
  });

  it('plain text is as xterm draws it', async () => {
    expect(await drawn('dark', '0')).toEqual({ classes: [], ink: null });
    expect(await drawn('dark', '31')).toEqual({ classes: ['xterm-fg-1'], ink: null });
    // A colour too close to the ground is moved, as before.
    expect((await drawn('dark', '30')).ink).not.toBeNull();
  });
});

describe('dim text', () => {
  it('steps back and reads, in the default and in every colour', async () => {
    for (const theme of ['dark', 'light'] as const) {
      const side = rgb(tokensOf(theme).side);
      const plain = contrast(rgb(tokensOf(theme).fg), side);
      const { ink } = await drawn(theme, '2');
      expect(contrast(rgb(ink as string), side)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(rgb(ink as string), side)).toBeLessThan(plain / 2);
      for (const sgr of ['31', '32', '33', '34', '35', '36', '37', '90', '96', '38;5;17', '38;2;90;90;90']) {
        const dim = await drawn(theme, `2;${sgr}`);
        expect(contrast(rgb(dim.ink as string), side), `${sgr} in ${theme}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('reads on a ground of its own, and inverse', async () => {
    const { ink } = await drawn('light', '2;44');
    expect(contrast(rgb(ink as string), rgb(ANSI.fog[4] as string))).toBeGreaterThanOrEqual(4.5);
    const inverse = await drawn('dark', '2;7');
    expect(inverse.classes).toContain('xterm-bg-257');
    expect(contrast(rgb(inverse.ink as string), rgb(TOKENS.zinc.fg))).toBeGreaterThanOrEqual(4.5);
  });

  it('leaves drawings alone', async () => {
    expect(await drawn('dark', '2', '│')).toEqual({ classes: ['xterm-dim'], ink: null });
  });
});

describe('the colour of dim text', () => {
  it('is half-way to the ground where that reads, and only as far as it reads elsewhere', () => {
    const black: Rgb = [0, 0, 0];
    const white: Rgb = [255, 255, 255];
    expect(dimmed(white, black, white)).toBe('#808080');
    const red: Rgb = [176, 42, 25];
    const side = rgb(TOKENS.fog.side);
    const shown = rgb(dimmed(red, side, rgb(TOKENS.fog.fg)));
    expect(contrast(shown, side)).toBeGreaterThanOrEqual(4.5);
    // Still that red, a little paler: not mixed towards the text colour.
    expect(contrast(shown, side)).toBeLessThan(contrast(red, side));
    const paler = mix(red, side, (shown[0] - red[0]) / (side[0] - red[0]));
    paler.forEach((v, i) => expect(Math.abs(v - (shown[i] as number))).toBeLessThan(4));
    // What does not read by itself is made readable instead.
    expect(contrast(rgb(dimmed([0, 0, 60], black, white)), black)).toBeGreaterThanOrEqual(4.5);
  });
});
