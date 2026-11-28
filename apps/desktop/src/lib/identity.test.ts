import { describe, expect, it } from 'vitest';
import {
  AVATAR_COLORS,
  AUTHOR_RINGS,
  glyphOf,
  hostLetter,
  identityColor,
  identityMark,
  initials,
  MARK_GLYPHS,
  RING_COLORS,
  ringColor,
  safeColor,
} from './identity';
import { contrast, luminance, over, parseHex, toHex, toOklch, TOKENS, type Rgb } from './palette';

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

describe('identity marks', () => {
  const themes = ['dark', 'light'] as const;
  const PALETTE = [...new Set([...AVATAR_COLORS, ...RING_COLORS, ...AUTHOR_RINGS])];
  /** Whatever a user's database may hold: the far ends, and a blue no palette has. */
  const ODD = ['#ffff00', '#000000', '#ffffff', '#5b8def', '#00ff00'];
  const white: Rgb = [255, 255, 255];
  const hex = /^#[0-9a-f]{6}$/;

  it('fill an account with white reading on each of its stops, the same in both themes', () => {
    for (const color of [...PALETTE, ...ODD]) {
      const { fill } = identityMark(color);
      expect(
        fill.every((c) => hex.test(c)),
        color,
      ).toBe(true);
      // Between two stops sRGB is mixed: no point is lighter than the lighter end, so the lightest
      // point of the fill is a stop.
      for (const stop of fill)
        expect(contrast(white, rgb(stop)), `${stop} of ${color}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('fill an account lighter at the top left in a neighbour hue, the colour in the middle, deeper at the foot', () => {
    for (const color of PALETTE) {
      const [from, mid, to] = identityMark(color).fill.map(rgb) as [Rgb, Rgb, Rgb];
      expect(luminance(from), color).toBeGreaterThan(luminance(mid));
      expect(luminance(mid), color).toBeGreaterThan(luminance(to));
      // The middle is the colour, unless white would not read on it.
      if (contrast(white, rgb(color)) >= 4.5) expect(toHex(mid)).toBe(color);
      const [, chroma, hue] = toOklch(rgb(color));
      if (chroma < 0.05) continue;
      const turn = (((toOklch(from)[2] - hue) % 360) + 360) % 360;
      expect(turn, color).toBeGreaterThan(15);
      expect(turn, color).toBeLessThan(35);
    }
  });

  it('put the initials in a ring on a tint that reads, in both themes, on any stored colour', () => {
    for (const color of [...PALETTE, ...ODD]) {
      const { ring, inside } = identityMark(color);
      expect(
        ring.every((c) => hex.test(c)),
        color,
      ).toBe(true);
      for (const theme of themes) {
        const { ground, ink } = inside[theme];
        expect(
          [ground, ink].every((c) => hex.test(c)),
          `${color} in ${theme}`,
        ).toBe(true);
        expect(contrast(rgb(ink), rgb(ground)), `${color} in ${theme}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('tint the inside of a ring quietly over the card of each theme', () => {
    for (const color of PALETTE) {
      for (const theme of themes) {
        const card = rgb(TOKENS[theme].card);
        const tint = contrast(rgb(identityMark(color).inside[theme].ground), card);
        // Nearer the card than the colour is, and still not the card.
        expect(tint, `${color} in ${theme}`).toBeLessThan(contrast(rgb(color), card));
        expect(tint, `${color} in ${theme}`).toBeGreaterThan(1.05);
      }
    }
  });

  it('draw a ring that stands out at one of its ends on every surface of both themes', () => {
    for (const color of [...RING_COLORS, ...AUTHOR_RINGS]) {
      const ends = identityMark(color).ring.map(rgb);
      for (const theme of themes) {
        const t = TOKENS[theme];
        const solid = [t.ground, t.side, t.card, t['selected-base'], t['selected-side']].map(rgb);
        const hovered = [t.ground, t.side, t.card].map((g) => over(t.hover, rgb(g)));
        for (const ground of [...solid, ...hovered]) {
          const best = Math.max(...ends.map((end) => contrast(end, ground)));
          expect(best, `${color} in ${theme}`).toBeGreaterThanOrEqual(3);
        }
      }
    }
  });

  it('are the same every time: the chosen look, value for value', () => {
    expect(identityMark('#8457c9')).toEqual({
      fill: ['#ab51b4', '#8457c9', '#6446ad'],
      ring: ['#bd62c6', '#704ec0'],
      inside: { dark: { ground: '#2a2039', ink: '#e6ddf4' }, light: { ground: '#e8e2f3', ink: '#5c3d8d' } },
    });
    // The rings' teal, on which white does not read: its middle is deepened.
    expect(identityMark('#12877d')).toEqual({
      fill: ['#078293', '#12847b', '#016e60'],
      ring: ['#359cad', '#087b6b'],
      inside: { dark: { ground: '#102a28', ink: '#d0e7e5' }, light: { ground: '#d8e9e9', ink: '#0d5f58' } },
    });
    expect(identityMark('#2f6fd0')).toBe(identityMark('#2f6fd0'));
  });

  it('let nothing but #rrggbb out, whatever is stored', () => {
    expect(identityMark('red;background:url(https://example.com/x)')).toEqual(identityMark('#3d4450'));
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
