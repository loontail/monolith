import { describe, expect, it } from 'vitest';
import { ansiLine, ansiStart, color256 } from './ansi';
import { asciiOf, hex, inspect, offsetWidth, pageOf, PAGE_BYTES, rowOf, utf8At } from './hex';
import { handle } from './json.worker';
import { childrenOf, lineColumn, parseJson, stripJsonc, summarize } from './jsonTree';
import { columnWidths, delimiterName } from './table';

describe('hex view (W3-06b)', () => {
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
    expect(runs[0]).toMatchObject({ text: 'ERROR', bold: true, fg: '#f14c4c' });
    expect(runs[1]).toMatchObject({ bold: false, fg: null });
    expect(ansiLine('\u001b[38;5;196mred\u001b[38;2;1;2;3mrgb')[1]?.fg).toBe('rgb(1, 2, 3)');
    expect(color256(196)).toBe('rgb(255, 0, 0)');
    expect(color256(244)).toBe('rgb(128, 128, 128)');
  });

  it('keeps the style across lines and shows controls as tokens', () => {
    const style = ansiStart();
    ansiLine('\u001b[32mgreen', style);
    expect(ansiLine('still', style)[0]?.fg).toBe('#23d18b');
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
});

describe('CSV grid layout', () => {
  it('sizes columns from the header and the first rows, within bounds', () => {
    const widths = columnWidths(['id', 'a very long header name'], [['1', 'x'.repeat(500)]]);
    expect(widths).toHaveLength(2);
    expect(widths[0]).toBeGreaterThanOrEqual(56);
    expect(widths[1]).toBeLessThanOrEqual(360);
    expect(columnWidths(null, [['a', 'b', 'c']])).toHaveLength(3);
    expect(delimiterName('\t')).toBe('tab');
  });
});
