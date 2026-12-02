import { describe, expect, it } from 'vitest';
import {
  AUTHOR_HUES,
  AVATAR_COLORS,
  checkedSign,
  GLYPH_GROUPS,
  glyphOf,
  HOST_ACCOUNT_COLORS,
  IDENTITY_COLORS,
  paletteColor,
  sameLook,
  identityColor,
  identityMark,
  identityPicture,
  initials,
  MARK_GLYPHS,
  RING_COLORS,
  safeColor,
} from './identity';
import { contrast, luminance, over, parseHex, toOklch, TOKENS, type Rgb } from './palette';
import { DRAWN_THEMES, type Theme } from './theme.svelte';

const rgb = (hex: string): Rgb => {
  const value = parseHex(hex);
  if (!value) throw new Error(`not a colour: ${hex}`);
  return value;
};

/**
 * How far a mark stands from the surfaces of a theme: 3:1. Dusk is lighter: between its
 * ground and a colour white letters read on (4.5:1) there is less room than that, and its marks are
 * known by their fill and letters at 2.4:1 and more.
 */
const seen = (theme: Theme): number => (theme === 'dark' ? 2.4 : 3);

describe('account colours', () => {
  it('are eight, all different', () => {
    expect(AVATAR_COLORS).toHaveLength(8);
    expect(new Set(AVATAR_COLORS).size).toBe(8);
  });

  it('are the stored ones, slate for anything unusable', () => {
    expect(identityColor('#123456')).toBe('#123456');
    expect(identityColor('red; background: url(https://x)')).toBe('#677181');
    expect(identityColor('')).toBe('#677181');
  });
});

describe('tiles', () => {
  // Browser profiles and host accounts are tiles of their colours too: a light pastel stands out on
  // Dusk's surfaces; on Fog's it is a pastel parted by a faint edge, known by its sign.
  it('stand out on the surfaces of Dusk, and are no surface of Fog', () => {
    for (const color of [...RING_COLORS, ...HOST_ACCOUNT_COLORS]) {
      const { tile } = identityMark(color);
      const t = TOKENS.dark;
      for (const ground of [t.ground, t.side, t.card].map(rgb)) {
        const least = Math.min(contrast(rgb(tile.dark.from), ground), contrast(rgb(tile.dark.to), ground));
        expect(least, color).toBeGreaterThanOrEqual(3);
      }
      const f = TOKENS.light;
      for (const ground of [f.ground, f.side, f.card].map(rgb))
        expect(contrast(rgb(tile.light.to), ground), color).toBeGreaterThan(1.1);
    }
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
});

describe('identity marks', () => {
  const themes = ['dark', 'light'] as const;
  const PALETTE = [
    ...new Set([
      ...IDENTITY_COLORS.map((c) => c.value),
      ...AVATAR_COLORS,
      ...RING_COLORS,
      ...HOST_ACCOUNT_COLORS,
    ]),
  ];
  /** Whatever a user's database may hold: the far ends, and a blue no palette has. */
  const ODD = ['#ffff00', '#000000', '#ffffff', '#5b8def', '#00ff00', '#5B8DEF'];
  const hex = /^#[0-9a-f]{6}$/;
  /** Degrees from one hue on to another. */
  const turn = (from: number, to: number) => (((to - from) % 360) + 360) % 360;

  it('put the sign on a tile it reads on at 4.5:1 in both themes, on any stored colour', () => {
    for (const color of [...PALETTE, ...ODD]) {
      const { tile, sign, edge } = identityMark(color);
      const stops = [tile.dark.from, tile.dark.to, tile.light.from, tile.light.to];
      expect(
        [...stops, sign, edge].every((c) => hex.test(c)),
        color,
      ).toBe(true);
      // Between two stops sRGB is mixed: no point is darker than the darker end, so the darkest
      // point of the tile is a stop.
      for (const stop of stops)
        expect(contrast(rgb(sign), rgb(stop)), `${stop} of ${color}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('make a tile a light pastel, lighter at the top left in a neighbour hue, a step deeper in Dusk', () => {
    for (const color of PALETTE) {
      const { tile, sign } = identityMark(color);
      const [lightness, chroma, hue] = toOklch(rgb(color));
      for (const theme of DRAWN_THEMES) {
        const [from, to] = [tile[theme].from, tile[theme].to].map((c) => toOklch(rgb(c)));
        expect(from?.[0], `${color} in ${theme}`).toBeGreaterThan(to?.[0] ?? 1);
        // Lighter than the colour, by far, and less coloured.
        expect(to?.[0], `${color} in ${theme}`).toBeGreaterThan(lightness + 0.15);
        expect(to?.[1], `${color} in ${theme}`).toBeLessThan(chroma);
        if (chroma < 0.05) continue;
        expect(turn(hue, from?.[2] ?? 0), color).toBeGreaterThan(15);
        expect(turn(hue, from?.[2] ?? 0), color).toBeLessThan(35);
      }
      expect(luminance(rgb(tile.light.from))).toBeGreaterThan(luminance(rgb(tile.dark.from)));
      expect(luminance(rgb(tile.light.to))).toBeGreaterThan(luminance(rgb(tile.dark.to)));
      // The sign: a deep shade of the colour, darker than it.
      expect(luminance(rgb(sign)), color).toBeLessThan(luminance(rgb(color)));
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

  it('draw a ring that stands out at one of its ends on every surface of each theme', () => {
    for (const color of RING_COLORS) {
      const ends = identityMark(color).ring.map(rgb);
      for (const theme of DRAWN_THEMES) {
        const t = TOKENS[theme];
        const solid = [t.ground, t.side, t.card, t['selected-ground'], t['selected-side']].map(rgb);
        const hovered = [t.ground, t.side, t.card].map((g) => over(t.hover, rgb(g)));
        for (const ground of [...solid, ...hovered]) {
          const best = Math.max(...ends.map((end) => contrast(end, ground)));
          expect(best, `${color} in ${theme}`).toBeGreaterThanOrEqual(seen(theme));
        }
      }
    }
  });

  it('are the same every time: the chosen look, value for value', () => {
    expect(identityMark('#8457c9')).toEqual({
      tile: { light: { from: '#fce1fe', to: '#d8c6ff' }, dark: { from: '#f4d0f7', to: '#c7aff7' } },
      sign: '#552b8d',
      edge: '#7344b5',
      ring: ['#bd62c6', '#704ec0'],
      inside: { dark: { ground: '#403958', ink: '#e6ddf4' }, light: { ground: '#eee7f7', ink: '#5c3d8d' } },
    });
    // The rings' teal, which white does not read on: it is a tile as any other.
    expect(identityMark('#12877d')).toEqual({
      tile: { light: { from: '#d6f1f6', to: '#afdcd5' }, dark: { from: '#c4e5ec', to: '#94cac3' } },
      sign: '#02544d',
      edge: '#03736a',
      ring: ['#359cad', '#087b6b'],
      inside: { dark: { ground: '#274447', ink: '#d0e7e5' }, light: { ground: '#deeeed', ink: '#0d5f58' } },
    });
    expect(identityMark('#2f6fd0')).toBe(identityMark('#2f6fd0'));
  });

  it('let nothing but #rrggbb out, whatever is stored', () => {
    expect(identityMark('red;background:url(https://example.com/x)')).toEqual(identityMark('#677181'));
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

  it('are those of the groups, one after the other, and keep every sign marks had before', () => {
    expect(MARK_GLYPHS).toEqual(['initial', ...GLYPH_GROUPS.flatMap((g) => g.glyphs)]);
    expect(GLYPH_GROUPS.map((g) => g.id)).toEqual(['work', 'places', 'nature', 'tech', 'objects', 'symbols']);
    expect(MARK_GLYPHS.length).toBeGreaterThan(240);
    const before =
      'user house briefcase building graduation code flask rocket globe leaf mountain moon star heart coffee map box layers database server terminal cpu puzzle book wrench palette tree gem hammer feather flame zap';
    for (const glyph of before.split(' ')) expect(glyphOf(glyph), glyph).toBe(glyph);
  });

  it('are kept as the core keeps them: an emoji over a sign, a sign over letters', () => {
    expect(checkedSign('initial')).toEqual({ glyph: 'initial', emoji: null, letters: null });
    expect(checkedSign('rocket', null, 'ab')).toEqual({ glyph: 'rocket', emoji: null, letters: null });
    expect(checkedSign('rocket', 'fox', 'ab')).toEqual({ glyph: 'initial', emoji: 'fox', letters: null });
    expect(checkedSign('initial', null, ' cp ')).toEqual({ glyph: 'initial', emoji: null, letters: 'CP' });
    for (const [glyph, emoji, letters] of [
      ['logo', null, null],
      ['initial', '../fox', null],
      ['initial', null, 'abc'],
      ['initial', null, 'a!'],
    ] as const)
      expect(checkedSign(glyph, emoji, letters), `${glyph} ${emoji} ${letters}`).toBeNull();
    expect(
      sameLook(
        { glyph: 'initial', emoji: 'fox', letters: null, color: '#C7454F' },
        { glyph: 'initial', emoji: 'fox', letters: null, color: '#c7454f' },
      ),
    ).toBe(true);
  });
});

describe('the palette', () => {
  it('is 24 colours, each once, white letters at 4.5:1 on each', () => {
    expect(IDENTITY_COLORS).toHaveLength(24);
    expect(new Set(IDENTITY_COLORS.map((c) => c.value)).size).toBe(24);
    expect(new Set(IDENTITY_COLORS.map((c) => c.id)).size).toBe(24);
    for (const { id, value } of IDENTITY_COLORS)
      expect(contrast([255, 255, 255], rgb(value)), id).toBeGreaterThanOrEqual(4.5);
  });

  it('stands at 3:1 on the ground of each theme, and its tiles are one lightness', () => {
    for (const theme of DRAWN_THEMES) {
      const ground = rgb(TOKENS[theme].ground);
      for (const { id, value } of IDENTITY_COLORS)
        expect(contrast(rgb(value), ground), `${id} in ${theme}`).toBeGreaterThanOrEqual(seen(theme));
      const lightness = IDENTITY_COLORS.map(
        ({ value }) => toOklch(rgb(identityMark(value).tile[theme].to))[0],
      );
      expect(Math.max(...lightness) - Math.min(...lightness), theme).toBeLessThan(0.02);
    }
  });

  it('goes round the hues, the greys last', () => {
    const coloured = IDENTITY_COLORS.slice(0, 20).map((c) => toOklch(rgb(c.value)));
    const greys = IDENTITY_COLORS.slice(20).map((c) => toOklch(rgb(c.value)));
    // From red through yellow, green, blue and violet back to red: each hue on from the one before.
    const turns = coloured.slice(1).map((c, i) => (c[2] - (coloured[i]?.[2] ?? 0) + 360) % 360);
    expect(turns.every((turn) => turn > 0 && turn < 60)).toBe(true);
    expect(Math.max(...greys.map((g) => g[1]))).toBeLessThan(Math.min(...coloured.map((c) => c[1])));
  });

  it('has every colour a new account takes, and the twelve marks had before', () => {
    expect(AVATAR_COLORS.every((c) => paletteColor(c) === c)).toBe(true);
    // The rings' teal is a ring's: a browser profile that has it keeps it.
    expect(RING_COLORS.filter((c) => paletteColor(c) === undefined)).toEqual(['#12877d']);
    expect(paletteColor('#8457C9')).toBe('#8457c9');
    expect(paletteColor('#123456')).toBeUndefined();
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

describe('pictures made from an e-mail', () => {
  const people = Array.from({ length: 60 }, (_, i) => `person${i}@example.test`);
  /** Degrees between two hues. */
  const gap = (a: number, b: number) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);
  const key = (cells: readonly (readonly [number, number])[]) => cells.map((c) => c.join(',')).join(' ');

  it('are the same every time, whatever the case of the address', () => {
    expect(identityPicture(' Sam@Home.Example ')).toEqual(identityPicture('sam@home.example'));
    const one = identityPicture('Sam@Home.Example', RING_COLORS[0] as string);
    expect(identityPicture(' sam@home.example ', RING_COLORS[0] as string)).toEqual(one);
    // Another colour, or none: the same cells in another hue.
    for (const other of [
      identityPicture('sam@home.example', RING_COLORS[1] as string),
      identityPicture('sam@home.example'),
    ]) {
      expect(other.cells).toEqual(one.cells);
      expect(other.ink).not.toBe(one.ink);
    }
  });

  it('are the chosen look, value for value', () => {
    // As the variant the user picked drew them: 5 × 5 cells of 12.8 units in a margin of 8.
    const cell = (x: number, y: number) => `M${x} ${y}h12.8v12.8h-12.8z`;
    expect(identityPicture('sam@home.example')).toMatchObject({
      ground: '#e0f4fe',
      ink: '#04aee0',
      path: [
        [20.8, 8],
        [46.4, 8],
        [8, 20.8],
        [59.2, 20.8],
        [33.6, 20.8],
        [20.8, 33.6],
        [46.4, 33.6],
        [8, 46.4],
        [59.2, 46.4],
        [20.8, 46.4],
        [46.4, 46.4],
        [8, 59.2],
        [59.2, 59.2],
        [33.6, 59.2],
      ]
        .map(([x = 0, y = 0]) => cell(x, y))
        .join(''),
      ring: ['#8ab9ff', '#0593bf'],
    });
    expect(identityPicture('k.kim@work.example')).toMatchObject({
      ground: '#e7f1ff',
      ink: '#5fa1f3',
      ring: ['#b0adff', '#4687d8'],
    });
    expect(identityPicture('k.kim@work.example').cells).toHaveLength(15);
  });

  it('are a 5 × 5 grid mirrored about its middle, 6 to 10 of the 15 cells of a half filled, nearly always', () => {
    let even = 0;
    for (const person of people) {
      const { cells, path } = identityPicture(person);
      const set = new Set(cells.map((c) => c.join()));
      for (const [column, row] of cells) {
        expect(
          [column, row].every((n) => Number.isInteger(n) && n >= 0 && n < 5),
          person,
        ).toBe(true);
        expect(set.has([4 - column, row].join()), person).toBe(true);
      }
      const half = cells.filter(([column]) => column <= 2).length;
      if (half >= 6 && half <= 10) even++;
      // One square of the path a cell, only numbers in it.
      expect(path.match(/M/g)?.length ?? 0).toBe(cells.length);
      expect(path).toMatch(/^(M[\d.]+ [\d.]+h12\.8v12\.8h-12\.8z)*$/u);
    }
    expect(even).toBeGreaterThanOrEqual(people.length - 2);
  });

  it('differ between two people', () => {
    const drawn = new Set(people.map((p) => key(identityPicture(p).cells)));
    expect(drawn.size).toBeGreaterThanOrEqual(people.length - 1);
  });

  it('give an author one of twelve hues by their address, every hue to someone', () => {
    const hues = new Set<number>();
    for (const person of [...people, ...people.map((p) => p.replace('person', 'author'))]) {
      const { ground, ink, ring } = identityPicture(person);
      expect([ground, ink, ...ring].every((c) => /^#[0-9a-f]{6}$/u.test(c))).toBe(true);
      const [lightness, , hue] = toOklch(rgb(ink));
      const near = AUTHOR_HUES.find((h) => gap(h, hue) < 3);
      expect(near, `${person}: ${ink}`).toBeDefined();
      hues.add(near ?? -1);
      expect(lightness).toBeCloseTo(0.7, 1);
      expect(toOklch(rgb(ground))[0]).toBeCloseTo(0.955, 1);
      // Its cells are seen on its ground, a pastel on a near white.
      expect(contrast(rgb(ink), rgb(ground)), person).toBeGreaterThanOrEqual(2);
    }
    expect(hues.size).toBe(AUTHOR_HUES.length);
  });

  it("make a Git profile's picture in its colour's hue, no more coloured than the colour", () => {
    for (const color of [...RING_COLORS, '#6f7072']) {
      const [, chroma, hue] = toOklch(rgb(color));
      const [, inkChroma, inkHue] = toOklch(rgb(identityPicture('sam@home.example', color).ink));
      expect(inkChroma, color).toBeLessThanOrEqual(Math.min(0.14, chroma) + 0.005);
      if (chroma >= 0.05) expect(gap(inkHue, hue), color).toBeLessThan(4);
    }
    // Whatever is stored that is not #rrggbb draws as slate.
    expect(identityPicture('sam@home.example', 'url(x)')).toEqual(
      identityPicture('sam@home.example', '#677181'),
    );
    // An empty stored colour too, whichever is drawn first: it is never taken for an author's hue.
    for (const [first, second] of [
      ['', null],
      [null, ''],
    ] as const) {
      const email = `${String(first)}-first@example.test`;
      const one = identityPicture(email, first);
      const other = identityPicture(email, second);
      expect(one.ink).not.toBe(other.ink);
      expect(identityPicture(email, '')).toEqual(identityPicture(email, '#677181'));
    }
  });

  // The ring frames the picture, and the name stands beside it: in Fog its pastel is not held to the
  // 3:1 of a mark that alone says who.
  it('ring an author at one end that stands out on every surface: at 3:1 in Dusk, 2:1 in Fog', () => {
    for (const person of people.slice(0, 24)) {
      const ends = identityPicture(person).ring.map(rgb);
      for (const theme of DRAWN_THEMES) {
        const t = TOKENS[theme];
        const solid = [t.ground, t.side, t.card, t['selected-ground'], t['selected-side']].map(rgb);
        for (const ground of solid) {
          const best = Math.max(...ends.map((end) => contrast(end, ground)));
          expect(best, `${person} in ${theme}`).toBeGreaterThanOrEqual(theme === 'dark' ? 3 : 2);
        }
      }
    }
  });
});
