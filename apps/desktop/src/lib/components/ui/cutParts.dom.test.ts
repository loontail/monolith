// A line in parts that look apart, cut as a cut text is: the ellipsis right against the last word
// kept, the parts' looks on both sides of the cut, the rest on the line unseen.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { $ as one, cleanup, measureCuts, resizeCuts, settle, show } from './dom';
import CutParts from './CutParts.svelte';
import type { CutPart } from './cutParts';

/** Mounted with the props a test gives it (`show` takes a type of props, not an interface). */
const Line = CutParts as unknown as Component<
  { parts: readonly CutPart[]; pre?: boolean; tip?: boolean; 'data-line': string },
  Record<string, unknown>,
  ''
>;

afterEach(cleanup);

/** What it shows: its words, then the ellipsis where it has one; the hidden part not. */
function seen(el: HTMLElement): string {
  return [...el.childNodes]
    .map((child) =>
      child.nodeType === Node.TEXT_NODE
        ? (child.textContent ?? '')
        : child instanceof HTMLElement && child.classList.contains('mark')
          ? '…'
          : child instanceof HTMLElement && child.classList.contains('hidden-part')
            ? ''
            : (child.textContent ?? ''),
    )
    .join('');
}

const LINE: CutPart[] = [
  { text: 'pub fn ' },
  { text: 'size', class: 'hit' },
  { text: '_for(cols: u16, rows: u16) -> (u16, u16) {' },
];

describe('a line in parts', () => {
  it('is whole until something measures it', async () => {
    show(Line, { parts: LINE, 'data-line': '' });
    await settle();
    const line = one('[data-line]');
    expect(line.dataset.cut).toBeUndefined();
    expect(line.textContent).toBe('pub fn size_for(cols: u16, rows: u16) -> (u16, u16) {');
    expect(line.querySelector('.hit')?.textContent).toBe('size');
  });

  it('cuts with its ellipsis against the last word, never after a space, its marks kept', async () => {
    // 7 px a letter: "pub fn size_for(cols: u16, rows: u16) -> " and the ellipsis are 42 letters.
    measureCuts(() => 42 * 7);
    show(Line, { parts: LINE, pre: true, tip: true, 'data-line': '' });
    await settle();
    const line = one('[data-line]');
    expect(line.dataset.cut).toBe('end');
    expect(seen(line)).toBe('pub fn size_for(cols: u16, rows: u16) ->…');
    expect(line.className).toContain('whitespace-pre');
    // The whole line is still there, its tooltip while it is cut.
    expect(line.textContent).toBe('pub fn size_for(cols: u16, rows: u16) -> (u16, u16) {');
    expect(line.dataset.tip).toBe('pub fn size_for(cols: u16, rows: u16) -> (u16, u16) {');
    await resizeCuts(() => 400);
    expect(one('[data-line]').dataset.cut).toBeUndefined();
    expect(one('[data-line]').dataset.tip).toBeUndefined();
  });

  it('cuts inside a marked part, its look on the part that shows and on the part that does not', async () => {
    measureCuts(() => 10 * 7);
    show(Line, {
      parts: [{ text: 'pub fn ' }, { text: 'resize', mark: true, class: 'hit' }],
      'data-line': '',
    });
    await settle();
    const line = one('[data-line]');
    expect(seen(line)).toBe('pub fn re…');
    const marks = [...line.querySelectorAll('mark.hit')].map((mark) => mark.textContent);
    expect(marks).toEqual(['re', 'size']);
    expect(line.querySelector('.hidden-part mark')?.textContent).toBe('size');
  });
});
