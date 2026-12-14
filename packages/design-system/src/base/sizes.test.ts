// lib/sizes.ts and lib/typography.ts repeat what JavaScript needs of src/styles/tokens.css and
// theme.css: the same numbers, the same roles.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  FRAME_GAP,
  GROUP_GAP,
  INSET,
  PANEL_RADIUS,
  POP_WIDTH,
  ROW,
  ROW_2,
  ROW_GAP,
  ROW_LABEL,
  SIGN,
} from './sizes';
import { canvasFont, familyFont, TERMINAL_LEADING, TEXT_ROLES, WEIGHTS } from './typography';

const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const tokens = strip(readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8'));
const theme = strip(readFileSync(new URL('../styles/theme.css', import.meta.url), 'utf8'));
const source = readFileSync(new URL('./typography.ts', import.meta.url), 'utf8');

/** The value of `--name` in a stylesheet's first declaration of it. */
function value(css: string, name: string): string {
  const found = new RegExp(String.raw`(?<![\w-])--${name}:\s*([^;]+);`).exec(css);
  if (!found) throw new Error(`no --${name}`);
  return (found[1] as string).trim();
}
const px = (css: string, name: string) => {
  const found = /^(\d+(?:\.\d+)?)px$/.exec(value(css, name));
  if (!found) throw new Error(`--${name} is no px`);
  return Number(found[1]);
};

describe('the sizes JavaScript knows', () => {
  it('are the tokens’', () => {
    expect(ROW).toBe(px(tokens, 'space-row'));
    expect(ROW_2).toBe(px(tokens, 'space-row-2'));
    expect(ROW_LABEL).toBe(px(tokens, 'space-row-label'));
    expect(ROW_GAP).toBe(px(tokens, 'space-rows'));
    expect(GROUP_GAP).toBe(px(tokens, 'space-groups'));
    expect(INSET).toBe(px(tokens, 'space-inset'));
    expect(FRAME_GAP).toBe(px(tokens, 'space-frame-gap'));
    expect(PANEL_RADIUS).toBe(px(theme, 'radius-lg'));
    expect(SIGN).toBe(px(tokens, 'space-sign'));
    expect(POP_WIDTH).toEqual({
      sm: px(tokens, 'w-pop-sm'),
      md: px(tokens, 'w-pop-md'),
      lg: px(tokens, 'w-pop-lg'),
    });
  });

  it('each have a utility: every value of tokens.css is mapped by name, and no width is a spacing', () => {
    const named = (prefix: string) =>
      [...tokens.matchAll(new RegExp(String.raw`(?<![\w-])--${prefix}-([a-z0-9-]+):`, 'g'))].map(
        (m) => m[1] as string,
      );
    for (const name of named('space')) expect(value(theme, `spacing-${name}`)).toBe(`var(--space-${name})`);
    for (const name of named('w')) expect(value(theme, `container-${name}`)).toBe(`var(--w-${name})`);
    // `w-<name>` takes a spacing's value before a container's.
    const spacing = new Set(named('space'));
    expect(named('w').filter((name) => spacing.has(name))).toEqual([]);
    for (const reset of ['--container-*: initial;', '--leading-*: initial;', '--tracking-*: initial;'])
      expect(theme).toContain(reset);
  });
});

describe('the type JavaScript knows', () => {
  it('has the roles of theme.css, each with its classes written out whole', () => {
    const roles = [...theme.matchAll(/(?<![\w-])--text-([a-z]+):\s/g)].map((m) => m[1]);
    expect([...TEXT_ROLES].sort()).toEqual([...new Set(roles)].sort());
    for (const role of TEXT_ROLES) expect(source).toContain(`'text-${role}`);
  });

  it('has the three weights and the terminal’s line height of tokens.css', () => {
    expect(WEIGHTS).toEqual({
      normal: Number(value(tokens, 'weight-normal')),
      medium: Number(value(tokens, 'weight-medium')),
      semibold: Number(value(tokens, 'weight-semibold')),
    });
    expect(value(theme, 'font-weight-\\*')).toBe('initial');
    expect(TERMINAL_LEADING).toBe(Number(value(tokens, 'lh-terminal')));
  });

  it('makes a canvas font of an element’s style, larger by a scale', () => {
    const style = {
      fontStyle: 'normal',
      fontVariantCaps: 'normal',
      fontWeight: '600',
      fontSize: '13.5px',
      fontFamily: '"Geist Variable", sans-serif',
    };
    expect(canvasFont(style)).toBe('normal 600 13.5px "Geist Variable", sans-serif');
    expect(canvasFont({ ...style, fontVariantCaps: 'small-caps' }, 2)).toBe(
      'normal small-caps 600 27px "Geist Variable", sans-serif',
    );
    expect(familyFont("'Fira Code', serif", 32)).toBe("32px 'Fira Code', serif");
  });
});
