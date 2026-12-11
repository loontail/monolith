// The stylesheet and the copy of it that JavaScript needs say the same, and every colour that
// carries a meaning has the contrast it needs, on every ground it stands on, in Dusk and in Fog.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HUES } from './git/graph/layout';
import { FRAME_LIGHT, frameGlow } from './frame';
import { AVATAR_COLORS, IDENTITY_COLORS } from '@monolith/design-system/identity';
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
  SYNTAX_ROLES,
  toHex,
  toOklch,
  TOKENS,
  type Rgb,
  type Tokens,
} from '@monolith/design-system/palette';
import { terminalTheme, xtermColor } from './terminal/theme';
import { DRAWN_THEMES, type TextSize, type Theme } from '@monolith/design-system/theme';

const css = readFileSync(
  new URL('../../../../packages/design-system/src/styles/tokens.css', import.meta.url),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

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

/** The selector of each theme's own block. */
const SELECTOR: Readonly<Record<Theme, string>> = {
  dark: "[data-theme='dark']",
  light: "[data-theme='light']",
};

/** What each theme's element has. */
const SHEETS = Object.fromEntries(DRAWN_THEMES.map((theme) => [theme, block(SELECTOR[theme])])) as Readonly<
  Record<Theme, Record<string, string>>
>;
const DERIVED = block('[data-theme]');

const rgb = (color: string): Rgb => {
  const value = parseHex(color);
  if (!value) throw new Error(`not a colour: ${color}`);
  return value;
};

/**
 * Every ground text stands on: the surfaces, the unfolded part of a row, the selected ones and the
 * hovered ones.
 */
function grounds(t: Tokens): Record<string, Rgb> {
  const solid = {
    ground: rgb(t.ground),
    side: rgb(t.side),
    card: rgb(t.card),
    detail: rgb(t.detail),
    selected: rgb(t['selected-ground']),
    selectedSide: rgb(t['selected-side']),
  };
  const out: Record<string, Rgb> = { ...solid };
  for (const name of ['ground', 'side', 'card'] as const) out[`${name}Hover`] = over(t.hover, solid[name]);
  return out;
}

/**
 * What the window's frame shows things on: the title row and the side bar, at rest and under the
 * pointer (a row chosen there is the sheet's tone, `--selected-frame`).
 */
function frames(t: Tokens): Record<'frame' | 'frameHover', Rgb> {
  const frame = rgb(t.frame);
  return { frame, frameHover: over(t.hover, frame) };
}

/**
 * The rows of the Git tab's graph on the pane's frost (`sheet`): at rest, under the pointer (the
 * veil of a row in an island) and chosen (the chosen plate), as glass draws them.
 */
function graphRows(theme: Theme): Record<'ground' | 'groundHover' | 'selected', Rgb> {
  const ground = sheet(theme);
  return {
    ground,
    groundHover: over(SHEETS[theme]['hover-row'] as string, ground),
    selected: over(SHEETS[theme]['chosen-fill'] as string, ground),
  };
}

/**
 * The sheet as glass draws it where no light falls on it: the veil of the ground over the frame's
 * tone (tokens.css `--pane-paint`), what an island's rows, lines and controls stand on there.
 */
function sheet(theme: Theme): Rgb {
  const t = TOKENS[theme];
  return mix(rgb(t.frame), rgb(t.ground), Number.parseFloat(SHEETS[theme]['pane-cover'] as string) / 100);
}

/** A control's ground, at rest and under the pointer: its words are `fg`, `nav`, `muted` or a state's. */
function controls(t: Tokens): Record<string, Rgb> {
  return { control: rgb(t.control), controlHover: over(t.hover, rgb(t.control)) };
}

/** The diff's rows, opaque on whatever surface the diff stands on. */
function tints(t: Tokens): Record<string, Rgb> {
  return { added: rgb(t['diff-add']), removed: rgb(t['diff-del']) };
}

/** A colour in OKLab, for distances. */
function oklab(color: string): readonly [number, number, number] {
  const [l, c, h] = toOklch(rgb(color));
  const turn = (h * Math.PI) / 180;
  return [l, c * Math.cos(turn), c * Math.sin(turn)];
}

/** How far apart two colours are in OKLab, times 100. */
function distance(a: string, b: string): number {
  const [x, y] = [oklab(a), oklab(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) * 100;
}

function expectReadable(color: string, on: Record<string, Rgb>, least: number, what: string): void {
  for (const [name, ground] of Object.entries(on))
    expect(contrast(rgb(color), ground), `${what} on ${name}`).toBeGreaterThanOrEqual(least);
}

describe('the copy of the tokens', () => {
  it('is the stylesheet, token by token, in each theme', () => {
    for (const theme of DRAWN_THEMES) {
      for (const [name, value] of Object.entries(TOKENS[theme]))
        expect(SHEETS[theme][name], `--${name} (${theme})`).toBe(value);
      ANSI[theme].forEach((value, n) => expect(SHEETS[theme][`ansi-${n}`]).toBe(value));
      LANES[theme].forEach((value, n) => expect(SHEETS[theme][`lane-${n}`]).toBe(value));
      for (const [host, value] of Object.entries(HOST_TONES[theme]))
        expect(SHEETS[theme][`host-${host}`], `--host-${host} (${theme})`).toBe(value);
      expect(ANSI[theme]).toHaveLength(16);
      expect(LANES[theme]).toHaveLength(HUES);
      LANES[theme].forEach((_, n) =>
        expect(SHEETS[theme][`lane-${n}-soft`], `--lane-${n}-soft`).toBeDefined(),
      );
      for (const kind of ['head', 'local', 'worktree'] as const)
        expect(SHEETS[theme][`ref-${kind}`], `--ref-${kind} (${theme})`).toBe(REFS[theme][kind]);
    }
    expect(DERIVED['on-ref']).toBe(REF_INK);
  });

  it('has a token and a class for every role of code, and nothing else of code', () => {
    const prose = readFileSync(
      new URL('../../../../packages/design-system/src/styles/prose.css', import.meta.url),
      'utf8',
    );
    for (const role of SYNTAX_ROLES)
      expect(prose, role).toMatch(new RegExp(String.raw`\.syn-${role} \{\s+color: var\(--syn-${role}\);`));
    for (const theme of DRAWN_THEMES)
      expect(Object.keys(SHEETS[theme]).filter((name) => name.startsWith('syn-'))).toEqual(
        SYNTAX_ROLES.map((role) => `syn-${role}`),
      );
  });

  it('leaves no token of one theme out of the other, and has one set of colours for each', () => {
    expect(Object.keys(SHEETS.light).sort()).toEqual(Object.keys(SHEETS.dark).sort());
    expect(SHEETS.dark.ground).not.toBe(SHEETS.light.ground);
    // The dark theme is Dusk alone: nothing draws it in other colours.
    expect(css).not.toContain('data-palette');
  });
});

// The PDF, HTML and model pages have their own origin (src-viewers/): they load the same tokens.
describe('the viewer pages', () => {
  const page = (path: string) => readFileSync(new URL(`../../src-viewers/${path}`, import.meta.url), 'utf8');
  const defined = new Set([...css.matchAll(/(?<![\w-])--([a-z0-9-]+):/g)].map((m) => m[1] as string));

  it.each([
    ['pdf/main.ts', 'pdf/viewer.css'],
    ['model/main.ts', 'model/style.css'],
    ['html/style.css', 'html/style.css'],
  ] as const)('%s loads the app’s tokens, and %s paints in them alone', (entry, sheet) => {
    expect(page(entry)).toMatch(
      /(?:import |@import )'\.\.\/\.\.\/\.\.\/\.\.\/packages\/design-system\/src\/styles\/tokens\.css';/,
    );
    const rules = page(sheet).replace(/\/\*[\s\S]*?\*\//g, '');
    // No colour of its own: every one is a token's.
    expect(rules).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|color-mix\(/i);
    expect(rules).not.toMatch(/(?<![\w-])--[a-z][a-z0-9-]*\s*:/);
    for (const [, name] of rules.matchAll(/var\(--([a-z0-9-]+)\)/g))
      expect(defined.has(name as string), `--${name as string} (${sheet})`).toBe(true);
  });

  it('paint a model’s scene in them: tones.ts reads tokens there are, the scene has no number of a colour', () => {
    const tones = page('model/tones.ts');
    const read = [...tones.matchAll(/'([a-z][a-z0-9-]*)'/g)].map((m) => m[1] as string);
    for (const name of ['ground', 'line', 'line-strong', 'axis-x', 'axis-y', 'axis-z', 'mesh', 'mesh-line'])
      expect(read).toContain(name);
    for (const name of read.filter((n) => n !== 'dark' && n !== 'light' && n !== 'span'))
      expect(defined.has(name), `--${name}`).toBe(true);
    for (const path of ['model/viewer.ts', 'model/formats/mesh.ts'])
      expect(page(path), path).not.toMatch(/0x[0-9a-f]{6}\b/i);
  });
});

describe('contrast', () => {
  // Dialogs, cards and the lists in them draw them, at rest, hovered and chosen; the side bar does not.
  it('a host’s mark stands out from every ground it is drawn on, 3:1 and more', () => {
    for (const theme of DRAWN_THEMES) {
      const all = grounds(TOKENS[theme]);
      const on = { card: all.card, cardHover: all.cardHover, ground: all.ground, selected: all.selected };
      for (const [host, value] of Object.entries(HOST_TONES[theme]))
        expectReadable(value, on as Record<string, Rgb>, 3, `${host} (${theme})`);
    }
  });

  it('text reads on every ground, 4.5:1 and more', () => {
    for (const theme of DRAWN_THEMES) {
      const t = TOKENS[theme];
      const on = grounds(t);
      for (const name of ['fg', 'fg-muted', 'fg-faint'] as const) {
        expectReadable(t[name], on, 4.5, `${name} (${theme})`);
        expectReadable(t[name], frames(t), 4.5, `${name} on the frame (${theme})`);
      }
      for (const name of ['fg', 'fg-muted', 'attention-text', 'info-text'] as const)
        expectReadable(t[name], controls(t), 4.5, `${name} on a control (${theme})`);
      // The faintest words a control has stand on it at rest (a key's hint, a plate's dot).
      expect(contrast(rgb(t['fg-faint']), rgb(t.control)), theme).toBeGreaterThanOrEqual(4.5);
      for (const name of [
        'attention-text',
        'ok-text',
        'error-text',
        'info-text',
        'change-mod',
        'change-add',
        'change-del',
      ] as const)
        expectReadable(t[name], on, 4.5, `${name} (${theme})`);
      for (const name of ['fg', 'fg-muted', 'fg-faint', 'change-add', 'change-del'] as const)
        expectReadable(t[name], tints(t), 4.5, `${name} in a diff (${theme})`);
      for (const name of ['diff-add-strong', 'diff-del-strong'] as const)
        expect(contrast(rgb(t.fg), rgb(t[name])), `fg on ${name} (${theme})`).toBeGreaterThanOrEqual(4.5);
      // A state's words on its own soft ground.
      for (const [text, soft] of [
        ['attention-text', 'attention-soft'],
        ['ok-text', 'ok-soft'],
        ['error-text', 'error-soft'],
        ['info-text', 'info-soft'],
      ] as const)
        expect(contrast(rgb(t[text]), rgb(t[soft])), `${text} on ${soft} (${theme})`).toBeGreaterThanOrEqual(
          4.5,
        );
      // What belongs to a line of the graph (a side of a conflict, a branch's chip) is written on its
      // soft ground; the line's own colour edges it.
      LANES[theme].forEach((lane, n) => {
        const soft = rgb(SHEETS[theme][`lane-${n}-soft`] as string);
        expect(contrast(rgb(t.fg), soft), `fg on lane ${n} (${theme})`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(rgb(t['fg-muted']), soft), `muted on lane ${n} (${theme})`).toBeGreaterThanOrEqual(
          4.5,
        );
        expect(contrast(rgb(lane), soft), `lane ${n} on its ground (${theme})`).toBeGreaterThanOrEqual(2);
      });
      expect(contrast(rgb(t['on-primary']), rgb(t.primary))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(rgb(t['on-primary']), rgb(t['primary-hover']))).toBeGreaterThanOrEqual(4.5);
      expect(
        contrast(rgb(DERIVED['on-attention'] as string), rgb(t['attention-fill'])),
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('a link reads on every ground, on a control and on the soft ground of a note it stands in', () => {
    const named = /^var\(--([a-z0-9-]+)\)$/.exec(DERIVED.link ?? '')?.[1] as keyof Tokens | undefined;
    expect(named, '--link names a token').toBeDefined();
    for (const theme of DRAWN_THEMES) {
      const t = TOKENS[theme];
      const link = t[named as keyof Tokens];
      expectReadable(link, grounds(t), 4.5, `--link (${theme})`);
      expectReadable(link, controls(t), 4.5, `--link on a control (${theme})`);
      const notes = {
        attention: rgb(t['attention-soft']),
        ok: rgb(t['ok-soft']),
        error: rgb(t['error-soft']),
        info: rgb(t['info-soft']),
      };
      expectReadable(link, notes, 4.5, `--link in a note (${theme})`);
      // The accent is ink: a link has the text's own tone and is told by the line under it (below),
      // never by a hue of its own beside the words.
      expect(link, `--link is the text's tone (${theme})`).toBe(t.fg);
      // Blue says info alone: a link is the accent's, told from it.
      expect(distance(t['info-text'], link), `info beside --link (${theme})`).toBeGreaterThanOrEqual(6);
    }
  });

  it('a link is underlined at rest, under the pointer, under the keys and under forced colours', () => {
    const sheet = readFileSync(
      new URL('../../../../packages/design-system/src/styles/theme.css', import.meta.url),
      'utf8',
    );
    const link = /@utility link \{([\s\S]*?)\n\}/.exec(sheet)?.[1] ?? '';
    // At rest, before any state of it: the line is drawn, in the link's colour, softer.
    const rest = link.slice(0, link.indexOf('&'));
    expect(rest).toMatch(/text-decoration-line: underline;/);
    expect(rest).toMatch(/text-decoration-color: color-mix\(in srgb, currentColor \d+%, transparent\);/);
    // A state may firm the line up; only one that cannot be used drops it.
    const states = [...link.matchAll(/([^{};]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
      selector: (selector as string).trim(),
      body: body as string,
    }));
    for (const { selector, body } of states)
      if (/text-decoration-line: none/.test(body)) expect(selector, 'drops the line').toMatch(/disabled/);
    // Under forced colours, the system's colour of links for the words and the line alike.
    const forced = states.find(({ selector }) => selector.includes('forced-colors'));
    expect(forced?.body).toMatch(/color: LinkText;/);
    expect(forced?.body).toMatch(/text-decoration-color: LinkText;/);
  });

  // The main button is ink on paper (Fog) or paper on ink (Dusk): it stands out as the one filled
  // thing of the window, it is never taken for a quiet button or one that cannot be used, and a
  // press goes a step deeper than the pointer's hover, never back past its fill at rest.
  it('the main button reads as the main action at rest, under the pointer and pressed', () => {
    for (const theme of DRAWN_THEMES) {
      const t = TOKENS[theme];
      const fill = rgb(t.primary);
      const hover = rgb(t['primary-hover']);
      const pressed = over(t['primary-pressed'], hover);
      for (const [name, ground] of Object.entries({ ...grounds(t), ...frames(t) }))
        expect(contrast(fill, ground), `the main button on ${name} (${theme})`).toBeGreaterThanOrEqual(3);
      for (const other of [t.control, t['fill-disabled']])
        expect(contrast(fill, rgb(other)), `beside ${other} (${theme})`).toBeGreaterThanOrEqual(3);
      expect(contrast(rgb(t['on-primary']), pressed), `words pressed (${theme})`).toBeGreaterThanOrEqual(4.5);
      expect(luminance(pressed), `a press is deeper (${theme})`).toBeLessThan(luminance(hover));
      expect(luminance(pressed), `never past rest (${theme})`).toBeGreaterThan(luminance(fill));
      expect(contrast(pressed, hover), `a press is seen (${theme})`).toBeGreaterThanOrEqual(1.04);
      // Its words are ink on paper too, far over what words need.
      expect(contrast(rgb(t['on-primary']), fill), theme).toBeGreaterThanOrEqual(7);
    }
  });

  it('a modified file’s ochre is told from the amber that asks for the user', () => {
    for (const theme of DRAWN_THEMES) {
      const t = TOKENS[theme];
      expect(distance(t['change-mod'], t['attention-text']), theme).toBeGreaterThanOrEqual(6);
      // The Files tree's folder dots in it stand beside the side bar's dots of a chat that needs you.
      expect(
        distance(t['change-mod'], t['attention-fill']),
        `beside a needs-you dot (${theme})`,
      ).toBeGreaterThanOrEqual(6);
    }
  });

  it('code reads on every ground it has, selections and matches included', () => {
    for (const theme of DRAWN_THEMES) {
      const t = TOKENS[theme];
      // Syntax stands on the surfaces and on the editor's selection, and an editor's ground is always
      // `ground`; a diff's changed lines are in their syntax colours on their tints (the words that
      // changed in them are in the text's colour, on the strong tints).
      const on = { ...grounds(t), selection: over(t['editor-selection'], rgb(t.ground)) };
      // The merge tool's grounds: A's lines, B's, a hole (git/merge/theme.ts).
      const merge = {
        a: rgb(SHEETS[theme]['lane-0-soft'] as string),
        b: rgb(SHEETS[theme]['lane-1-soft'] as string),
        hole: rgb(t['attention-soft']),
      };
      for (const role of SYNTAX_ROLES) {
        expectReadable(t[`syn-${role}`], on, 4.5, `syn-${role} (${theme})`);
        expectReadable(t[`syn-${role}`], tints(t), 4.5, `syn-${role} in a diff (${theme})`);
        expectReadable(t[`syn-${role}`], merge, 4.5, `syn-${role} in the merge tool (${theme})`);
      }
      for (const share of [0.26, 0.52, 0.18]) {
        const match = mix(rgb(t.ground), rgb(t['attention-fill']), share);
        expect(contrast(rgb(t.fg), match), `text in a match of ${share} (${theme})`).toBeGreaterThanOrEqual(
          4.5,
        );
      }
    }
  });

  it('terminal colours read on every surface but black on Dusk', () => {
    for (const theme of DRAWN_THEMES) {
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
    for (const theme of DRAWN_THEMES) {
      // A file's history and the Git tab's graph both stand on the pane's frost.
      const rows = graphRows(theme);
      // Lines and rings, no text: 3:1 on every row they cross.
      for (const lane of LANES[theme]) expectReadable(lane, rows, 3, `lane ${lane} (${theme})`);
      for (const color of Object.values(REFS[theme]))
        expect(contrast(ink, rgb(color)), `${color} (${theme})`).toBeGreaterThanOrEqual(4.5);
    }
    for (const color of AVATAR_COLORS) expect(contrast(ink, rgb(color)), color).toBeGreaterThanOrEqual(4.5);
  });

  it("the graph's rows: a chosen one keeps its pills, and its words read", () => {
    for (const theme of DRAWN_THEMES) {
      const t = TOKENS[theme];
      const rows = graphRows(theme);
      // The names' pills on the chosen plate stand out as on a list's selection on the sheet.
      const local = rgb(REFS[theme].local);
      expect(contrast(local, rows.selected), theme).toBeGreaterThanOrEqual(
        contrast(local, rgb(t['selected-ground'])),
      );
      expect(contrast(rgb(t.edge), rows.selected), theme).toBeGreaterThanOrEqual(1.4);
      // Every row's words: the message and the when, which a chosen row says in the secondary tone
      // (GraphRow).
      const { selected, ...others } = rows;
      expectReadable(t.fg, rows, 7, `fg (${theme})`);
      expectReadable(t['fg-faint'], others, 4.5, `faint (${theme})`);
      expectReadable(t['fg-muted'], { selected }, 4.5, `muted (${theme})`);
    }
  });

  it('what Find does not keep is grey: seen on every row, far under any line, a grey of no hue', () => {
    for (const theme of DRAWN_THEMES) {
      const t = TOKENS[theme];
      const rows = graphRows(theme);
      const off = rgb(t['lane-off']);
      // On the row one is on, the chosen plate, lighter in Dusk, a little less: it is told by its
      // own band there too.
      const { selected, ...others } = rows;
      expectReadable(t['lane-off'], others, 2, `lane-off (${theme})`);
      expectReadable(t['lane-off'], { selected }, 1.7, `lane-off (${theme})`);
      for (const lane of LANES[theme])
        for (const [name, ground] of Object.entries(rows))
          expect(contrast(rgb(lane), ground), `${lane} over lane-off on ${name} (${theme})`).toBeGreaterThan(
            contrast(off, ground) * 1.3,
          );
      expect(toOklch(off)[1], theme).toBeLessThan(0.01);
      // Its rows' words are the disabled ones, still seen.
      expectReadable(t['fg-disabled'], rows, 2, `fg-disabled (${theme})`);
    }
  });

  it("a branch's or a tag's pill on its line's colour reads: its words, and its marks at the darker end", () => {
    for (const theme of DRAWN_THEMES) {
      const t = TOKENS[theme];
      LANES[theme].forEach((lane, n) => {
        const ink = rgb(t['on-lane']);
        expect(contrast(ink, rgb(lane)), `on-lane on lane ${n} (${theme})`).toBeGreaterThanOrEqual(4.5);
        // Its places (a computer, a cloud, a folder) at its end, the line's colour darker.
        const tail = over(DERIVED['ref-tail'] as string, rgb(lane));
        expect(contrast(ink, tail), `on-lane on lane ${n}'s tail (${theme})`).toBeGreaterThanOrEqual(3);
      });
    }
  });

  it('lanes stand apart: neighbours far apart by hue and lightness, no two alike', () => {
    for (const theme of DRAWN_THEMES) {
      const lanes = LANES[theme];
      // Neighbours alternate a little in lightness, so eyes that confuse red and green still tell
      // them apart; all ten keep within one band, so none stands out of the graph.
      const lightness = lanes.map((hex) => toOklch(rgb(hex))[0]);
      expect(Math.max(...lightness) - Math.min(...lightness), theme).toBeLessThanOrEqual(0.13);
      // Each neighbour, and the last with the first (lanes take the hues in turn): 13 apart in OKLab.
      lanes.forEach((lane, i) =>
        expect(
          distance(lane, lanes[(i + 1) % lanes.length] as string),
          `${theme} ${i}`,
        ).toBeGreaterThanOrEqual(13),
      );
      // And no two of the ten are taken for one another.
      lanes.forEach((lane, i) =>
        lanes
          .slice(i + 1)
          .forEach((other, k) =>
            expect(distance(lane, other), `${theme} ${i}:${i + k + 1}`).toBeGreaterThanOrEqual(5.5),
          ),
      );
    }
  });

  it('a spinner’s head is seen on every ground and control it turns on, 3:1 and more', () => {
    for (const theme of DRAWN_THEMES) {
      const t = TOKENS[theme];
      // A working chat's row in the side bar and its tab: on the frame, chosen there its plate.
      const chosenFrame = over(SHEETS[theme]['chosen-frame'] as string, rgb(t.frame));
      expectReadable(
        t.spinner,
        { ...grounds(t), ...controls(t), ...frames(t), chosenFrame },
        3,
        `spinner (${theme})`,
      );
    }
  });

  it('marks are seen: their fill, or the inner edge a dot draws, has 3:1', () => {
    const sheet = readFileSync(
      new URL('../../../../packages/design-system/src/styles/theme.css', import.meta.url),
      'utf8',
    );
    for (const name of ['attention', 'ok'])
      expect(sheet).toMatch(
        new RegExp(
          String.raw`@utility dot-${name} \{\s+background-color: var\(--${name}-fill\);` +
            String.raw`\s+box-shadow: inset 0 0 0 1px var\(--edge-${name}\);`,
        ),
      );
    for (const theme of DRAWN_THEMES) {
      const t = TOKENS[theme];
      // The side bar's rows draw them on the frame, the chat one is on on its plate, and a count
      // badge there is the amber fill.
      const on = {
        ground: rgb(t.ground),
        side: rgb(t.side),
        card: rgb(t.card),
        frame: rgb(t.frame),
        chosenFrame: over(SHEETS[theme]['chosen-frame'] as string, rgb(t.frame)),
      };
      for (const [fill, edge] of [
        [t['attention-fill'], t['edge-attention']],
        [t['ok-fill'], t['edge-ok']],
        [t['error-fill'], 'transparent'],
      ] as const)
        expectReadable(edge === 'transparent' ? fill : edge, on, 3, `${fill} (${theme})`);
    }
  });

  // Edges are quiet: a field's border, a box, a ring and the track of a switch that is off stand
  // about 2:1 on the ground and the card, and do not outline the page; on a lit or chosen row they
  // are fainter, never gone. What says a control is there besides: a box and a ring draw it 1.5 px
  // wide, a switch that is off its thumb in muted text on a control's ground (switch.ts).
  it('the edge of a control is calm and still seen on every ground it stands on', () => {
    for (const theme of DRAWN_THEMES) {
      const t = TOKENS[theme];
      expectReadable(t.edge, grounds(t), 1.2, `edge (${theme})`);
      expectReadable(t.edge, { ground: rgb(t.ground), card: rgb(t.card) }, 1.6, `edge (${theme})`);
      // What draws a control's edge from the line of a card would be lost again.
      expect(contrast(rgb(t.edge), rgb(t.card))).toBeGreaterThan(
        contrast(rgb(t['line-strong']), rgb(t.card)) + 0.2,
      );
      expect(
        contrast(rgb(t['fg-muted']), rgb(t.control)),
        `an off switch's thumb (${theme})`,
      ).toBeGreaterThanOrEqual(4.5);
    }
    const sheet = readFileSync(
      new URL('../../../../packages/design-system/src/switch.ts', import.meta.url),
      'utf8',
    );
    expect(sheet).toMatch(/: 'border-edge bg-control glass-well'/);
    expect(sheet).toMatch(/: 'bg-muted /);
  });

  it('the focus is clearly over a field’s edge on every ground, and never the text colour', () => {
    for (const theme of DRAWN_THEMES) {
      const t = TOKENS[theme];
      const focus = t.focus;
      expect([focus === t.fg, focus === t.primary], theme).toEqual([false, false]);
      // The side bar's rows and the tabs take the ring on the frame.
      for (const [name, ground] of Object.entries({ ...grounds(t), ...frames(t) })) {
        expect(contrast(rgb(focus), ground), `focus on ${name} (${theme})`).toBeGreaterThanOrEqual(3);
        expect(contrast(rgb(focus), ground), `focus on ${name} (${theme})`).toBeGreaterThan(
          contrast(rgb(t.edge), ground) + 0.5,
        );
      }
      // Far from the words: the ring is seen, the text is read.
      expect(contrast(rgb(t.fg), rgb(t.ground)) / contrast(rgb(focus), rgb(t.ground)), theme).toBeGreaterThan(
        2,
      );
    }
  });

  // A field the pointer focused: its edge a little brighter than at rest, well under the ring the
  // keys show (a field they moved the focus to has that ring's colour as its border).
  it('a focused field’s edge is a step over its edge at rest, and calm', () => {
    for (const theme of DRAWN_THEMES) {
      const t = TOKENS[theme];
      for (const [name, ground] of Object.entries({ ground: rgb(t.ground), card: rgb(t.card) })) {
        const [rest, focused, ring] = [t.edge, t['edge-focus'], t.focus].map((c) => contrast(rgb(c), ground));
        expect(focused, `${name} (${theme})`).toBeGreaterThan((rest as number) + 0.3);
        expect(focused, `${name} (${theme})`).toBeLessThan((ring as number) - 1.5);
      }
    }
    // Every field draws it so: the pointer's focus calm, the keys' clear.
    const field = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
    for (const path of [
      '../../../../packages/design-system/src/Input.svelte',
      '../../../../packages/design-system/src/Textarea.svelte',
      './components/composer/PromptBox.svelte',
    ]) {
      const source = field(path);
      expect(source, path).toMatch(/border-edge-focus/);
      expect(source, path).toMatch(/keys:[a-z-[\]:]*border-focus/);
      expect(source, path).not.toMatch(/(?<!keys:)(?:has-\[[^\]]+\]|focus|focus-within):border-focus/);
    }
  });

  // The window's frame (the title row, the side bar) and the sheet set into it are told apart by
  // their tone alone, with no line: a step, not a slab. A row chosen on the frame is a piece of the
  // sheet, seen more than a hovered one; a field on the frame stands off it.
  it('frame and sheet: a step apart, and a chosen row on the frame is the sheet', () => {
    expect(DERIVED['selected-frame']).toBe('var(--ground)');
    for (const theme of DRAWN_THEMES) {
      const t = TOKENS[theme];
      const { frame, frameHover } = frames(t);
      const step = contrast(frame, rgb(t.ground));
      expect(step, theme).toBeGreaterThanOrEqual(1.2);
      expect(step, theme).toBeLessThanOrEqual(1.4);
      expect(step, theme).toBeGreaterThan(contrast(frameHover, frame));
      // A field on the frame is a plate there, seen by its edge as on every ground.
      const field = over(SHEETS[theme].plate as string, frame);
      expect(contrast(rgb(t.edge), field), `a field on the frame (${theme})`).toBeGreaterThanOrEqual(1.6);
      // In Dusk the frame is the lighter of the two, in Fog the darker.
      expect(luminance(frame) > luminance(rgb(t.ground)), theme).toBe(theme === 'dark');
    }
  });

  it('a selected row is seen on its surface, and more than a hovered one', () => {
    for (const theme of DRAWN_THEMES) {
      const t = TOKENS[theme];
      const of = (color: Rgb, surface: string) => contrast(color, rgb(surface));
      expect(of(rgb(t['selected-side']), t.side), theme).toBeGreaterThanOrEqual(1.15);
      expect(of(rgb(t['selected-ground']), t.ground), theme).toBeGreaterThanOrEqual(1.1);
      expect(of(rgb(t['selected-ground']), t.card), theme).toBeGreaterThanOrEqual(1.1);
      // Lists that keep a selection stand on side and ground.
      for (const [surface, selected] of [
        [t.side, t['selected-side']],
        [t.ground, t['selected-ground']],
      ] as const)
        expect(of(rgb(selected), surface), theme).toBeGreaterThan(of(over(t.hover, rgb(surface)), surface));
    }
  });

  // Under glass a row chosen in an island is a plate of the light over the sheet's frost in Dusk and
  // nearly white in Fog, with the plate's ring and drop; on paper its ring is the strong line's
  // (`--chosen-ring`), seen against the paper and against the white, and a band of them is told by
  // the same line along its top and foot. One under the pointer is a veil one even step from rest, a
  // clear step under the chosen plate, never a dimmer copy of it: in Fog it goes the other way,
  // darker.
  it('under glass a row chosen in an island stands out more than one under the pointer, a band by its line', () => {
    const token = (theme: Theme, name: string): string => {
      const value = SHEETS[theme][name] as string;
      const named = /^var\(--([a-z-]+)\)$/u.exec(value)?.[1];
      return named ? token(theme, named) : value;
    };
    for (const theme of DRAWN_THEMES) {
      const ground = sheet(theme);
      const chosen = over(token(theme, 'chosen-fill'), ground);
      const hover = over(token(theme, 'hover-row'), ground);
      const rule = over(token(theme, 'band-rule'), ground);
      const step = contrast(hover, ground);
      expect(step, `${theme}: under the pointer`).toBeGreaterThanOrEqual(1.12);
      expect(step, `${theme}: under the pointer`).toBeLessThan(1.3);
      expect(contrast(chosen, hover), `${theme}: chosen from under the pointer`).toBeGreaterThanOrEqual(1.15);
      if (theme === 'light') {
        expect(SHEETS.light['chosen-ring'], 'the white plate’s ring').toBe('var(--line-strong)');
        for (const line of ['band-rule', 'chosen-ring']) {
          expect(
            contrast(over(token(theme, line), ground), ground),
            `${line} on paper`,
          ).toBeGreaterThanOrEqual(1.5);
          expect(
            contrast(over(token(theme, line), chosen), chosen),
            `${line} on the white`,
          ).toBeGreaterThanOrEqual(1.5);
        }
        expect(luminance(hover)).toBeLessThan(luminance(ground));
        expect(luminance(chosen)).toBeGreaterThanOrEqual(luminance(ground));
      }
      expect(contrast(rule, ground), `${theme}: a band’s line`).toBeGreaterThan(step);
    }
    // The plate's edge is drawn with its ring, in the island and pressed alike; on the frame, where
    // its tone tells it, the rim's.
    expect(DERIVED['chosen-edge']).toMatch(/inset 0 0 0 1px var\(--chosen-ring\)/u);
    const css = readFileSync(
      new URL('../../../../packages/design-system/src/styles/theme.css', import.meta.url),
      'utf8',
    );
    expect(css).toMatch(/\[data-on-frame\] \{[^}]*--chosen-ring: var\(--rim\);/u);
  });

  // Under glass Settings' list of pages stands on the frost, which is about the card's tone or the
  // sheet's, as the side bar on the frame: a row chosen there is the frame's plate, one under the
  // pointer the frame's faint veil. In Dusk the plate is lighter than the frost; in Fog it is white,
  // as the frost nearly is, and told by its ring and its shadow, the veil under the pointer darker.
  it('a row chosen on frost is seen, more than one under the pointer, and its words read', () => {
    for (const theme of DRAWN_THEMES) {
      const t = TOKENS[theme];
      for (const frost of [rgb(t.card), rgb(t.ground)]) {
        const chosen = over(SHEETS[theme]['chosen-frame'] as string, frost);
        const lit = over(SHEETS[theme]['hover-frame-glass'] as string, frost);
        if (theme === 'dark') expect(contrast(chosen, frost), theme).toBeGreaterThanOrEqual(1.2);
        else expect(luminance(chosen), theme).toBeGreaterThanOrEqual(luminance(frost));
        expect(contrast(chosen, lit), theme).toBeGreaterThanOrEqual(1.05);
        expectReadable(t.fg, { chosen }, 7, `a chosen row on frost (${theme})`);
      }
    }
  });

  // The key pairs of each theme, each with the least (or the range) it was chosen for: nothing
  // blends into what it stands on, and the steps of text and depth stay apart. The sheet is the one
  // glass draws, where no light falls on it (`sheet`).
  it.each(DRAWN_THEMES)('the key pairs of %s stand where they were chosen', (theme) => {
    const t: Record<string, string> = { ...SHEETS[theme], sheet: toHex(sheet(theme)) };
    const of = (a: string, b: string) => contrast(rgb(t[a] as string), rgb(t[b] as string));
    const distance = (a: string, b: string) => {
      const [x, y] = [oklab(t[a] as string), oklab(t[b] as string)];
      return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) * 10;
    };
    const lanes = LANES[theme].map((lane) => contrast(rgb(lane), rgb(t.sheet)));
    const pairs: [string, number, number, number?][] = [
      ['fg on the sheet', of('fg', 'sheet'), 12],
      ['muted on side', of('fg-muted', 'side'), 6],
      ['faint on side', of('fg-faint', 'side'), 4.5],
      ['muted to faint', of('fg-muted', 'fg-faint'), 1.3],
      ['faint on a selected row', of('fg-faint', 'selected-side'), 4.5],
      ['card to the sheet', of('card', 'sheet'), 1.05],
      ['a composer plate to the sheet', of('control', 'sheet'), 1.2],
      ['a quiet button to card', of('control', 'card'), 1.15],
      ['a selected row to side', of('selected-side', 'side'), 1.2],
      ['a selected graph row to the sheet', of('selected-ground', 'sheet'), 1.18],
      ['line to card', of('line', 'card'), 1.15, 1.5],
      ['strong line to the sheet', of('line-strong', 'sheet'), 1.45, 1.7],
      ['a field’s edge to card', of('edge', 'card'), 1.8, 2.25],
      ['a field’s edge to the sheet', of('edge', 'sheet'), 2, 2.25],
      ['a focused field’s edge to card', of('edge-focus', 'card'), 2.6, 3.1],
      ['a focused field’s edge to the sheet', of('edge-focus', 'sheet'), 2.75, 3.1],
      ['the ring of the keys to the sheet', of('focus', 'sheet'), 5, 7],
      ['a disabled button to card', of('fill-disabled', 'card'), 1.08, 1.35],
      ['a disabled button to the sheet', of('fill-disabled', 'sheet'), 1.15, 1.45],
      ['its words', of('fg-disabled', 'fill-disabled'), 2.4, 3.3],
      ['amber words on side', of('attention-text', 'side'), 4.5],
      ['amber words on their ground', of('attention-text', 'attention-soft'), 4.5],
      ['the letter M on card', of('change-mod', 'card'), 4.5],
      ['words on an added row', of('fg', 'diff-add'), 10],
      ['an added row to the sheet', of('diff-add', 'sheet'), 1.1],
      ['an added row from a removed one (ΔE/10)', distance('diff-add', 'diff-del'), 0.6],
      ['the faintest graph line to the sheet', Math.min(...lanes), 3],
    ];
    const off = pairs
      .filter(([, value, least, most]) => value < least || (most !== undefined && value > most))
      .map(([name, value]) => `${name}: ${value.toFixed(2)}`);
    expect(off).toEqual([]);
  });

  it('a disabled button is seen and quiet: its ground a step off the panel’s, its words dim', () => {
    for (const theme of DRAWN_THEMES) {
      const t = TOKENS[theme];
      for (const surface of ['side', 'card', 'ground'] as const) {
        const step = contrast(rgb(t['fill-disabled']), rgb(t[surface]));
        // Not a slab, and not gone either: a dialog's Create stands on the card, Send on the ground.
        expect(step, `${surface} (${theme})`).toBeLessThan(1.45);
        if (surface !== 'side') expect(step, `${surface} (${theme})`).toBeGreaterThanOrEqual(1.08);
      }
      // Dimmer than any text that can be read, so it is not taken for one.
      expect(contrast(rgb(t['fg-disabled']), rgb(t.card))).toBeLessThan(
        contrast(rgb(t['fg-faint']), rgb(t.card)),
      );
      expect(contrast(rgb(t['fg-disabled']), rgb(t.card)), theme).toBeGreaterThanOrEqual(2.2);
    }
  });

  it('a disabled button has no edge of its own, only its ground', () => {
    const sheet = readFileSync(
      new URL('../../../../packages/design-system/src/styles/theme.css', import.meta.url),
      'utf8',
    );
    expect(sheet).toMatch(
      /@utility disabled-fill \{\s+background-color: var\(--fill-disabled\);\s+border-color: transparent;\s+\}/,
    );
  });

  // Under glass lighter is raised: a button that is off is never lighter than a plate that acts, on
  // whatever it stands on, and its words stay as dim as elsewhere.
  it('under glass a disabled button is no lighter than a plate, and its words are dim', () => {
    for (const theme of DRAWN_THEMES) {
      const t = TOKENS[theme];
      const off = SHEETS[theme]['plate-off'] as string;
      const named = /^var\(--([a-z0-9-]+)\)$/u.exec(off)?.[1];
      const fill = named === undefined ? off : (SHEETS[theme][named] as string);
      for (const surface of ['ground', 'card', 'side', 'frame'] as const) {
        const ground = rgb(t[surface]);
        const button = over(fill, ground);
        const what = `${surface} (${theme})`;
        expect(luminance(button), what).toBeLessThan(luminance(over(SHEETS[theme].plate as string, ground)));
        expect(contrast(rgb(t['fg-disabled']), button), what).toBeGreaterThanOrEqual(2.2);
        expect(contrast(rgb(t['fg-disabled']), button), what).toBeLessThan(
          contrast(rgb(t['fg-faint']), button),
        );
      }
    }
  });

  it('text keeps it with more contrast asked for', () => {
    const more = css.slice(css.indexOf('@media (prefers-contrast: more)'));
    const inner = more.slice(more.indexOf('{') + 1);
    for (const theme of DRAWN_THEMES) {
      // What a theme's block leaves out stays as it is.
      const strong = { ...SHEETS[theme], ...block(SELECTOR[theme], inner) };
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
      const focused = contrast(rgb(TOKENS[theme]['edge-focus']), rgb(TOKENS[theme].card));
      expect(contrast(rgb(strong['edge-focus'] as string), rgb(TOKENS[theme].card))).toBeGreaterThan(focused);
      // The sheets' edge rises with the lines: an outline of the line's tone round each sheet, in the
      // sheet's own depth, clearer from the frame than the frame's tone alone.
      expect(strong['sheet-ring'], theme).toBe('var(--line)');
      expect(strong['depth-sheet'], theme).toMatch(/^0 0 0 1px var\(--sheet-ring\)/u);
      expect(contrast(rgb(strong.line as string), rgb(TOKENS[theme].frame))).toBeGreaterThan(
        contrast(rgb(TOKENS[theme].ground), rgb(TOKENS[theme].frame)) + 0.8,
      );
    }
  });

  it('a spinner’s head still stands out of its track with more contrast asked for', () => {
    const more = css.slice(css.indexOf('@media (prefers-contrast: more)'));
    const inner = more.slice(more.indexOf('{') + 1);
    for (const theme of DRAWN_THEMES) {
      const strong = { ...SHEETS[theme], ...block(SELECTOR[theme], inner) };
      // The head is ink with no hue, so only lightness parts it from the track it turns on.
      const named = /^var\(--([a-z0-9-]+)\)$/u.exec(strong['spinner-track'] ?? 'var(--line-strong)')?.[1];
      const track = rgb(strong[named ?? ''] as string);
      expect(
        contrast(rgb(TOKENS[theme].spinner), track),
        `head on its track (${theme}, more)`,
      ).toBeGreaterThanOrEqual(3);
      // And the track, a line, is clearer on the ground than it is without more contrast.
      expect(contrast(track, rgb(TOKENS[theme].ground)), theme).toBeGreaterThan(
        contrast(rgb(TOKENS[theme]['line-strong']), rgb(TOKENS[theme].ground)),
      );
    }
  });
});

// The frame the app draws (lib/frame.ts): its tone, the light of the project in view from the top
// left with its wash from the top, the warm counter-light from the bottom right, and a grain under
// soft light; every pane on it (an island, the side bar's) is frost the drawing glows through, a veil
// of its own tone over it with a sheen of the light from the top. Words are measured where they stand
// (the title row's on the frame, the side bar's on its pane, an island's on its pane), where the
// drawing is nearest their own tone, on a grid over a window of 1440 x 900, with the grain at its peak
// there (soft light moves a tone by about a third of the grain's opacity at most): in Dusk the
// brightest spot, in Fog the darkest, for the light of every colour of the palette and the stone's
// own. On glass the frame's rows are in the text's tone and what it says quietly in the secondary,
// the faintest only at rest on the side bar's pane; a state's words there a step stronger (theme.css,
// `data-on-frame`).
describe('the drawn frame', () => {
  const [W, H, STEP] = [1440, 900, 12];
  const share = (theme: Theme, name: string) => Number.parseFloat(SHEETS[theme][name] as string) / 100;
  const grain = (theme: Theme) =>
    Number(/0 0 0 0 ([.\d]+)'/u.exec(SHEETS[theme]['frame-grain'] as string)?.[1] ?? Number.NaN);
  /** The light of every colour a project can have, and the stone's own. */
  const glows = (theme: Theme) => [
    ...IDENTITY_COLORS.map(({ value }) => frameGlow(value)?.[theme] as string),
    SHEETS[theme]['frame-glow-none'] as string,
  ];
  /** A colour of a theme with a share of its own (`rgb(r g b / n%)`): the colour and the share. */
  function translucent(theme: Theme, name: string): [Rgb, number] {
    const m = /^rgb\((\d+) (\d+) (\d+) \/ ([0-9.]+)%\)$/u.exec(SHEETS[theme][name] as string);
    if (!m) throw new Error(`--${name} (${theme}) is no colour with a share`);
    return [[Number(m[1]), Number(m[2]), Number(m[3])], Number(m[4]) / 100];
  }
  /** The drawing's tone at a point, as `--frame-drawing` composes it over the frame's tone. */
  function at(theme: Theme, glow: Rgb, x: number, y: number): Rgb {
    const [peak, mid] = [share(theme, 'frame-glow-peak'), share(theme, 'frame-glow-mid')];
    const wash = share(theme, 'frame-glow-wash') * (1 - y / H);
    const d = Math.hypot(x / (0.95 * W), y / (1.2 * H));
    const glowAt = d <= 0.35 ? peak + ((mid - peak) * d) / 0.35 : d >= 1 ? 0 : mid * (1 - (d - 0.35) / 0.65);
    const [counter, most] = translucent(theme, 'frame-counter');
    const c = Math.hypot((W - x) / (0.7 * W), (H - y) / (0.8 * H));
    const counterAt = c >= 1 ? 0 : most * (1 - c);
    return mix(mix(mix(rgb(TOKENS[theme].frame), glow, wash), counter, counterAt), glow, glowAt);
  }
  /** The sheen of the light over every pane at a height: from the window's top, gone at 35 %. */
  function sheen(theme: Theme, tone: Rgb, y: number): Rgb {
    const [white, most] = translucent(theme, 'pane-sheen');
    return mix(tone, white, most * Math.max(0, 1 - y / (0.35 * H)));
  }
  /** An island's frost at a point: the drawing under the veil of the ground, the sheen over both. */
  function pane(theme: Theme, glow: Rgb, x: number, y: number): Rgb {
    return sheen(theme, mix(at(theme, glow, x, y), rgb(TOKENS[theme].ground), share(theme, 'pane-cover')), y);
  }
  /** The side bar's pane at a point: the veil of its own tone over the drawing, the sheen over both. */
  function sidePane(theme: Theme, glow: Rgb, x: number, y: number): Rgb {
    const [tone, cover] = translucent(theme, 'side-pane');
    return sheen(theme, mix(at(theme, glow, x, y), tone, cover), y);
  }
  /**
   * Where the drawing is looked at, and what stands there: the frame itself, or a pane on it, which
   * lets through as much of the drawing's grain as of the rest of it.
   */
  interface Region {
    readonly x: readonly [number, number];
    readonly y: readonly [number, number];
    readonly step: number;
    readonly on?: (theme: Theme, glow: Rgb, x: number, y: number) => Rgb;
    readonly through?: (theme: Theme) => number;
  }
  const WINDOW: Region = { x: [0, W], y: [0, H], step: STEP };
  const sideThrough = (theme: Theme) => 1 - translucent(theme, 'side-pane')[1];
  /** Where rows stand: the side bar's on its pane, 8 px in from its edges; the tabs on the frame. */
  const ROWS: Readonly<Record<'side' | 'tabs', Region>> = {
    side: { x: [16, 240], y: [52, H - 16], step: 4, on: sidePane, through: sideThrough },
    tabs: { x: [256, W], y: [6, 38], step: 4 },
  };
  /** The side bar's list of chats, under its rows to go to: where a state's words stand in a row. */
  const LIST: Region = { x: [16, 240], y: [200, H - 16], step: 4, on: sidePane, through: sideThrough };
  /**
   * Where an island's words stand: anywhere in the islands' row (with the side bar folded, from 8 px
   * in), within the 16 px a pane keeps round its words from its sides and the 12 over its head's.
   */
  const ISLANDS: Region = {
    x: [24, W - 24],
    y: [56, H - 20],
    step: STEP,
    on: pane,
    through: (theme) => 1 - share(theme, 'pane-cover'),
  };
  /** What `extremes` found already, by region, theme and light: the tests ask again and again. */
  const found = new Map<Region, Map<string, { lightest: Rgb; darkest: Rgb }>>();
  /** The lightest and the darkest spot of a region, each with the grain at its peak. */
  function extremes(theme: Theme, glow: Rgb, region: Region = WINDOW): { lightest: Rgb; darkest: Rgb } {
    const known = found.get(region) ?? new Map<string, { lightest: Rgb; darkest: Rgb }>();
    found.set(region, known);
    const key = `${theme} ${glow.join()}`;
    const hit = known.get(key);
    if (hit) return hit;
    const tone = region.on ?? at;
    let lightest = tone(theme, glow, region.x[0], region.y[0]);
    let darkest = lightest;
    for (let y = region.y[0]; y <= region.y[1]; y += region.step)
      for (let x = region.x[0]; x <= region.x[1]; x += region.step) {
        const here = tone(theme, glow, x, y);
        if (luminance(here) > luminance(lightest)) lightest = here;
        if (luminance(here) < luminance(darkest)) darkest = here;
      }
    const g = (grain(theme) / 3) * (region.through?.(theme) ?? 1);
    const out = { lightest: mix(lightest, [255, 255, 255], g), darkest: mix(darkest, [0, 0, 0], g) };
    known.set(key, out);
    return out;
  }
  /** A glass token of a theme, as a colour `over` composes (`var(--name)` resolved in the theme). */
  const glassToken = (theme: Theme, name: string): string => {
    const value = SHEETS[theme][name] as string;
    const named = /^var\(--([a-z-]+)\)$/u.exec(value)?.[1];
    if (!named) return value;
    const t = TOKENS[theme];
    return named in t ? t[named as keyof Tokens] : glassToken(theme, named);
  };
  /** A veil of a theme over a ground, or the ground where it is transparent. */
  const veil = (theme: Theme, name: string, ground: Rgb): Rgb => {
    const token = glassToken(theme, name);
    return token === 'transparent' ? ground : over(token, ground);
  };
  /**
   * A row at a spot: at rest, under the pointer, chosen (its plate) and pressed (under the pointer
   * with the press's step over it, theme.css `row-press` and Tab.svelte).
   */
  function rowStates(theme: Theme, spot: Rgb): Record<'rest' | 'hover' | 'chosen' | 'pressed', Rgb> {
    const chosen = over(glassToken(theme, 'chosen-frame'), spot);
    const hover = over(glassToken(theme, 'hover-frame-glass'), spot);
    return { rest: spot, hover, chosen, pressed: veil(theme, 'press-veil', hover) };
  }

  it('is drawn as measured here: the light from the top left over the counter-light, its wash, the grain over all', () => {
    expect(DERIVED['frame-drawing']).toMatch(
      /^var\(--frame-grain\),\s*radial-gradient\(\s*95% 120% at 0% 0%,\s*color-mix\(in srgb, var\(--frame-glow\) var\(--frame-glow-peak\), transparent\),\s*color-mix\(in srgb, var\(--frame-glow\) var\(--frame-glow-mid\), transparent\) 35%,\s*transparent\s*\),\s*radial-gradient\(70% 80% at 100% 100%, var\(--frame-counter\), transparent\),\s*linear-gradient\(color-mix\(in srgb, var\(--frame-glow\) var\(--frame-glow-wash\), transparent\), transparent\)$/u,
    );
    // A pane: the sheen over the veil of the ground over the drawing; the grain's layer under soft light.
    expect(DERIVED['pane-paint']).toMatch(
      /^linear-gradient\(180deg, var\(--pane-sheen\), transparent 35%\),\s*linear-gradient\(var\(--pane-veil\), var\(--pane-veil\)\),\s*var\(--frame-drawing\)$/u,
    );
    expect(DERIVED['pane-veil']).toBe('color-mix(in srgb, var(--ground) var(--pane-cover), transparent)');
    expect(DERIVED['pane-blend']).toBe('normal, normal, soft-light, normal, normal, normal');
    for (const theme of DRAWN_THEMES) {
      // A third of the way out the light is near two thirds of its peak.
      const reach = share(theme, 'frame-glow-mid') / share(theme, 'frame-glow-peak');
      expect(reach, theme).toBeGreaterThanOrEqual(0.6);
      expect(reach, theme).toBeLessThanOrEqual(0.65);
      expect(grain(theme)).toBeGreaterThan(0);
      expect(grain(theme)).toBeLessThanOrEqual(0.1);
      expect(SHEETS[theme]['frame-glow']).toBe(`var(--project-${theme}, var(--frame-glow-none))`);
      // Every light, a project's and the stone's own, at the theme's one lightness, its chroma capped.
      const { lightness, chroma } = FRAME_LIGHT[theme];
      for (const glow of glows(theme)) {
        const [l, c] = toOklch(rgb(glow));
        expect(l, `${glow} (${theme})`).toBeCloseTo(lightness, 2);
        expect(c, `${glow} (${theme})`).toBeLessThanOrEqual(chroma + 0.004);
      }
      // The panes let the light through, the side bar's thinner; what floats over them is frost of
      // the card's tone at least as dense, with its sheen and a deeper shadow.
      expect(share(theme, 'pane-cover'), theme).toBeLessThan(1);
      expect(translucent(theme, 'side-pane')[1], theme).toBeLessThan(share(theme, 'pane-cover'));
      expect(share(theme, 'frost-cover'), theme).toBeGreaterThanOrEqual(share(theme, 'pane-cover'));
    }
  });

  // A well that moves with what scrolls (a command's output in the chat) paints no picture fixed to
  // the window, which would be painted again for every frame of a scroll: its veil over the pane's
  // frost makes the well's own tone over the drawing, to a level, as much of the drawing showing
  // through; where the pane's sheen shows through it too (the top third of the window), a few levels
  // lighter.
  it('lays a well that scrolls over the pane in the tone of a well drawn on the frame', () => {
    for (const theme of DRAWN_THEMES) {
      const side = rgb(TOKENS[theme].side);
      const [, veil] = translucent(theme, 'well-on-pane');
      const through = (1 - share(theme, 'well-cover')) / (1 - share(theme, 'pane-cover'));
      expect(veil, theme).toBeCloseTo(1 - through, 3);
      for (const glow of glows(theme))
        for (let y = 0; y <= H; y += 60)
          for (let x = 0; x <= W; x += 120) {
            const drawn = mix(at(theme, rgb(glow), x, y), side, share(theme, 'well-cover'));
            const laid = over(SHEETS[theme]['well-on-pane'] as string, pane(theme, rgb(glow), x, y));
            const off = Math.max(
              ...[0, 1, 2].map((i) => Math.abs((laid[i] as number) - (drawn[i] as number))),
            );
            expect(off, `${theme}, light ${glow}, at ${x}, ${y}`).toBeLessThanOrEqual(y >= 0.35 * H ? 1 : 5);
          }
    }
  });

  // The frame's own words are the title row's (its tabs; the corner holds the side bar's button and
  // the system's); the side bar's stand on its pane.
  it('keeps its words 7:1 and its quiet words 4.5:1 on their worst spot, for every project’s colour', () => {
    for (const theme of DRAWN_THEMES) {
      const t = TOKENS[theme];
      for (const glow of glows(theme)) {
        for (const [where, region] of Object.entries(ROWS)) {
          const { lightest, darkest } = extremes(theme, rgb(glow), region);
          // Dusk's words are light: the lighter spot is the worse; Fog's the darker.
          const worst = theme === 'dark' ? lightest : darkest;
          expectReadable(t.fg, { [where]: worst }, 7, `rows (${theme}, glow ${glow})`);
          expectReadable(t['fg-muted'], { [where]: worst }, 4.5, `quiet words (${theme}, glow ${glow})`);
          // The side bar's pane is thinner over the glow than the title row: its faintest words (a
          // group's name, an empty list) read there at rest.
          if (where === 'side')
            expectReadable(t['fg-faint'], { [where]: worst }, 4.5, `faintest words (${theme}, glow ${glow})`);
        }
      }
    }
  });

  // An island's words stand on its frost wherever it is lit: at rest, under the pointer, on a card
  // and on the plate of what one is on, where the light under it lifts a state's or a change's words
  // to their frame's, a step lighter (theme.css); the tones of the text are their own there too, and
  // a row says in the secondary there what it says faint at rest.
  it('keeps the words of an island 7:1 and its quietest 4.5:1 on its worst spot, for every project’s colour', () => {
    const sheet = readFileSync(
      new URL('../../../../packages/design-system/src/styles/theme.css', import.meta.url),
      'utf8',
    );
    const lifted =
      /:root\[data-glass\] \[data-island\] :is\(\.row-chosen, \.band-chosen\) \{([^}]*)\}/u.exec(
        sheet,
      )?.[1] ?? '';
    /** What a word is drawn in on the chosen plate: the token it is lifted to there, or its own. */
    const onPlate: Record<string, string> = {};
    for (const [, name, to] of lifted.matchAll(/--([a-z-]+): var\(--([a-z-]+)\);/gu))
      onPlate[name as string] = to as string;
    // Three tones, the same wherever they stand: no surface draws one in another.
    for (const name of ['fg', 'fg-muted', 'fg-faint']) expect(onPlate[name], name).toBeUndefined();
    expect(sheet).not.toMatch(/--fg-(?:faint|muted|nav):\s*var\(/u);
    const STATES = [
      'attention-text',
      'ok-text',
      'error-text',
      'info-text',
      'change-mod',
      'change-add',
      'change-del',
    ] as const;
    for (const theme of DRAWN_THEMES) {
      const t = TOKENS[theme];
      const plate = (name: string) => {
        const to = onPlate[name];
        return to === undefined
          ? (t[name as keyof Tokens] as string)
          : ((SHEETS[theme][to] ?? t[to as keyof Tokens]) as string);
      };
      for (const glow of glows(theme)) {
        const { lightest, darkest } = extremes(theme, rgb(glow), ISLANDS);
        const spot = theme === 'dark' ? lightest : darkest;
        const on = {
          rest: spot,
          hover: over(glassToken(theme, 'hover-row'), spot),
          card: over(glassToken(theme, 'card-veil'), spot),
        };
        const chosen = { chosen: over(glassToken(theme, 'chosen-fill'), spot) };
        const what = `(${theme}, glow ${glow})`;
        expectReadable(t.fg, { ...on, ...chosen }, 7, `words ${what}`);
        for (const name of ['fg-muted', 'fg-faint', ...STATES] as const)
          expectReadable(t[name], on, 4.5, `${name} ${what}`);
        for (const name of ['fg-muted', ...STATES] as const)
          expectReadable(plate(name), chosen, 4.5, `${name} on the plate ${what}`);
      }
    }
  });

  // Where its rows stand (the side bar's on its pane, the tabs on the frame): one under the pointer
  // is a veil (of the light in Dusk, of the ink in Fog, darker) one even step from rest wherever it
  // stands; the one chosen a plate lighter than what it stands on (the chosen segment's), a clear step
  // over that; one pressed a step deeper than under the pointer (darker), never back past rest, and
  // told from the chosen plate. Their words read on the worst spot of their region: the
  // text's own in every state, the quiet ones (the secondary tone: the frame's glow takes 4.5:1 from
  // the faintest) under the pointer and pressed; the states are told apart wherever they stand.
  it('keeps its rows apart and their words 4.5:1 under the pointer, chosen and pressed, for every glow', () => {
    for (const theme of DRAWN_THEMES) {
      const t = TOKENS[theme];
      for (const [where, region] of Object.entries(ROWS) as [keyof typeof ROWS, Region][])
        for (const glow of glows(theme)) {
          const { lightest, darkest } = extremes(theme, rgb(glow), region);
          const worst = rowStates(theme, theme === 'dark' ? lightest : darkest);
          const what = `${where} (${theme}, glow ${glow})`;
          expectReadable(t.fg, worst, 4.5, `words ${what}`);
          expectReadable(
            t['fg-muted'],
            { hover: worst.hover, pressed: worst.pressed },
            4.5,
            `quiet words ${what}`,
          );
          for (const spot of [lightest, darkest]) {
            const rows = rowStates(theme, spot);
            // One step under the pointer, lighter in Dusk, darker in Fog.
            expect(contrast(rows.hover, rows.rest), `hover ${what}`).toBeGreaterThanOrEqual(1.12);
            expect(contrast(rows.hover, rows.rest), `hover ${what}`).toBeLessThan(1.3);
            expect(luminance(rows.hover) > luminance(rows.rest), `hover ${what}`).toBe(theme === 'dark');
            // Chosen: lighter than the frame, a clear step over a row under the pointer.
            expect(luminance(rows.chosen), `chosen ${what}`).toBeGreaterThan(luminance(rows.rest));
            expect(contrast(rows.chosen, rows.hover), `chosen ${what}`).toBeGreaterThanOrEqual(1.2);
            // Pressed: a calm step deeper than under the pointer, never back past rest; told from
            // the chosen plate, which stays lighter.
            expect(luminance(rows.pressed), `pressed ${what}`).toBeLessThan(luminance(rows.hover));
            if (theme === 'dark')
              expect(luminance(rows.pressed), `pressed ${what}`).toBeGreaterThan(luminance(rows.rest));
            expect(contrast(rows.hover, rows.pressed), `pressed ${what}`).toBeGreaterThanOrEqual(1.025);
            expect(contrast(rows.hover, rows.pressed), `pressed ${what}`).toBeLessThan(1.15);
            expect(luminance(rows.pressed), `pressed ${what}`).toBeLessThan(luminance(rows.chosen));
            expect(contrast(rows.chosen, rows.pressed), `pressed ${what}`).toBeGreaterThanOrEqual(1.05);
          }
        }
    }
  });

  // A glass button pressed stands as under the pointer a step deeper (theme.css): the press's shade
  // over a plate's hover veil, over a ghost's plate (and in Fog its faint shade, `--hover-shade`), on
  // every spot of an island, never back past what it stands on, its words reading there.
  it('presses a glass button a step deeper than under the pointer, its words 4.5:1, for every glow', () => {
    for (const theme of DRAWN_THEMES) {
      const t = TOKENS[theme];
      const veil = (name: string, ground: Rgb): Rgb => {
        const token = glassToken(theme, name);
        return token === 'transparent' ? ground : over(token, ground);
      };
      for (const glow of glows(theme)) {
        const { lightest, darkest } = extremes(theme, rgb(glow), ISLANDS);
        for (const spot of [lightest, darkest]) {
          const plate = veil('plate', spot);
          const ghost = veil('hover-shade', plate);
          const what = `(${theme}, glow ${glow})`;
          for (const [kind, hover] of [
            ['plate', over(t.hover, plate)],
            ['ghost', ghost],
          ] as const) {
            const pressed = veil('press-veil', hover);
            expect(luminance(pressed), `a ${kind} pressed ${what}`).toBeLessThan(luminance(hover));
            if (theme === 'dark')
              expect(luminance(pressed), `a ${kind} pressed ${what}`).toBeGreaterThan(luminance(spot));
            expect(contrast(hover, pressed), `a ${kind} pressed ${what}`).toBeGreaterThanOrEqual(1.025);
            expectReadable(t.fg, { pressed }, 4.5, `words on a ${kind} pressed ${what}`);
          }
        }
      }
    }
  });

  // The frame says how things stand in a state's words (the side bar, a project that is missing): on
  // the frame and the side bar's pane they are its frame's (theme.css, `data-on-frame`), of the
  // state's own hue.
  it('keeps a state’s words 4.5:1 on its worst spot, at rest and under the pointer, for every glow', () => {
    const STATES = ['ok', 'error', 'info'] as const;
    const sheet = readFileSync(
      new URL('../../../../packages/design-system/src/styles/theme.css', import.meta.url),
      'utf8',
    );
    const onFrame = /:root\[data-glass\] \[data-on-frame\] \{([^}]*)\}/u.exec(sheet)?.[1] ?? '';
    for (const state of STATES) expect(onFrame).toContain(`--${state}-text: var(--${state}-text-frame);`);
    for (const theme of DRAWN_THEMES) {
      const t = TOKENS[theme];
      const words = [
        ...STATES.map((state) => SHEETS[theme][`${state}-text-frame`] as string),
        t['attention-text'],
      ];
      // The letter M lifted on a chosen plate in a pane (theme.css) as a state's words are.
      const lifts = [
        ...STATES.map((state) => [`${state}-text`, `${state}-text-frame`] as const),
        ['change-mod', 'change-mod-frame'] as const,
      ];
      for (const [name, lifted] of lifts) {
        const [own, framed] = [t[name], SHEETS[theme][lifted] as string];
        // The state's own hue, never darker in Dusk; in Fog, where the glow only lightens, the same.
        expect(Math.abs(toOklch(rgb(framed))[2] - toOklch(rgb(own))[2]), `${name} (${theme})`).toBeLessThan(
          3,
        );
        if (theme === 'light') expect(framed, name).toBe(own);
        else expect(luminance(rgb(framed)), name).toBeGreaterThanOrEqual(luminance(rgb(own)));
      }
      for (const glow of glows(theme)) {
        for (const region of Object.values(ROWS)) {
          const { lightest, darkest } = extremes(theme, rgb(glow), region);
          for (const color of words)
            expectReadable(color, { lightest, darkest }, 4.5, `${color} (${theme}, glow ${glow})`);
        }
        // Under the pointer a state is said in words by one row of the side bar: a project of its
        // list that is missing, in red.
        const rows = extremes(theme, rgb(glow), LIST);
        const lit = {
          lightest: rowStates(theme, rows.lightest).hover,
          darkest: rowStates(theme, rows.darkest).hover,
        };
        const red = SHEETS[theme]['error-text-frame'] as string;
        expectReadable(red, lit, 4.5, `${red} under the pointer (${theme}, glow ${glow})`);
      }
    }
  });

  // An island's frost is the drawing under a veil: at every point it stands a step off the frame
  // round it, darker in Dusk, lighter in Fog, a step less under the sheen of the light along the
  // panes' top, where their lit rim marks their edge; the side bar's thinner pane a step less still,
  // told by its rim and shadow too.
  it('stays a step apart from its panes everywhere', () => {
    const SHEEN = 0.35 * H;
    for (const theme of DRAWN_THEMES) {
      for (const glow of glows(theme)) {
        const light = rgb(glow);
        let [island, lit, side] = [
          Number.POSITIVE_INFINITY,
          Number.POSITIVE_INFINITY,
          Number.POSITIVE_INFINITY,
        ];
        let across = 0;
        for (let y = 44; y <= H - 8; y += 2 * STEP)
          for (let x = 8; x <= W - 8; x += 2 * STEP) {
            const frame = at(theme, light, x, y);
            const own = pane(theme, light, x, y);
            // The panes are darker than the frame in Dusk, lighter in Fog.
            if (luminance(own) < luminance(frame) !== (theme === 'dark')) across++;
            if (y < SHEEN) lit = Math.min(lit, contrast(frame, own));
            else island = Math.min(island, contrast(frame, own));
            // The side bar's pane stands in its own column, 8 px in from the window's left.
            if (x > 248) continue;
            const thin = sidePane(theme, light, x, y);
            if (luminance(thin) < luminance(frame) !== (theme === 'dark')) across++;
            side = Math.min(side, contrast(frame, thin));
          }
        expect(across, `panes on the wrong side of the frame (${theme}, glow ${glow})`).toBe(0);
        expect(island, `islands (${theme}, glow ${glow})`).toBeGreaterThanOrEqual(1.1);
        expect(lit, `islands under the sheen (${theme}, glow ${glow})`).toBeGreaterThanOrEqual(1.08);
        expect(side, `the side bar (${theme}, glow ${glow})`).toBeGreaterThanOrEqual(1.05);
      }
    }
  });

  // A menu's and a popover's plate (theme.css `frost-pop`) lets about half of what is under it
  // through, blurred to its colour, through `--pop-filter`, whose steps each clamp to 0 and 1 as the
  // engine's do. The blur keeps the colour of an area as wide as itself, so the worst is a plain one:
  // paper, black, a lane of the graph as wide as the plate, the frame's brightest and darkest spot.
  describe('under a popup', () => {
    /** `--pop-filter` of a theme on a colour, the blur aside: each step clamped, as Chromium does. */
    function filtered(theme: Theme, color: Rgb): Rgb {
      let c = color.map((v) => v / 255) as [number, number, number];
      const clamp = (v: number) => Math.min(1, Math.max(0, v));
      for (const [, name, arg] of (SHEETS[theme]['pop-filter'] as string).matchAll(
        /([a-z-]+)\(([^)]*)\)/gu,
      )) {
        const n = Number.parseFloat(arg as string);
        const [r, g, b] = c;
        if (name === 'blur') continue;
        else if (name === 'brightness') c = [r * n, g * n, b * n];
        else if (name === 'invert') c = [r + n * (1 - 2 * r), g + n * (1 - 2 * g), b + n * (1 - 2 * b)];
        else if (name === 'saturate')
          c = [
            (0.213 + 0.787 * n) * r + (0.715 - 0.715 * n) * g + (0.072 - 0.072 * n) * b,
            (0.213 - 0.213 * n) * r + (0.715 + 0.285 * n) * g + (0.072 - 0.072 * n) * b,
            (0.213 - 0.213 * n) * r + (0.715 - 0.715 * n) * g + (0.072 + 0.928 * n) * b,
          ];
        else throw new Error(`--pop-filter (${theme}): no model of ${name as string}()`);
        c = c.map(clamp) as [number, number, number];
      }
      return c.map((v) => v * 255) as unknown as Rgb;
    }
    /**
     * The plate over a colour: the card's tone at `--pop-cover` over what shows, the frame's grain
     * over that (a noise of every colour about mid grey at its share, drawn as it is, not under soft
     * light as the frame's) and a third of its share further toward the words' side, the card's tone
     * at `--pop-veil` over all.
     */
    function plate(theme: Theme, under: Rgb): Rgb {
      const card = rgb(TOKENS[theme].card);
      const veil = share(theme, 'pop-veil');
      const toWords: Rgb = theme === 'dark' ? [255, 255, 255] : [0, 0, 0];
      const covered = mix(filtered(theme, under), card, share(theme, 'pop-cover'));
      const grained = mix(mix(covered, [128, 128, 128], grain(theme)), toWords, grain(theme) / 3);
      return mix(grained, card, veil);
    }
    /** What a popup can stand over: paper, black, every lane, the frame's extremes for every glow. */
    const unders = (theme: Theme): Record<string, Rgb> => ({
      paper: [255, 255, 255],
      black: [0, 0, 0],
      ...Object.fromEntries(LANES[theme].map((lane, n) => [`lane ${n}`, rgb(lane)])),
      ...Object.fromEntries(
        glows(theme).flatMap((glow) => {
          const { lightest, darkest } = extremes(theme, rgb(glow));
          return [
            [`the frame's lightest (glow ${glow})`, lightest],
            [`the frame's darkest (glow ${glow})`, darkest],
          ];
        }),
      ),
    });

    it('shows about half of what is under it', () => {
      for (const theme of DRAWN_THEMES) {
        const card = 1 - (1 - share(theme, 'pop-cover')) * (1 - share(theme, 'pop-veil'));
        expect(card, theme).toBeGreaterThanOrEqual(0.4);
        expect(card, theme).toBeLessThanOrEqual(0.6);
      }
    });

    // Its words and what it says quietly (in the secondary tone, as the frost has it) hold over
    // anything, on a menu's card too, a veil of the light over the plate. The faintest tone, which a
    // few popups still use for what matters least, holds over the frame's light; over the graph as
    // drawn the menu of a commit reads it from the screen (scripts/ui/popovers.mjs `frost-reads`).
    it('keeps its words 7:1 and every quieter word 4.5:1 over anything, its card’s too', () => {
      for (const theme of DRAWN_THEMES) {
        const t = TOKENS[theme];
        for (const [name, under] of Object.entries(unders(theme))) {
          const bare = { [name]: plate(theme, under) };
          const card = {
            [`${name}, its card`]: over(SHEETS[theme]['pop-inner'] as string, plate(theme, under)),
          };
          expectReadable(t.fg, bare, 7, `a popup's words (${theme})`);
          for (const tone of ['fg-muted', 'attention-text'] as const)
            expectReadable(t[tone], bare, 4.5, `a popup's ${tone} (${theme})`);
          for (const tone of ['fg', 'fg-muted', 'attention-text'] as const)
            expectReadable(t[tone], card, 4.5, `a popup's card's ${tone} (${theme})`);
          if (name.startsWith("the frame's"))
            expectReadable(t['fg-faint'], bare, 4.5, `a popup's faintest words (${theme})`);
        }
      }
    });

    // What holds its words back is a cap (Dusk) or a floor (Fog) that the frame's light stays inside.
    it('lets the frame’s light through: over its lit corner it is a step off where the frame is plain', () => {
      /** How far apart two colours are seen, in OKLab. */
      const apart = (a: Rgb, b: Rgb) => {
        const [[l1, c1, h1], [l2, c2, h2]] = [toOklch(a), toOklch(b)];
        const lab = (c: number, h: number) => [
          c * Math.cos((h * Math.PI) / 180),
          c * Math.sin((h * Math.PI) / 180),
        ];
        const [[a1, b1], [a2, b2]] = [lab(c1, h1), lab(c2, h2)] as [[number, number], [number, number]];
        return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
      };
      for (const theme of DRAWN_THEMES)
        for (const glow of glows(theme)) {
          const { lightest, darkest } = extremes(theme, rgb(glow));
          // At least a quarter of the step the frame itself makes from its lit corner to its plain part.
          const step = apart(plate(theme, lightest), plate(theme, darkest)) / apart(lightest, darkest);
          expect(step, `${theme}, glow ${glow}`).toBeGreaterThanOrEqual(0.25);
        }
    });
  });
});

describe('the terminal', () => {
  it('takes the side surface, the text colour and the sixteen', () => {
    for (const theme of DRAWN_THEMES) {
      const t = terminalTheme(theme);
      expect(t.background).toBe(TOKENS[theme].side);
      expect(t.foreground).toBe(TOKENS[theme].fg);
      expect(t.cursor).toBe(TOKENS[theme].fg);
      expect(t.cursorAccent).toBe(TOKENS[theme].side);
      expect([t.black, t.red, t.green, t.yellow, t.blue, t.magenta, t.cyan, t.white]).toEqual(
        ANSI[theme].slice(0, 8),
      );
      expect([t.brightBlack, t.brightWhite]).toEqual([ANSI[theme][8], ANSI[theme][15]]);
      // Its selection and thumb are the tokens', as xterm.js spells them.
      expect(t.selectionBackground).toBe(xtermColor(TOKENS[theme]['terminal-selection']));
      expect(t.scrollbarSliderBackground).toBe(xtermColor(TOKENS[theme].thumb));
      expect(xtermColor('rgb(255 255 255 / 20%)')).toBe('rgba(255, 255, 255, 0.2)');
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
