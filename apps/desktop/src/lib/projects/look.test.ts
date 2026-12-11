// How a project looks: the letters its name gives, the colour its folder gives, what the user picked
// over that (a sign, an emoji, letters, a colour of the palette), and what the icon editor takes and
// gives back.

import { describe, expect, it } from 'vitest';
import { lettersAt } from '@monolith/design-system/glyphs';
import { paletteColor } from '@monolith/design-system/identity';
import {
  editorLook,
  lookToStore,
  madeLook,
  PROJECT_COLORS,
  projectColor,
  projectLetters,
  projectLook,
  validLetters,
} from './look';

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

  it('a folder gives is one of the palette', () => {
    expect(PROJECT_COLORS.every((c) => paletteColor(c) === c)).toBe(true);
  });
});

describe('the look of a project', () => {
  const atlas = { name: 'billing-api', path: 'C:\\src\\billing' };

  it('is made from its name and folder until the user picks one', () => {
    expect(projectLook(atlas, null)).toEqual(madeLook(atlas));
    expect(madeLook(atlas)).toEqual({
      glyph: 'initial',
      letters: 'BA',
      color: projectColor(atlas.path),
      emoji: null,
    });
  });

  it('takes what the user picked, each part on its own', () => {
    expect(projectLook(atlas, { glyph: 'rocket', letters: null, color: '#B4552D' })).toEqual({
      glyph: 'rocket',
      letters: 'BA',
      color: '#b4552d',
      emoji: null,
    });
    expect(projectLook(atlas, { glyph: 'initial', letters: 'xy', color: null })).toEqual({
      glyph: 'initial',
      letters: 'XY',
      color: null,
      emoji: null,
    });
    // Any colour of the palette, not only those a folder gives; an emoji over the sign.
    expect(projectLook(atlas, { glyph: 'rocket', letters: null, color: '#c7454f', emoji: 'fox' })).toEqual({
      glyph: 'initial',
      letters: 'BA',
      color: '#c7454f',
      emoji: 'fox',
    });
    // A sign, an emoji or a colour there is not (any more) is the made one.
    expect(projectLook(atlas, { glyph: 'logo', letters: 'abc', color: '#ff0000', emoji: '../x' })).toEqual(
      madeLook(atlas),
    );
  });

  it('goes to the icon editor with the letters its user typed only, and back', () => {
    expect(editorLook(atlas, null)).toEqual({
      glyph: 'initial',
      emoji: null,
      letters: null,
      color: projectColor(atlas.path),
    });
    expect(editorLook(atlas, { glyph: 'initial', letters: 'xy', color: null })).toMatchObject({
      letters: 'XY',
    });
    // The made look is nothing kept; anything else is kept as it is.
    expect(lookToStore(atlas, editorLook(atlas, null))).toBeNull();
    expect(lookToStore(atlas, { glyph: 'initial', emoji: 'fox', letters: null, color: '#677181' })).toEqual({
      glyph: 'initial',
      emoji: 'fox',
      letters: null,
      color: '#677181',
    });
  });
});
