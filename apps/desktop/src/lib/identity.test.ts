import { describe, expect, it } from 'vitest';
import { defaultColor } from './accounts/model';
import * as chats from './chats';
import {
  ACCOUNT_COLORS,
  AUTHOR_RINGS,
  hostLetter,
  identityColor,
  initials,
  inkOn,
  letterGround,
  RING_COLORS,
  ringColor,
  safeColor,
} from './identity';
import { contrast, over, parseHex, TOKENS, type Rgb } from './palette';

const rgb = (hex: string): Rgb => {
  const value = parseHex(hex);
  if (!value) throw new Error(`not a colour: ${hex}`);
  return value;
};

describe('account colours', () => {
  it('carry white letters, eight of them, all different', () => {
    expect(ACCOUNT_COLORS).toHaveLength(8);
    expect(new Set(ACCOUNT_COLORS).size).toBe(8);
    for (const color of ACCOUNT_COLORS) {
      expect(contrast([255, 255, 255], rgb(color)), color).toBeGreaterThanOrEqual(4.5);
      expect(inkOn(color), color).toBe('#ffffff');
    }
  });

  it('are the stored ones, slate for anything unusable', () => {
    expect(identityColor('#123456')).toBe('#123456');
    expect(identityColor('red; background: url(https://x)')).toBe('#3d4450');
    expect(identityColor('')).toBe('#3d4450');
  });

  it('go to new accounts in their order: the first one nobody has', () => {
    expect(defaultColor([])).toBe(ACCOUNT_COLORS[0]);
    expect(defaultColor([(ACCOUNT_COLORS[0] as string).toUpperCase()])).toBe(ACCOUNT_COLORS[1]);
    expect(defaultColor([...ACCOUNT_COLORS])).toBe(ACCOUNT_COLORS[0]);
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

  it('take the ink that reads', () => {
    expect(inkOn('#ffffff')).toBe('#14181c');
    expect(inkOn('#f5a524')).toBe('#14181c');
    expect(inkOn('#1f2937')).toBe('#ffffff');
    expect(inkOn('nope')).toBe('#ffffff');
  });
});

describe('the ground of letters', () => {
  it('is the colour itself where letters read on it, else hardly darker', () => {
    for (const color of [...ACCOUNT_COLORS, '#ffffff', '#f5a524', '#000000'])
      expect(letterGround(color), color).toBe(color);
    const changed = RING_COLORS.filter((color) => letterGround(color) !== color);
    expect(changed).toEqual(['#12877d']);
    for (const color of [...RING_COLORS, ...AUTHOR_RINGS, '#808080']) {
      const ground = letterGround(color);
      expect(contrast(rgb(inkOn(ground)), rgb(ground)), color).toBeGreaterThanOrEqual(4.5);
    }
    const [was, is] = [rgb('#12877d'), rgb(letterGround('#12877d'))];
    for (const i of [0, 1, 2] as const) expect(was[i] - is[i]).toBeLessThan(6);
    expect(letterGround('nope')).toBe('nope');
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

  it('are still reachable where they were', () => {
    expect(chats.initials).toBe(initials);
    expect(chats.safeColor).toBe(safeColor);
    expect(chats.inkOn).toBe(inkOn);
  });
});
