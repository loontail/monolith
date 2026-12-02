// Where a text is cut: the most that fits, the ellipsis right against a word, graphemes whole.

import { describe, expect, it } from 'vitest';
import { collapse, cutAt, ELLIPSIS, graphemeBounds, type Width } from './cut';

/** Every code point 10 px, the ellipsis too; counts what it measures. */
function tens(): Width & { calls: number } {
  const width = ((text: string) => {
    width.calls++;
    return [...text].length * 10;
  }) as Width & { calls: number };
  width.calls = 0;
  return width;
}

/** What shows, the ellipsis where it stands. */
function shown(text: string, room: number, at: 'end' | 'start' = 'end', width: Width = tens()): string {
  const offset = cutAt(text, room, width, at);
  if (offset === null) return text;
  return at === 'end' ? `${text.slice(0, offset)}${ELLIPSIS}` : `${ELLIPSIS}${text.slice(offset)}`;
}

describe('cutting a text to its room', () => {
  it('leaves a text that fits whole, and one with no room yet', () => {
    expect(cutAt('Fits', 40, tens())).toBeNull();
    expect(cutAt('Fits', 0, tens())).toBeNull();
    expect(cutAt('', 10, tens())).toBeNull();
  });

  it('keeps the most that fits with the ellipsis after it', () => {
    // 9 places: 8 characters and the ellipsis.
    expect(shown('Monolith Git', 90)).toBe('Monolith…');
    expect(shown('abcdefghij', 90)).toBe('abcdefgh…');
    expect(shown('abcdefghij', 95)).toBe('abcdefgh…');
  });

  it('never leaves a space or a lone separator before the ellipsis (remark 31)', () => {
    // "Monolith Git host browser " fits; the space goes.
    expect(shown('Monolith Git host browser sign-in', 270)).toBe('Monolith Git host browser…');
    expect(shown('Review the merge - conflicts', 200)).toBe('Review the merge…');
    expect(shown('sign-in flow', 60)).toBe('sign…');
    expect(shown('a, b, c, d', 50)).toBe('a, b…');
    expect(shown('one · two', 60)).toBe('one…');
    expect(shown('snake_case_name', 70)).toBe('snake…');
    // Nothing but separators fits: the ellipsis alone.
    expect(shown(' - x', 30)).toBe('…');
  });

  it('cuts a path at its start, keeping the separator before its tail', () => {
    expect(shown('C:/src/atlas/docs/ai', 90, 'start')).toBe('…/docs/ai');
    expect(shown('C:\\src\\atlas\\docs\\ai', 90, 'start')).toBe('…\\docs\\ai');
    // A space or a dash at the start of the tail goes; a lone slash with a space after it too.
    expect(shown('first part - second', 80, 'start')).toBe('…second');
    expect(shown('a / b', 30, 'start')).toBe('…b');
    expect(shown('docs/ai', 90, 'start')).toBe('docs/ai');
  });

  it('cuts a path at its start by whole names, at a separator (remark 30)', () => {
    // "…untime/src" and "…runtime/src" would fit; the tail starts at a separator, a whole name after it.
    expect(shown('crates/runtime/src', 110, 'start')).toBe('…/src');
    expect(shown('crates/runtime/src', 120, 'start')).toBe('…/src');
    expect(shown('crates/runtime/src', 130, 'start')).toBe('…/runtime/src');
    expect(shown('C:\\src\\atlas\\runtime\\src', 130, 'start')).toBe('…\\runtime\\src');
    // "…docs/ai" would fit, "…/docs/ai" does not: the name before stays out with its separator.
    expect(shown('C:/src/atlas/docs/ai', 80, 'start')).toBe('…/ai');
    // Mixed separators: the first that fits.
    expect(shown('C:\\src/atlas\\docs', 70, 'start')).toBe('…\\docs');
    // Not even the last name fits with its separator: the most characters that fit.
    expect(shown('C:/src/a-long-file-name.ts', 80, 'start')).toBe('…name.ts');
    expect(shown('C:/src/a-long-file-name.ts', 180, 'start')).toBe('…long-file-name.ts');
    // The last name fits, its separator does not: the name, whole.
    expect(shown('C:/src/main.rs', 80, 'start')).toBe('…main.rs');
    // A separator at the end has no name after it: the folder's name gives way by characters.
    expect(shown('a-long-owner-name/', 80, 'start')).toBe('…r-name/');
    // A slash between spaces is no path's separator.
    expect(shown('first part / second part', 120, 'start')).toBe('…second part');
  });

  it('keeps an emoji and a letter with its marks whole', () => {
    const family = '👨‍👩‍👧';
    // The family is five code points, 50 px: it fits only whole.
    expect(shown(`ab ${family} cd`, 100)).toBe(`ab ${family}…`);
    expect(shown(`ab ${family} cd`, 80)).toBe('ab…');
    const accented = 'e\u0301';
    expect(shown(`caf${accented} au lait`, 60)).toBe(`caf${accented}…`);
    expect(graphemeBounds(`a${family}b`)).toEqual([0, 1, 1 + family.length, 2 + family.length]);
  });

  it('cuts a text in a right-to-left script from its start, like any other', () => {
    expect(shown('שלום עולם', 60)).toBe('שלום…');
  });

  it('rounds widths up to the 64ths of a px that layout keeps', () => {
    // 89.999 px is 90 to the page: it does not fit 89.99.
    const width: Width = (text) => (text === 'abc' ? 89.999 : [...text].length * 10);
    expect(cutAt('abc', 90, width)).toBeNull();
    expect(cutAt('abc', 89.99, width)).not.toBeNull();
  });

  it('measures a few prefixes, not every one: a thousand titles in a blink', () => {
    const words = ['Fix', 'the', 'Git', 'host', 'browser', 'sign-in', 'flow', 'for', 'tabs', 'pills'];
    const titles = Array.from({ length: 1000 }, (_, i) =>
      Array.from({ length: 4 + (i % 9) }, (_, j) => words[(i + j * 3) % words.length]).join(' '),
    );
    const width = tens();
    const start = performance.now();
    let cut = 0;
    for (const title of titles) if (cutAt(title, 200 + (title.length % 50), width) !== null) cut++;
    const took = performance.now() - start;
    expect(cut).toBeGreaterThan(500);
    // The whole text, the ellipsis, and a binary search of at most log2(80) + 1 prefixes.
    expect(width.calls / titles.length).toBeLessThanOrEqual(2 + 8);
    expect(took).toBeLessThan(100);
  });
});

describe('the text of a line', () => {
  it('shows runs of whitespace as one space, none at its ends', () => {
    expect(collapse('  Fix\tthe\n\nflow  ')).toBe('Fix the flow');
    // A no-break space is no whitespace a line collapses.
    expect(collapse('a\u00a0 b')).toBe('a\u00a0 b');
  });
});
