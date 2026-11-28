import { describe, expect, it } from 'vitest';
import {
  AVATAR_COLORS,
  AUTHOR_RINGS,
  glyphOf,
  hostLetter,
  identityColor,
  initials,
  MARK_GLYPHS,
  RING_COLORS,
  ringColor,
  safeColor,
  softMark,
} from './identity';
import { contrast, over, parseHex, TOKENS, type Rgb } from './palette';

const rgb = (hex: string): Rgb => {
  const value = parseHex(hex);
  if (!value) throw new Error(`not a colour: ${hex}`);
  return value;
};

describe('account colours', () => {
  it('are eight, all different', () => {
    expect(AVATAR_COLORS).toHaveLength(8);
    expect(new Set(AVATAR_COLORS).size).toBe(8);
  });

  it('are the stored ones, slate for anything unusable', () => {
    expect(identityColor('#123456')).toBe('#123456');
    expect(identityColor('red; background: url(https://x)')).toBe('#3d4450');
    expect(identityColor('')).toBe('#3d4450');
  });
});

describe('rings', () => {
  it('stand out on every surface of both themes', () => {
    for (const color of [...RING_COLORS, ...AUTHOR_RINGS]) {
      for (const theme of ['dark', 'light'] as const) {
        const t = TOKENS[theme];
        const solid = [t.ground, t.side, t.card, t['selected-base'], t['selected-side']].map(rgb);
        const hovered = [t.ground, t.side, t.card].map((g) => over(t.hover, rgb(g)));
        for (const ground of [...solid, ...hovered])
          expect(contrast(rgb(color), ground), `${color} in ${theme}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('are the same for an author every time, whatever the case of the address', () => {
    expect(ringColor('Ann@Example.com ')).toBe(ringColor('ann@example.com'));
    const seen = new Set(Array.from({ length: 60 }, (_, i) => ringColor(`person${i}@example.com`)));
    expect(seen.size).toBe(AUTHOR_RINGS.length);
    for (const color of seen) expect(AUTHOR_RINGS).toContain(color);
  });
});

describe('letters', () => {
  it('are the first letters of the first two words', () => {
    expect(initials('Work')).toBe('W');
    expect(initials('home lab')).toBe('HL');
    expect(initials('  side-project  x ')).toBe('SP');
    expect(initials('Серёжа')).toBe('С');
    expect(initials('   ')).toBe('?');
  });

  it('stand for a Git host', () => {
    const kinds = ['github', 'gitlab', 'bitbucket', 'gitea', 'azureDevops', 'ssh'] as const;
    expect(kinds.map(hostLetter)).toEqual(['G', 'L', 'B', 'F', 'A', 'S']);
  });
});

describe('soft marks', () => {
  const themes = ['dark', 'light'] as const;

  it('carry a letter or a sign that reads, in both themes, on any stored colour', () => {
    for (const color of [...AVATAR_COLORS, ...RING_COLORS, '#ffff00', '#000000', '#ffffff', '#5b8def']) {
      const marks = softMark(color);
      for (const theme of themes) {
        const { ground, ink } = marks[theme];
        expect(
          [ground, ink].every((c) => /^#[0-9a-f]{6}$/.test(c)),
          `${color} in ${theme}`,
        ).toBe(true);
        expect(contrast(rgb(ink), rgb(ground)), `${color} in ${theme}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('are a quiet tint of the colour over the card of each theme', () => {
    for (const color of [...AVATAR_COLORS, ...RING_COLORS]) {
      const marks = softMark(color);
      for (const theme of themes) {
        const card = rgb(TOKENS[theme].card);
        const tint = contrast(rgb(marks[theme].ground), card);
        // Nearer the card than the colour is, and still not the card.
        expect(tint, `${color} in ${theme}`).toBeLessThan(contrast(rgb(color), card));
        expect(tint, `${color} in ${theme}`).toBeGreaterThan(1.05);
      }
    }
  });

  it('let nothing but #rrggbb out, whatever is stored', () => {
    expect(softMark('red;background:url(https://example.com/x)')).toEqual(softMark('#3d4450'));
  });
});

describe('signs', () => {
  it('start with the letter, and are all different', () => {
    expect(MARK_GLYPHS[0]).toBe('initial');
    expect(new Set(MARK_GLYPHS).size).toBe(MARK_GLYPHS.length);
  });

  it('are the stored one where there is such a sign, else the letter', () => {
    expect(glyphOf('rocket')).toBe('rocket');
    expect(glyphOf('initial')).toBe('initial');
    for (const stored of [null, undefined, '', 'Rocket', 'logo', '<svg>'])
      expect(glyphOf(stored)).toBe('initial');
  });
});

describe('colours from the database', () => {
  it('only reach a style as #rrggbb', () => {
    expect(safeColor('#4F9FD5')).toBe('#4F9FD5');
    expect(safeColor('red; background: url(https://x)')).toBe('var(--fg-faint)');
    expect(safeColor('url(x)', '#000000')).toBe('#000000');
    expect(safeColor('#12345')).toBe('var(--fg-faint)');
    expect(safeColor('#1234567')).toBe('var(--fg-faint)');
  });
});
