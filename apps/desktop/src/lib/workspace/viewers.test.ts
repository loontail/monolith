import { describe, expect, it } from 'vitest';
import { contrast, parseHex, TOKENS, type Rgb } from '@monolith/design-system/palette';
import { DRAWN_THEMES, type Theme } from '@monolith/design-system/theme';
import { ansiInk, ansiLine, ansiStart, color256 } from './ansi';
import { asciiOf, hex, inspect, keepPage, offsetWidth, pageOf, PAGE_BYTES, rowOf, utf8At } from './hex';
import { handle } from './json.worker';
import {
  childrenOf,
  EXPAND_CAP,
  expandAll,
  FILTER_CAP,
  filterTree,
  lineColumn,
  parseJson,
  pathId,
  stripJsonc,
  summarize,
  type JsonPath,
  type TreeView,
} from './jsonTree';
import { columnWidths } from './table';

describe('hex view', () => {
  it('rows of 16 bytes with offsets and ASCII', () => {
    const page = new Uint8Array(40).map((_, i) => (i === 5 ? 0x41 : i));
    expect(rowOf(page, 0, 0, 40)?.bytes).toHaveLength(16);
    expect(rowOf(page, 0, 2, 40)?.bytes).toHaveLength(8);
    expect(rowOf(page, 0, 3, 40)).toBeNull();
    expect(hex(255, 2)).toBe('FF');
    expect(offsetWidth(10)).toBe(8);
    expect(offsetWidth(2 ** 40)).toBe(10);
    expect(asciiOf(0x41)).toBe('A');
    expect(asciiOf(0x0a)).toBe('.');
    expect(asciiOf(0x7f)).toBe('.');
    expect(pageOf(PAGE_BYTES + 1)).toBe(1);
  });

  it('keeps each page read once, newest last, and lets the oldest go', () => {
    const order: number[] = [];
    expect([0, 1, 2].flatMap((n) => keepPage(order, n, 3))).toEqual([]);
    // Page 0 read again (a new version of the file) is the newest now, not there twice.
    expect(keepPage(order, 0, 3)).toEqual([]);
    expect(order).toEqual([1, 2, 0]);
    expect(keepPage(order, 3, 3)).toEqual([1]);
    expect(order).toEqual([2, 0, 3]);
    // A page that is read over and over is never the one that goes.
    for (let i = 0; i < 100; i++) expect(keepPage(order, 0, 3)).toEqual([]);
    expect(order).toEqual([2, 3, 0]);
  });

  it('the inspector reads integers, floats and UTF-8 in both orders', () => {
    const bytes = new Uint8Array([0x01, 0x02, 0x00, 0x00, 0x00, 0x00, 0xf0, 0x3f]);
    const le = Object.fromEntries(inspect(bytes, true).map((r) => [r.label, r.value]));
    expect(le.uint8).toBe('1');
    expect(le.uint16).toBe('513');
    expect(le.uint32).toBe('513');
    expect(le.binary).toBe('00000001');
    const be = Object.fromEntries(inspect(bytes, false).map((r) => [r.label, r.value]));
    expect(be.uint16).toBe('258');
    expect(
      Object.fromEntries(
        inspect(new Uint8Array([0, 0, 0, 0, 0, 0, 0xf0, 0x3f]), true).map((r) => [r.label, r.value]),
      ).float64,
    ).toBe('1');
    expect(utf8At(new TextEncoder().encode('é'))).toBe('é U+00E9');
    // A bidi control shows only by its number.
    expect(utf8At(new TextEncoder().encode('‮'))).toBe('U+202E');
    expect(utf8At(new Uint8Array([0xff]))).toBeNull();
    expect(inspect(new Uint8Array([7]), true).map((r) => r.label)).toEqual([
      'binary',
      'uint8',
      'int8',
      'utf-8',
    ]);
  });
});

describe('ANSI colours in the line viewer', () => {
  it('turns SGR into runs and drops every other sequence', () => {
    const runs = ansiLine('\u001b[1;31mERROR\u001b[0m done \u001b]0;title\u0007\u001b[2Kok');
    expect(runs.map((r) => r.text).join('')).toBe('ERROR done ok');
    expect(runs[0]).toMatchObject({ text: 'ERROR', bold: true, fg: 1 });
    expect(runs[1]).toMatchObject({ bold: false, fg: null });
    expect(ansiLine('\u001b[38;5;196mred\u001b[38;2;1;2;3mrgb')[1]?.fg).toEqual([1, 2, 3]);
    expect(color256(196)).toEqual([255, 0, 0]);
    expect(color256(244)).toEqual([128, 128, 128]);
    expect(color256(9)).toBe(9);
    expect(color256(256)).toBeNull();
  });

  it('keeps the style across lines and shows controls as tokens', () => {
    const style = ansiStart();
    ansiLine('\u001b[32mgreen', style);
    expect(ansiLine('still', style)[0]?.fg).toBe(2);
    const shown = ansiLine('a‮b\u0007c')
      .map((r) => r.text)
      .join('');
    expect(shown).toBe('a⟨U+202E⟩b⟨U+0007⟩c');
    // A progress bar keeps what was written last.
    expect(
      ansiLine('10%\r50%\r100%')
        .map((r) => r.text)
        .join(''),
    ).toBe('100%');
  });
});

describe('ANSI colours in a theme', () => {
  const ink = (theme: Theme, sgr: string) => {
    const run = ansiLine(`\u001b[${sgr}mx`)[0];
    if (!run) throw new Error('no run');
    return ansiInk(run, theme);
  };
  const rgb = (hex: string | null) => parseHex(hex ?? '') as Rgb;

  it('the 16 colours are tokens, so they follow the theme', () => {
    expect(ink('dark', '33')).toEqual({ color: 'var(--ansi-3)', background: null });
    expect(ink('light', '93')).toEqual({ color: 'var(--ansi-11)', background: null });
    expect(ink('dark', '0')).toEqual({ color: null, background: null });
    expect(ink('dark', '2')).toEqual({ color: 'var(--fg-faint)', background: null });
  });

  it('every other text colour is readable on every ground of its theme', () => {
    for (const theme of DRAWN_THEMES) {
      const grounds = [TOKENS[theme].ground, TOKENS[theme].side, TOKENS[theme].card].map(rgb);
      // Black on Dusk, navy, a pale yellow, white, and the same dimmed.
      for (const sgr of [
        '30',
        '38;5;17',
        '38;5;230',
        '38;2;255;255;255',
        '38;2;0;0;0',
        '2;31',
        '2;38;5;17',
      ]) {
        const { color } = ink(theme, sgr);
        if (color?.startsWith('var(')) continue;
        for (const ground of grounds)
          expect(contrast(rgb(color), ground), `${sgr} in ${theme}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('text on a colour of its own reads on that colour', () => {
    for (const theme of DRAWN_THEMES) {
      // The program's yellow and white grounds with default text, and red on red.
      for (const [sgr, back] of [
        ['48;2;255;255;0', '#ffff00'],
        ['48;2;255;255;255', '#ffffff'],
        ['38;2;250;0;0;48;2;255;0;0', '#ff0000'],
        ['48;2;0;0;0', '#000000'],
      ] as const) {
        const drawn = ink(theme, sgr);
        expect(drawn.background).toBe(back);
        expect(contrast(rgb(drawn.color), rgb(back)), `${sgr} in ${theme}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(ink(theme, '41').background).toBe('var(--ansi-1)');
    }
  });
});

describe('JSON tree', () => {
  it('parses JSONC without comments and trailing commas, strings untouched', () => {
    const text =
      '{\n  // a comment\n  "a": "x // not a comment",\n  "b": [1, 2,],\n  /* block */ "c": {"d": null,},\n}';
    const stripped = stripJsonc(text);
    expect(stripped.split('\n')).toHaveLength(text.split('\n').length);
    expect(JSON.parse(stripped)).toEqual({ a: 'x // not a comment', b: [1, 2], c: { d: null } });
  });

  it('names the line and column of an error', () => {
    const r = parseJson('{\n  "a": 1,\n  "b": ,\n}', false).result;
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.line).toBe(3);
    expect(lineColumn('ab\ncd', 4)).toEqual({ line: 2, column: 2 });
  });

  it('gives children a page at a time from the worker state', () => {
    const state = { root: undefined as unknown };
    const parsed = handle(state, {
      id: 1,
      op: 'parse',
      text: JSON.stringify({ list: Array.from({ length: 450 }, (_, i) => i), s: 'x'.repeat(300) }),
      jsonc: false,
    });
    expect(parsed).toMatchObject({ op: 'parse', result: { ok: true, root: { type: 'object', size: 2 } } });
    const top = handle(state, { id: 2, op: 'children', path: [], start: 0, count: 200 });
    expect(top.op === 'children' && top.page.items.map((i) => i.key)).toEqual(['list', 's']);
    if (top.op === 'children') expect(top.page.items[1]?.preview.length).toBeLessThan(130);
    const page = childrenOf(state.root, ['list'], 400, 200);
    expect(page.total).toBe(450);
    expect(page.items).toHaveLength(50);
    expect(page.items[0]).toMatchObject({ key: '400', step: 400, type: 'number' });
    expect(summarize('k', [])).toMatchObject({ preview: '[]', size: 0 });
    // A key that is not the object's own (the prototype) is never followed.
    expect(childrenOf({ a: 1 }, ['__proto__'], 0, 10)).toEqual({ items: [], total: 0 });
  });

  /** The keys listed under the node at `path`. */
  const keysAt = (view: TreeView, path: JsonPath) => view.kids[pathId(path)]?.items.map((i) => i.key);

  it('Expand all opens every container, breadth first, until its cap', () => {
    const value = { a: { b: { c: 1 } }, list: [1, [2, 3]], s: 'x' };
    const all = expandAll(value);
    expect(all).toMatchObject({ count: 9, cut: false });
    expect(Object.keys(all.kids)).toEqual(
      [[], ['a'], ['list'], ['a', 'b'], ['list', 1]].map((p) => pathId(p)),
    );
    expect(keysAt(all, ['list', 1])).toEqual(['0', '1']);

    // What fits is listed; the next container stays folded, and the view says it was cut.
    const capped = expandAll(value, 5);
    expect(capped).toMatchObject({ count: 4, cut: true });
    expect(Object.keys(capped.kids)).toEqual([pathId([]), pathId(['a'])]);

    // A large file: never more than the cap.
    const rows = Array.from({ length: 30 }, () => Array.from({ length: 200 }, (_, i) => i));
    const big = expandAll({ rows });
    expect(big.cut).toBe(true);
    expect(big.count).toBe(1 + 30 + 24 * 200);
    expect(big.count).toBeLessThanOrEqual(EXPAND_CAP);
  });

  it('a filter lists the keys and values that hold it, any case, with the way to them, in file order', () => {
    const value = {
      name: 'notes',
      deps: { svelte: '5.1', vite: '7' },
      list: [{ id: 1, tag: 'deep' }, 'DEEP end'],
      deepKey: true,
    };
    const view = filterTree(value, ' Deep ');
    expect(view).toMatchObject({ count: 3, cut: false });
    expect(keysAt(view, [])).toEqual(['list', 'deepKey']);
    expect(keysAt(view, ['list'])).toEqual(['0', '1']);
    expect(keysAt(view, ['list', 0])).toEqual(['tag']);
    // A container matches by its key; its value is not text.
    const deps = filterTree(value, 'deps');
    expect([deps.count, keysAt(deps, [])]).toEqual([1, ['deps']]);
    expect(keysAt(filterTree(value, '5.1'), ['deps'])).toEqual(['svelte']);
    expect(filterTree(value, '  ')).toEqual({ kids: {}, count: 0, cut: false });
    expect(filterTree(value, 'nothing here').count).toBe(0);
  });

  it('a filter lists at most its cap of matches, and says so only when there were more', () => {
    const many = (n: number) => ({ many: Array.from({ length: n }, (_, i) => `deep ${i}`) });
    const capped = filterTree(many(FILTER_CAP + 100), 'deep');
    expect(capped).toMatchObject({ count: FILTER_CAP, cut: true });
    expect(keysAt(capped, ['many'])?.at(-1)).toBe(String(FILTER_CAP - 1));
    expect(filterTree(many(FILTER_CAP), 'deep')).toMatchObject({ count: FILTER_CAP, cut: false });
  });
});

describe('CSV grid layout', () => {
  it('sizes columns from the header and the first rows, within bounds', () => {
    const widths = columnWidths(['id', 'a very long header name'], [['1', 'x'.repeat(500)]]);
    expect(widths).toHaveLength(2);
    expect(widths[0]).toBeGreaterThanOrEqual(56);
    expect(widths[1]).toBeLessThanOrEqual(360);
    expect(columnWidths(null, [['a', 'b', 'c']])).toHaveLength(3);
  });
});
