import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { tv } from './components/ui/tv';
import { cn, twMergeExtension } from './utils';

const theme = readFileSync(new URL('../styles/theme.css', import.meta.url), 'utf8');
/** The names the theme defines in one namespace: `--text-caption` is `caption` of `text`. */
const names = (namespace: string): string[] => [
  ...new Set(
    [...theme.matchAll(new RegExp(`--${namespace}-([a-z0-9-]+?)(?:--[a-z-]+)?:`, 'g'))].map(
      (m) => m[1] as string,
    ),
  ),
];

describe('cn', () => {
  it('keeps a named text size beside a colour, and lets the later size win', () => {
    expect(cn('text-caption text-muted')).toBe('text-caption text-muted');
    expect(cn('text-caption', 'text-base')).toBe('text-base');
    expect(cn('text-base text-fg', 'text-label')).toBe('text-fg text-label');
    expect(cn('text-fg', 'text-attention')).toBe('text-attention');
    expect(cn('text-code leading-5 text-fg')).toBe('text-code leading-5 text-fg');
  });

  it('treats a surface and a dot as a ground', () => {
    expect(cn('surface-card', 'bg-hover')).toBe('bg-hover');
    expect(cn('rounded-full dot-ok', 'bg-faint')).toBe('rounded-full bg-faint');
    expect(cn('bg-fg', 'dot-attention')).toBe('dot-attention');
    expect(cn('bg-selected', 'surface-side')).toBe('surface-side');
    expect(cn('surface-ground hover:bg-hover')).toBe('surface-ground hover:bg-hover');
  });

  it('merges our layers, shadows and radii', () => {
    expect(cn('z-pop', 'z-tip')).toBe('z-tip');
    expect(cn('shadow-pop', 'shadow-none')).toBe('shadow-none');
    expect(cn('rounded-md', 'rounded-xs')).toBe('rounded-xs');
    expect(cn('rounded-lg', 'rounded-pop')).toBe('rounded-pop');
    expect(cn('rounded-pop', 'rounded-2xs')).toBe('rounded-2xs');
    expect(cn('p-2', false, undefined, 'p-4')).toBe('p-4');
  });
});

describe('the merge configuration', () => {
  it('knows every text size, shadow and radius of the theme', () => {
    const known = twMergeExtension.extend.theme;
    expect([...known.text, 'base'].sort()).toEqual(names('text').sort());
    expect([...known.shadow].sort()).toEqual(names('shadow').sort());
    // What is not a T-shirt size has to be named.
    expect([...known.radius].sort()).toEqual(
      names('radius')
        .filter((n) => !/^\d*(?:xs|sm|md|lg|xl)$/.test(n))
        .sort(),
    );
  });

  it('knows every named space, width and line height of the theme', () => {
    const known = twMergeExtension.extend.theme;
    expect([...known.spacing].sort()).toEqual(names('spacing').sort());
    expect([...known.container].sort()).toEqual(names('container').sort());
    expect([...known.leading].sort()).toEqual(names('leading').sort());
    expect(cn('px-3', 'px-card')).toBe('px-card');
    expect(cn('h-row', 'h-8')).toBe('h-8');
    expect(cn('min-h-row', 'min-h-row-2')).toBe('min-h-row-2');
    expect(cn('w-full', 'w-pop-md')).toBe('w-pop-md');
    expect(cn('max-w-chat', 'max-w-none')).toBe('max-w-none');
    expect(cn('leading-row', 'leading-line')).toBe('leading-line');
    expect(cn('text-base leading-row', 'leading-none')).toBe('text-base leading-none');
    expect(cn('gap-2', 'gap-icon')).toBe('gap-icon');
    expect(cn('p-1.5', 'p-inset')).toBe('p-inset');
    expect(cn('font-medium', 'font-semibold')).toBe('font-semibold');
    expect(cn('text-title', 'text-heading')).toBe('text-heading');
  });

  it('knows every surface, dot, chosen row and layer', () => {
    const utilities = [...theme.matchAll(/@utility ([a-z-]+)/g)].map((m) => m[1] as string);
    const groups = twMergeExtension.extend.classGroups;
    expect([...groups['bg-color']].sort()).toEqual(
      utilities.filter((u) => /^(?:surface-|dot-|(?:row|band)-chosen$)/.test(u)).sort(),
    );
    expect([...groups.z].sort()).toEqual(utilities.filter((u) => u.startsWith('z-')).sort());
  });

  it('no colour is named like a text size: `text-<name>` would mean two things', () => {
    const sizes = new Set(names('text'));
    for (const color of names('color')) expect(sizes.has(color), color).toBe(false);
  });

  it('is the one tailwind-variants uses', () => {
    const recipe = tv({
      base: 'surface-card text-caption text-muted',
      variants: { on: { true: 'bg-hover text-fg' }, big: { true: 'text-base' } },
    });
    expect(recipe({ on: true })).toBe('text-caption bg-hover text-fg');
    expect(recipe({ big: true })).toBe('surface-card text-muted text-base');
  });
});
