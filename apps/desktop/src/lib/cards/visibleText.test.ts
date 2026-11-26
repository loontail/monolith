import { describe, expect, it } from 'vitest';
// The set the runtime's `stream::hidden` is tested against too (BT-06).
import fixture from '../../../../../fixtures/unicode/hidden-chars.json';
import {
  HIDDEN_RANGES,
  hasHidden,
  isHidden,
  token,
  valueHasHidden,
  visibleLine,
  visibleParts,
  visibleText,
} from './visibleText';

describe('hidden and zero-width characters (BT-06)', () => {
  it('uses exactly the runtime’s set (the shared fixture)', () => {
    expect(HIDDEN_RANGES.map(([a, b]) => [a, b])).toEqual(fixture.ranges);
    const inFixture = (cp: number) => fixture.ranges.some(([a, b]) => cp >= (a ?? 0) && cp <= (b ?? -1));
    // Every code point, as the Rust test walks them.
    for (let cp = 0; cp <= 0x10ffff; cp++) {
      if (cp >= 0xd800 && cp <= 0xdfff) continue; // surrogates are not characters
      if (isHidden(cp) !== inFixture(cp)) throw new Error(`U+${cp.toString(16)} differs`);
      if (hasHidden(String.fromCodePoint(cp)) !== inFixture(cp)) throw new Error(`U+${cp.toString(16)} (re)`);
    }
  });

  it('keeps tab and line breaks, the emoji presentation selector and plain text', () => {
    expect(visibleText('a\tb\nc\r\n')).toBe('a\tb\nc\r\n');
    expect(visibleText('✔️ done')).toBe('✔️ done');
    expect(visibleText('plain')).toBe('plain');
    expect(hasHidden('plain')).toBe(false);
  });

  it('shows bidi controls, zero-width characters and tags as tokens', () => {
    expect(visibleText('echo fake‮-claude')).toBe('echo fake⟨U+202E⟩-claude');
    expect(visibleText('a​b⁦c⁩')).toBe('a⟨U+200B⟩b⟨U+2066⟩c⟨U+2069⟩');
    expect(visibleText('x\u{e0041}')).toBe('x⟨U+E0041⟩');
    expect(visibleText('\u0007')).toBe('⟨U+0007⟩');
    expect(token(0xfeff)).toBe('⟨U+FEFF⟩');
  });

  it('puts a text on one line: its line breaks as tokens too, its tabs as they are', () => {
    expect(visibleLine('Bash(npm test)\nC:\\x\r\n\t\u202e')).toBe(
      'Bash(npm test)⟨U+000A⟩C:\\x⟨U+000D⟩⟨U+000A⟩\t⟨U+202E⟩',
    );
    expect(visibleLine('plain')).toBe('plain');
  });

  it('splits text into plain parts and marked tokens', () => {
    expect(visibleParts('rm ‮x')).toEqual([
      { text: 'rm ', hidden: false },
      { text: '⟨U+202E⟩', hidden: true },
      { text: 'x', hidden: false },
    ]);
    expect(visibleParts('ok')).toEqual([{ text: 'ok', hidden: false }]);
    expect(visibleParts('​​')).toEqual([
      { text: '⟨U+200B⟩', hidden: true },
      { text: '⟨U+200B⟩', hidden: true },
    ]);
  });

  it('finds hidden characters anywhere in a tool input, keys included', () => {
    expect(valueHasHidden({ command: 'ls', n: 1 })).toBe(false);
    expect(valueHasHidden({ edits: [{ new_string: 'a‮b' }] })).toBe(true);
    expect(valueHasHidden({ ['k‍']: 1 })).toBe(true);
  });
});
