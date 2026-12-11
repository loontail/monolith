// A diff's code in the editor's colours: every line, each side read as one text by the editor's
// grammar of the file, in the roles of the editor's style, a long side read a slice at a time, and
// a file without a grammar left plain.

import { describe, expect, it } from 'vitest';
import type { DiffRun } from '@monolith/design-system';
import type { Line } from './rows';
import { DiffColours, grammarOf, MOST_LINE, parserOf, type DiffSide } from './syntax';

/** A diff's lines from `[kind, text]`, numbered as git numbers them. */
function diffLines(parts: readonly (readonly ['context' | 'add' | 'del', string])[]): Line[] {
  let [old, now] = [1, 1];
  return parts.map(([kind, text], at) => ({
    at,
    kind,
    old: kind === 'add' ? null : old++,
    new: kind === 'del' ? null : now++,
    text,
    noNewline: false,
    block: kind === 'context' ? -1 : 0,
  }));
}

/** Colours the lines of `path` to the end. */
async function coloured(path: string, lines: readonly Line[]): Promise<DiffColours> {
  const grammar = grammarOf(path, lines);
  if (!grammar) throw new Error(`no grammar for ${path}`);
  const parser = await parserOf(grammar);
  if (!parser) throw new Error(`${grammar.name} did not load`);
  const colours = new DiffColours(path, lines);
  expect(await colours.parse(parser, { stopped: false }, () => {})).toBe(true);
  return colours;
}

/** The words of a line in a token: `keyword` → ['let', 'u16']. */
const words = (runs: readonly DiffRun[] | null, token: string) =>
  (runs ?? []).filter((r) => r.token === token).map((r) => r.text.trim());

describe('the colours of a diff', () => {
  it('colour every line, unchanged ones too, by the roles of the editor’s style', async () => {
    const lines = diffLines([
      ['context', 'pub fn resize(&self, cols: u16) -> bool {'],
      ['del', '    let size = 1;'],
      ['add', '    let size = "wide";'],
      ['context', '    true // kept'],
      ['context', '}'],
    ]);
    const colours = await coloured('crates/pty/src/lib.rs', lines);
    const [head, removed, added, kept] = lines.map((l) => colours.runs(l));
    expect(words(head ?? null, 'keyword')).toEqual(['pub', 'fn', 'self']);
    // Primitive types are types, as every other.
    expect(words(head ?? null, 'type')).toEqual(['u16', 'bool']);
    expect(words(head ?? null, 'function')).toEqual(['resize']);
    expect(words(kept ?? null, 'constant')).toEqual(['true']);
    expect(words(removed ?? null, 'keyword')).toEqual(['let']);
    expect(words(removed ?? null, 'number')).toEqual(['1']);
    expect(words(added ?? null, 'string')).toEqual(['"wide"']);
    expect(words(kept ?? null, 'comment')).toEqual(['// kept']);
    // The runs are the line's text, all of it.
    for (const line of lines)
      expect(
        colours
          .runs(line)
          ?.map((r) => r.text)
          .join(''),
      ).toBe(line.text);
  });

  it('colour a name in capitals as a constant, as the editor does', async () => {
    const lines = diffLines([
      ['del', 'pub const MAX_COLS: u16 = 500;'],
      ['add', 'pub const MAX_COLS: u16 = 1000;'],
      ['context', 'let cols = MAX_COLS.min(wide);'],
    ]);
    const colours = await coloured('src/limits.rs', lines);
    const [removed, added, kept] = lines.map((l) => colours.runs(l));
    expect(words(removed ?? null, 'constant')).toEqual(['MAX_COLS']);
    expect(words(added ?? null, 'constant')).toEqual(['MAX_COLS']);
    expect(words(kept ?? null, 'constant')).toEqual(['MAX_COLS']);
    expect(words(kept ?? null, 'variable')).toEqual(['cols', 'wide']);
  });

  it('read each side as one text: a comment opened in a line goes on in the next', async () => {
    const lines = diffLines([
      ['context', 'const a = 1;'],
      ['add', '/* opened here'],
      ['context', 'const b = 2;'],
      ['context', '*/ const c = 3;'],
    ]);
    const colours = await coloured('src/a.ts', lines);
    const b = lines[2] as Line;
    const side = (s: DiffSide) => colours.runs(b, s);
    // In the new file `b` is in the comment; in the old one it is code.
    expect(words(side('new'), 'comment')).toEqual(['const b = 2;']);
    expect(words(side('old'), 'keyword')).toEqual(['const']);
    expect(words(side('old'), 'number')).toEqual(['2']);
  });

  it('know the grammar by the name, then by `#!`; a text without one has none', () => {
    const lines = diffLines([['context', '#!/usr/bin/env python3']]);
    expect(grammarOf('notes.txt', diffLines([['context', 'just words']]))).toBeNull();
    expect(grammarOf('scripts/run', lines)?.name).toBe('Python');
    expect(grammarOf('Cargo.toml', lines)?.name).toBe('TOML');
    // Of a diff in pieces, the first line is known only where the piece starts at it.
    expect(grammarOf('scripts/run', [{ ...(lines[0] as Line), old: 7, new: 7 }])).toBeNull();
  });

  it('leave a line plain that is too long to colour, and a line whose text changed', async () => {
    const long = `let x = "${'a'.repeat(MOST_LINE)}";`;
    const lines = diffLines([
      ['add', long],
      ['add', 'let y = 2;'],
    ]);
    const colours = await coloured('a.rs', lines);
    expect(colours.runs(lines[0] as Line)).toBeNull();
    expect(words(colours.runs(lines[1] as Line), 'keyword')).toEqual(['let']);
    expect(colours.runs({ ...(lines[1] as Line), text: 'let z = 3;' })).toBeNull();
  });

  it('read a long side a slice at a time, and stop when asked', async () => {
    const lines = diffLines(
      Array.from({ length: 40_000 }, (_, i) => ['context', `    step(${i}); // the ${i}th line`] as const),
    );
    const grammar = grammarOf('big.rs', lines);
    const parser = grammar ? await parserOf(grammar) : null;
    if (!grammar || !parser) throw new Error('no Rust');
    const job = { stopped: false };
    let sides = 0;
    const colours = new DiffColours('big.rs', lines);
    const parsing = colours.parse(parser, job, () => sides++);
    // The first slice is done and the page has the thread back before the side is read.
    expect(sides).toBe(0);
    job.stopped = true;
    expect(await parsing).toBe(false);
    expect(sides).toBe(0);
    expect(colours.runs(lines[0] as Line)).toBeNull();
  });
});
