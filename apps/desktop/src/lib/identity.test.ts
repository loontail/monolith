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

  it('show an account of before the redesign in its new colour, one to one', () => {
    const old = ['#5b8def', '#c26fd6', '#3fb6b6', '#d0679d', '#9a7cf0', '#7c86e8', '#62b0d8', '#a3a3a3'];
    const shown = old.map(identityColor);
    expect(new Set(shown).size).toBe(8);
    for (const color of shown) expect(ACCOUNT_COLORS).toContain(color);
    expect(identityColor('#5B8DEF')).toBe('#2f6fd0');
    // A colour the user had some other way stays; anything unusable is slate.
    expect(identityColor('#123456')).toBe('#123456');
    expect(identityColor('red; background: url(https://x)')).toBe('#3d4450');
    expect(identityColor('')).toBe('#3d4450');
  });

  it('give a new account the first colour nobody shows, counting old ones as they look now', () => {
    expect(defaultColor([])).toBe(ACCOUNT_COLORS[0]);
    expect(defaultColor(['#9a7cf0'])).toBe(ACCOUNT_COLORS[1]);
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
