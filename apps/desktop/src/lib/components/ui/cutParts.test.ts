// A line in parts: shown as a line that does not wrap shows it, and split where it is cut.

import { describe, expect, it } from 'vitest';
import { collapse } from './cut';
import { shownParts, splitParts, type CutPart } from './cutParts';

const texts = (parts: readonly CutPart[]) => parts.map((part) => part.text);

describe('the parts of a line', () => {
  it('show a run of whitespace as one space, across parts too, and none at the ends', () => {
    const parts: CutPart[] = [
      { text: '  pub fn ' },
      { text: ' size', class: 'hit' },
      { text: '' },
      { text: '\t_for(cols)  ' },
      { text: ' ', class: 'hit' },
    ];
    const shown = shownParts(parts);
    expect(texts(shown)).toEqual(['pub fn ', 'size', ' _for(cols)']);
    expect(shown[1]?.class).toBe('hit');
    // As one text is shown.
    expect(texts(shown).join('')).toBe(collapse(parts.map((part) => part.text).join('')));
  });

  it('keep their spaces with pre, the empty ones left out', () => {
    const parts: CutPart[] = [{ text: 'let x  = ' }, { text: '' }, { text: 'size', mark: true }];
    expect(texts(shownParts(parts, true))).toEqual(['let x  = ', 'size']);
  });

  it('split where the line is cut, a part across the cut in two with its look on both sides', () => {
    const parts: CutPart[] = [{ text: 'pub fn ' }, { text: 'size', class: 'hit' }, { text: '_for' }];
    const { before, after } = splitParts(parts, 9);
    expect(texts(before)).toEqual(['pub fn ', 'si']);
    expect(texts(after)).toEqual(['ze', '_for']);
    expect([before[1]?.class, after[0]?.class]).toEqual(['hit', 'hit']);
    expect(texts(splitParts(parts, 7).before)).toEqual(['pub fn ']);
    expect(texts(splitParts(parts, 0).after)).toEqual(['pub fn ', 'size', '_for']);
  });
});
