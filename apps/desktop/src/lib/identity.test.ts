import { describe, expect, it } from 'vitest';
import {
  AVATAR_COLORS,
  checkedSign,
  GLYPH_GROUPS,
  glyphOf,
  AUTHOR_RINGS,
  IDENTITY_COLORS,
  paletteColor,
  sameLook,
  identityColor,
  identityMark,
  identityPicture,
  initials,
  MARK_GLYPHS,
  PICTURE_BOX,
  RING_COLORS,
  ringColor,
  safeColor,
  type IdentityPicture,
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
    for (const color of [...RING_COLORS, ...AUTHOR_RINGS]) {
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

describe('authors', () => {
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
});

describe('identity marks', () => {
  const themes = ['dark', 'light'] as const;
  const PALETTE = [
    ...new Set([...IDENTITY_COLORS.map((c) => c.value), ...AVATAR_COLORS, ...RING_COLORS, ...AUTHOR_RINGS]),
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
  const colours = (p: IdentityPicture) => [p.ground, ...p.shapes.map((s) => s.fill)];
  /** Degrees between two hues. */
  const gap = (a: number, b: number) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);

  it('are the same every time, whatever the case of the address', () => {
    const one = identityPicture('Sam@Home.Example', RING_COLORS[0] as string);
    expect(identityPicture(' sam@home.example ', RING_COLORS[0] as string)).toEqual(one);
    expect(identityPicture('sam@home.example', RING_COLORS[1] as string)).not.toEqual(one);
  });

  it('differ between two people of one colour', () => {
    const drawn = new Set(
      people.map((p) => JSON.stringify(identityPicture(p, RING_COLORS[1] as string).shapes)),
    );
    expect(drawn.size).toBe(people.length);
  });

  it('are a ground and three shapes in four different tones, nothing but #rrggbb', () => {
    for (const color of [...RING_COLORS, ...AUTHOR_RINGS, 'url(x)']) {
      const picture = identityPicture('k.kim@work.example', color);
      expect(picture.shapes).toHaveLength(3);
      expect(picture.shapes.map((s) => s.kind)).toEqual(expect.arrayContaining(['circle', 'square']));
      expect(colours(picture).every((c) => /^#[0-9a-f]{6}$/u.test(c))).toBe(true);
      expect(new Set(colours(picture)).size).toBe(4);
    }
  });

  it('keep their tones within 60° of the colour, the far ones away from the hues of the states', () => {
    const states = (['attention-fill', 'ok-fill', 'error-fill'] as const).map(
      (token) => toOklch(rgb(TOKENS.dark[token]))[2],
    );
    for (const color of RING_COLORS) {
      const hue = toOklch(rgb(color))[2];
      for (const person of people.slice(0, 12))
        for (const [, chroma, tone] of colours(identityPicture(person, color)).map((c) => toOklch(rgb(c)))) {
          // A grey has no hue to speak of.
          if (chroma < 0.03) continue;
          expect(gap(tone, hue)).toBeLessThanOrEqual(60);
          if (chroma >= 0.08 && gap(tone, hue) > 40)
            expect(Math.min(...states.map((s) => gap(tone, s)))).toBeGreaterThanOrEqual(15);
        }
    }
  });

  it('leave the ground and every shape seen in a round avatar, nearly always', () => {
    const turn = (x: number, y: number, cx: number, cy: number, angle: number) => {
      const a = (-angle * Math.PI) / 180;
      return [
        (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a),
        (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a),
      ];
    };
    const middle = PICTURE_BOX / 2;
    const shown = (p: IdentityPicture) => {
      const counts = [0, 0, 0, 0];
      for (let i = 0; i < 20; i++)
        for (let j = 0; j < 20; j++) {
          const x = (i + 0.5) * (PICTURE_BOX / 20);
          const y = (j + 0.5) * (PICTURE_BOX / 20);
          if ((x - middle) ** 2 + (y - middle) ** 2 > middle ** 2) continue;
          let top = 0;
          p.shapes.forEach((s, k) => {
            let inside: boolean;
            if (s.kind === 'circle') inside = (x - s.cx) ** 2 + (y - s.cy) ** 2 <= s.r ** 2;
            else if (s.kind === 'square') {
              const [dx = 0, dy = 0] = turn(x, y, s.cx, s.cy, s.angle);
              inside = Math.abs(dx) <= s.side / 2 && Math.abs(dy) <= s.side / 2;
            } else {
              const [, dy = 0] = turn(x, y, middle, middle, s.angle);
              inside = dy + middle >= s.y && dy + middle <= s.y + s.height;
            }
            if (inside) top = k + 1;
          });
          counts[top] = (counts[top] ?? 0) + 1;
        }
      return counts.every((n) => n > 0);
    };
    const seen = people.filter((p) => shown(identityPicture(p, RING_COLORS[0] as string)));
    expect(seen.length).toBeGreaterThanOrEqual(people.length - 2);
  });
});
