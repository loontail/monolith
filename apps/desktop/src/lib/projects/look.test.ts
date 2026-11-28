// How a project looks: the letters its name gives, the colour its folder gives, what the user picked
// over that, and the same names of signs as the core keeps.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PROJECT_GLYPH_ICONS } from '$lib/components/ui/glyphs';
import {
  lettersAt,
  madeLook,
  PROJECT_COLORS,
  PROJECT_GLYPHS,
  projectColor,
  projectLetters,
  projectLook,
  validLetters,
} from './look';

const CORE = readFileSync(
  fileURLToPath(new URL('../../../src-tauri/src/project_meta.rs', import.meta.url)),
  'utf8',
);
/** The strings of a Rust array constant. */
const rustList = (name: string): string[] => {
  const body = CORE.match(new RegExp(`pub const ${name}: \\[&str; \\d+\\] =\\s*\\[([^\\]]*)\\]`, 'u'))?.[1];
  return [...(body ?? '').matchAll(/"([^"]*)"/gu)].map((m) => m[1] as string);
};

describe('the letters of a project', () => {
  it('are the first of its first two words', () => {
    expect(projectLetters('atlas')).toBe('A');
    expect(projectLetters('billing-api')).toBe('BA');
    expect(projectLetters('loontail-launcher')).toBe('LL');
    expect(projectLetters('web_admin.v2')).toBe('WA');
    expect(projectLetters('designTokens')).toBe('DT');
    expect(projectLetters('ops scripts and more')).toBe('OS');
    expect(projectLetters('  -- ')).toBe('?');
    expect(projectLetters('проект-ядро')).toBe('ПЯ');
  });

  it('are one under 26 px', () => {
    expect(lettersAt('BA', 32)).toBe('BA');
    expect(lettersAt('BA', 20)).toBe('B');
    expect(lettersAt('A', 16)).toBe('A');
  });

  it('may be one or two letters or digits the user types', () => {
    expect(['A', 'ab', '9', 'Я1'].every(validLetters)).toBe(true);
    expect(['', ' ', 'abc', 'a!', '#'].some(validLetters)).toBe(false);
  });
});

describe('the colour of a project', () => {
  it('is the same for the same folder, whatever its case or slashes', () => {
    const one = projectColor('C:\\src\\atlas');
    expect(PROJECT_COLORS).toContain(one);
    expect(projectColor('c:/SRC/atlas/')).toBe(one);
    // Folders spread over the colours.
    const many = new Set(Array.from({ length: 60 }, (_, i) => projectColor(`C:\\src\\p${i}`)));
    expect(many.size).toBeGreaterThan(5);
  });
});

describe('the look of a project', () => {
  const atlas = { name: 'billing-api', path: 'C:\\src\\billing' };

  it('is made from its name and folder until the user picks one', () => {
    expect(projectLook(atlas, null)).toEqual(madeLook(atlas));
    expect(madeLook(atlas)).toEqual({ glyph: 'initial', letters: 'BA', color: projectColor(atlas.path) });
  });

  it('takes what the user picked, each part on its own', () => {
    expect(projectLook(atlas, { glyph: 'rocket', letters: null, color: '#B4552D' })).toEqual({
      glyph: 'rocket',
      letters: 'BA',
      color: '#b4552d',
    });
    expect(projectLook(atlas, { glyph: 'initial', letters: 'xy', color: null })).toEqual({
      glyph: 'initial',
      letters: 'XY',
      color: null,
    });
    // A sign or a colour there is not (any more) is the made one.
    expect(projectLook(atlas, { glyph: 'logo', letters: 'abc', color: '#ff0000' })).toEqual(madeLook(atlas));
  });

  it('has the signs and colours of the core, in its order, each with a drawing', () => {
    expect([...PROJECT_GLYPHS]).toEqual(rustList('GLYPHS'));
    expect([...PROJECT_COLORS]).toEqual(rustList('COLORS'));
    for (const glyph of PROJECT_GLYPHS.filter((g) => g !== 'initial'))
      expect(PROJECT_GLYPH_ICONS[glyph], glyph).toBeDefined();
  });
});
