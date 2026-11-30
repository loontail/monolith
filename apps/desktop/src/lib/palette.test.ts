// The stylesheet and the copy of it that JavaScript needs say the same, and every colour that
// carries a meaning has the contrast it needs, on every ground it stands on.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AVATAR_COLORS } from './identity';
import {
  ANSI,
  codeMetrics,
  contrast,
  fromOklch,
  HOST_TONES,
  LANES,
  luminance,
  mix,
  over,
  parseHex,
  readable,
  REF_INK,
  REFS,
  terminalTheme,
  toHex,
  toOklch,
  TOKENS,
  type Rgb,
  type Tokens,
} from './palette';
import type { TextSize, Theme } from './theme.svelte';

const css = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
);

/** The custom properties of every block whose selector list holds `selector`, outside media queries. */
function block(selector: string, from = css.slice(0, css.indexOf('@media'))): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [, selectors, body] of from.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (
      !(selectors as string)
        .split(',')
        .map((s) => s.trim())
        .includes(selector)
    )
      continue;
    for (const [, name, value] of (body as string).matchAll(/--([a-z0-9-]+):\s*([^;]+);/g))
      out[name as string] = (value as string).trim();
  }
  return out;
}

const THEMES: Readonly<Record<Theme, Record<string, string>>> = {
  dark: block("[data-theme='dark']"),
  light: block("[data-theme='light']"),
};
const DERIVED = block('[data-theme]');
const themes = ['dark', 'light'] as const;

const rgb = (color: string): Rgb => {
  const value = parseHex(color);
  if (!value) throw new Error(`not a colour: ${color}`);
  return value;
};

/** Every ground text stands on: the surfaces, the selected ones and the hovered ones. */
function grounds(t: Tokens): Record<string, Rgb> {
  const solid = {
    ground: rgb(t.ground),
    side: rgb(t.side),
    card: rgb(t.card),
    selected: rgb(t['selected-base']),
    selectedSide: rgb(t['selected-side']),
  };
  const out: Record<string, Rgb> = { ...solid };
  for (const name of ['ground', 'side', 'card'] as const) out[`${name}Hover`] = over(t.hover, solid[name]);
  return out;
}

/** The diff's tinted rows, on the two surfaces diffs stand on. */
function tints(t: Tokens): Record<string, Rgb> {
  const out: Record<string, Rgb> = {};
  for (const name of ['ground', 'card'] as const) {
    out[`${name}Added`] = mix(rgb(t[name]), rgb(t['ok-text']), 0.15);
    out[`${name}Removed`] = mix(rgb(t[name]), rgb(t['error-text']), 0.15);
  }
  return out;
}

function expectReadable(color: string, on: Record<string, Rgb>, least: number, what: string): void {
  for (const [name, ground] of Object.entries(on))
    expect(contrast(rgb(color), ground), `${what} on ${name}`).toBeGreaterThanOrEqual(least);
}

describe('the copy of the tokens', () => {
  it('is the stylesheet, token by token, in both themes', () => {
    for (const theme of themes) {
      for (const [name, value] of Object.entries(TOKENS[theme]))
        expect(THEMES[theme][name], `--${name} (${theme})`).toBe(value);
      ANSI[theme].forEach((value, n) => expect(THEMES[theme][`ansi-${n}`]).toBe(value));
      LANES[theme].forEach((value, n) => expect(THEMES[theme][`lane-${n}`]).toBe(value));
      for (const [host, value] of Object.entries(HOST_TONES[theme]))
        expect(THEMES[theme][`host-${host}`], `--host-${host} (${theme})`).toBe(value);
      expect(ANSI[theme]).toHaveLength(16);
      expect(LANES[theme]).toHaveLength(6);
      for (const kind of ['head', 'local', 'worktree'] as const)
        expect(THEMES[theme][`ref-${kind}`], `--ref-${kind} (${theme})`).toBe(REFS[theme][kind]);
    }
    expect(DERIVED['on-ref']).toBe(REF_INK);
  });

  it('leaves no token of one theme out of the other', () => {
    expect(Object.keys(THEMES.light).sort()).toEqual(Object.keys(THEMES.dark).sort());
  });
});

// The PDF and model pages have their own origin (src-viewers/): they hold copies.
describe('the viewer pages', () => {
  const page = (path: string) => readFileSync(new URL(`../../src-viewers/${path}`, import.meta.url), 'utf8');
  const COPIES: Readonly<Record<string, string>> = {
    bg: 'ground',
    panel: 'card',
    side: 'side',
    line: 'line',
    text: 'fg-muted',
    accent: 'fg',
    strong: 'fg',
    thumb: 'thumb',
    'thumb-hover': 'thumb-hover',
  };

  // The PDF page's pages list stands on the side colour, as every viewer's left list.
  it.each([
    ['pdf/viewer.css', 8],
    ['model/style.css', 7],
  ] as const)('%s has the app’s colours', (path, count) => {
    const sheet = page(path).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [theme, selector] of [
      ['dark', ':root'],
      ['light', ":root[data-theme='light']"],
    ] as const) {
      const copies = block(selector, sheet);
      expect(Object.keys(copies)).toHaveLength(count);
      for (const [name, value] of Object.entries(copies))
        expect(value, `--${name} (${theme})`).toBe(THEMES[theme][COPIES[name] as string]);
    }
  });

  it('paint a model’s ground and grid in them', () => {
    const source = page('model/viewer.ts');
    for (const theme of themes) {
      const [, ...values] =
        new RegExp(String.raw`${theme}: \{ back: 0x(\w+), grid: 0x(\w+), main: 0x(\w+) \}`).exec(source) ??
        [];
      expect(values.map((v) => `#${v}`)).toEqual(
        ['ground', 'line', 'line-strong'].map((name) => THEMES[theme][name]),
      );
    }
  });
});

describe('contrast', () => {
  // Dialogs, cards and the lists in them draw them, at rest, hovered and chosen; the side bar does not.
  it('a host’s mark stands out from every ground it is drawn on, 3:1 and more', () => {
    for (const theme of themes) {
      const all = grounds(TOKENS[theme]);
      const on = { card: all.card, cardHover: all.cardHover, ground: all.ground, selected: all.selected };
      for (const [host, value] of Object.entries(HOST_TONES[theme]))
        expectReadable(value, on as Record<string, Rgb>, 3, `${host} (${theme})`);
    }
  });

  it('text reads on every ground, 4.5:1 and more', () => {
    for (const theme of themes) {
      const t = TOKENS[theme];
      const on = grounds(t);
      for (const name of ['fg', 'fg-nav', 'fg-muted', 'fg-faint'] as const)
        expectReadable(t[name], on, 4.5, `${name} (${theme})`);
      for (const name of ['attention-text', 'ok-text', 'error-text'] as const)
        expectReadable(t[name], on, 4.5, `${name} (${theme})`);
      for (const name of ['fg', 'fg-muted', 'ok-text', 'error-text'] as const)
        expectReadable(t[name], tints(t), 4.5, `${name} in a diff (${theme})`);
      expect(contrast(rgb(t['on-primary']), rgb(t.primary))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(rgb(t['on-primary']), rgb(t['primary-hover']))).toBeGreaterThanOrEqual(4.5);
      expect(
        contrast(rgb(DERIVED['on-attention'] as string), rgb(t['attention-fill'])),
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('code reads on every ground it has, selections and matches included', () => {
    for (const theme of themes) {
      const t = TOKENS[theme];
      // Diffs show plain text; syntax stands on the surfaces and on the editor's selection, and
      // an editor's ground is always `ground`.
      const on = { ...grounds(t), selection: over(t['editor-selection'], rgb(t.ground)) };
      for (const name of ['syn-keyword', 'syn-string', 'syn-number', 'syn-comment'] as const)
        expectReadable(t[name], on, 4.5, `${name} (${theme})`);
      // A diff's changed lines are in their syntax colours on their tints; a comment there is muted.
      for (const name of ['syn-keyword', 'syn-string', 'syn-number'] as const)
        expectReadable(t[name], tints(t), 4.5, `${name} in a diff (${theme})`);
      for (const share of [0.26, 0.52, 0.18]) {
        const match = mix(rgb(t.ground), rgb(t['attention-fill']), share);
        expect(contrast(rgb(t.fg), match), `text in a match of ${share} (${theme})`).toBeGreaterThanOrEqual(
          4.5,
        );
      }
    }
  });

  it('terminal colours read on every surface but black on Black', () => {
    for (const theme of themes) {
      const t = TOKENS[theme];
      const on = { ground: rgb(t.ground), side: rgb(t.side), card: rgb(t.card) };
      ANSI[theme].forEach((color, n) => {
        if (theme === 'dark' && n === 0) return;
        expectReadable(color, on, 4.5, `ansi-${n} (${theme})`);
      });
    }
  });

  it('lanes, refs and avatars read', () => {
    const ink = rgb(REF_INK);
    for (const theme of themes) {
      const t = TOKENS[theme];
      const rows = {
        ground: rgb(t.ground),
        hover: over(t.hover, rgb(t.ground)),
        selected: rgb(t['selected-base']),
      };
      // Lines and rings, no text: 3:1 on every row they cross.
      for (const lane of LANES[theme]) expectReadable(lane, rows, 3, `lane ${lane} (${theme})`);
      for (const color of Object.values(REFS[theme]))
        expect(contrast(ink, rgb(color)), `${color} (${theme})`).toBeGreaterThanOrEqual(4.5);
    }
    for (const color of AVATAR_COLORS) expect(contrast(ink, rgb(color)), color).toBeGreaterThanOrEqual(4.5);
  });

  it('lanes stand apart: one lightness per theme, neighbours far apart', () => {
    for (const theme of themes) {
      const lab = LANES[theme].map((hex) => {
        const [l, c, h] = toOklch(rgb(hex));
        const turn = (h * Math.PI) / 180;
        return [l, c * Math.cos(turn), c * Math.sin(turn)] as const;
      });
      const lightness = lab.map(([l]) => l);
      expect(Math.max(...lightness) - Math.min(...lightness), theme).toBeLessThan(0.03);
      // Each neighbour, and the last with the first (lanes take the hues in turn), in OKLab.
      lab.forEach(([l, a, b], i) => {
        const [l2, a2, b2] = lab[(i + 1) % lab.length] as (typeof lab)[number];
        expect(Math.hypot(l - l2, a - a2, b - b2) * 100, `${theme} ${i}`).toBeGreaterThanOrEqual(15);
      });
    }
  });

  it('marks are seen: their fill, or the inner edge a dot draws, has 3:1', () => {
    const sheet = readFileSync(new URL('../styles/theme.css', import.meta.url), 'utf8');
    for (const name of ['attention', 'ok'])
      expect(sheet).toMatch(
        new RegExp(
          String.raw`@utility dot-${name} \{\s+background-color: var\(--${name}-fill\);` +
            String.raw`\s+box-shadow: inset 0 0 0 1px var\(--edge-${name}\);`,
        ),
      );
    for (const theme of themes) {
      const t = TOKENS[theme];
      const on = { ground: rgb(t.ground), side: rgb(t.side), card: rgb(t.card) };
      for (const [fill, edge] of [
        [t['attention-fill'], t['edge-attention']],
        [t['ok-fill'], t['edge-ok']],
        [t['error-fill'], 'transparent'],
      ] as const)
        expectReadable(edge === 'transparent' ? fill : edge, on, 3, `${fill} (${theme})`);
    }
  });

  it('the edge of a control has 3:1 on every ground it stands on, and so has a switch’s knob on it', () => {
    // A field's border, a box, a ring and a switch's track; a selected row holds no field.
    for (const theme of themes) {
      const t = TOKENS[theme];
      expectReadable(t.edge, grounds(t), 3, `edge (${theme})`);
      expect(contrast(rgb(t.ground), rgb(t.edge)), `a switch's knob (${theme})`).toBeGreaterThanOrEqual(3);
      // What draws a control's edge from the line of a card would be lost again.
      expect(contrast(rgb(t.edge), rgb(t.card))).toBeGreaterThan(
        contrast(rgb(t['line-strong']), rgb(t.card)),
      );
    }
  });

  it('the focus is a step over a field’s edge on every ground, and never the text colour', () => {
    const token = /^var\(--([a-z-]+)\)$/.exec(DERIVED.focus ?? '')?.[1] as keyof Tokens | undefined;
    expect(token).toBeDefined();
    for (const theme of themes) {
      const t = TOKENS[theme];
      const focus = t[token as keyof Tokens];
      expect([focus === t.fg, focus === t.primary], theme).toEqual([false, false]);
      for (const [name, ground] of Object.entries(grounds(t)))
        expect(contrast(rgb(focus), ground), `focus on ${name} (${theme})`).toBeGreaterThan(
          contrast(rgb(t.edge), ground),
        );
    }
  });

  it('a selected row is seen on its surface, and more than a hovered one', () => {
    for (const theme of themes) {
      const t = TOKENS[theme];
      const of = (color: Rgb, surface: string) => contrast(color, rgb(surface));
      expect(of(rgb(t['selected-side']), t.side), theme).toBeGreaterThanOrEqual(1.15);
      expect(of(rgb(t['selected-base']), t.ground), theme).toBeGreaterThanOrEqual(1.1);
      expect(of(rgb(t['selected-base']), t.card), theme).toBeGreaterThanOrEqual(1.1);
      // Lists that keep a selection stand on side and ground.
      for (const [surface, selected] of [
        [t.side, t['selected-side']],
        [t.ground, t['selected-base']],
      ] as const)
        expect(of(rgb(selected), surface), theme).toBeGreaterThan(of(over(t.hover, rgb(surface)), surface));
    }
  });

  it('text keeps it with more contrast asked for', () => {
    const more = css.slice(css.indexOf('@media (prefers-contrast: more)'));
    const inner = more.slice(more.indexOf('{') + 1);
    for (const [theme, selector] of [
      ['dark', "[data-theme='dark']"],
      ['light', "[data-theme='light']"],
    ] as const) {
      const strong = block(selector, inner);
      const on = grounds(TOKENS[theme]);
      for (const name of ['fg-muted', 'fg-faint'] as const) {
        expectReadable(strong[name] as string, on, 5.5, `${name} (${theme}, more)`);
        const than = contrast(rgb(TOKENS[theme][name]), rgb(TOKENS[theme].ground));
        expect(contrast(rgb(strong[name] as string), rgb(TOKENS[theme].ground))).toBeGreaterThan(than);
      }
      expect(contrast(rgb(strong['line-strong'] as string), rgb(TOKENS[theme].card))).toBeGreaterThanOrEqual(
        3,
      );
      const edge = contrast(rgb(TOKENS[theme].edge), rgb(TOKENS[theme].card));
      expect(contrast(rgb(strong.edge as string), rgb(TOKENS[theme].card))).toBeGreaterThan(edge);
    }
  });
});

describe('the terminal', () => {
  it('takes the side surface, the text colour and the sixteen', () => {
    for (const theme of themes) {
      const t = terminalTheme(theme);
      expect(t.background).toBe(TOKENS[theme].side);
      expect(t.foreground).toBe(TOKENS[theme].fg);
      expect(t.cursor).toBe(TOKENS[theme].fg);
      expect(t.cursorAccent).toBe(TOKENS[theme].side);
      expect([t.black, t.red, t.green, t.yellow, t.blue, t.magenta, t.cyan, t.white]).toEqual(
        ANSI[theme].slice(0, 8),
      );
      expect([t.brightBlack, t.brightWhite]).toEqual([ANSI[theme][8], ANSI[theme][15]]);
      // xterm.js parses #rrggbb and rgba(), nothing else.
      for (const value of Object.values(t))
        expect(value).toMatch(/^(#[0-9a-f]{6}|rgba\(\d+, \d+, \d+, [0-9.]+\))$/);
    }
  });

  it('has the metrics of the code text size', () => {
    const sizes = (['small', 'normal', 'large'] as TextSize[]).map(codeMetrics);
    expect(sizes).toEqual([
      { fontSize: 12, lineHeight: 20 },
      { fontSize: 12.5, lineHeight: 21 },
      { fontSize: 13.5, lineHeight: 22 },
    ]);
    for (const size of ['small', 'large'] as const) {
      const declared = block(`[data-text-size='${size}']`);
      const { fontSize, lineHeight } = codeMetrics(size);
      expect(declared['fs-code']).toBe(`${fontSize}px`);
      expect(declared['lh-code']).toBe(`${lineHeight}px`);
    }
    expect(block(':root')['fs-code']).toBe('12.5px');
    expect(block(':root')['lh-code']).toBe('21px');
  });
});

describe('the arithmetic', () => {
  it('matches WCAG', () => {
    expect(contrast([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5);
    expect(contrast([118, 118, 118], [255, 255, 255])).toBeCloseTo(4.54, 2);
    expect(luminance([255, 255, 255])).toBeCloseTo(1, 5);
    expect(over('rgb(255 255 255 / 10%)', [0, 0, 0]).map(Math.round)).toEqual([26, 26, 26]);
    expect(over('#101010', [255, 255, 255])).toEqual([16, 16, 16]);
    expect(() => over('red', [0, 0, 0])).toThrow();
    expect(toHex([16.4, 255.6, -3])).toBe('#10ff00');
    expect(parseHex('#12345')).toBeNull();
  });

  it('moves a colour only as far as it needs', () => {
    const ground: Rgb = [0, 0, 0];
    const ink: Rgb = [245, 245, 245];
    expect(readable([240, 176, 63], ground, ink)).toBe('#f0b03f');
    const navy = readable([0, 0, 95], ground, ink);
    expect(navy).not.toBe('#00005f');
    expect(contrast(rgb(navy), ground)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(rgb(navy), ground)).toBeLessThan(7);
    // The same question again is answered from memory.
    expect(readable([0, 0, 95], ground, ink)).toBe(navy);
  });

  it('goes to OKLCH and back', () => {
    const [white, black] = [toOklch([255, 255, 255]), toOklch([0, 0, 0])];
    expect([white[0], white[1]].map((v) => +v.toFixed(3))).toEqual([1, 0]);
    expect([black[0], black[1]]).toEqual([0, 0]);
    // sRGB red: L 0.628, C 0.258, h 29.2.
    expect(toOklch([255, 0, 0]).map((v) => +v.toFixed(1))).toEqual([0.6, 0.3, 29.2]);
    for (const color of [...AVATAR_COLORS, '#ffff00', '#00ffff', '#7f7f7f']) {
      const [l, c, h] = toOklch(rgb(color));
      expect(toHex(fromOklch(l, c, h)), color).toBe(color);
    }
  });

  it('keeps lightness and hue where sRGB has no such chroma', () => {
    const wanted: [number, number, number] = [0.7, 0.4, 150];
    const shown = fromOklch(...wanted);
    expect(shown.every((v) => Number.isInteger(v) && v >= 0 && v <= 255)).toBe(true);
    const [l, c, h] = toOklch(shown);
    expect(l).toBeCloseTo(0.7, 2);
    expect(Math.abs(h - 150)).toBeLessThan(2);
    expect(c).toBeLessThan(0.4);
  });
});
