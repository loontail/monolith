// The icon editor's grid: rows of heads and tiles of known heights, of which only those in view are
// drawn; the section at the top; the letters a name suggests; what is kept for the next time.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COLUMNS,
  GAP,
  HEAD,
  headTop,
  keepTab,
  keepTone,
  keptTab,
  keptTone,
  noteRecent,
  RECENT_KEPT,
  recentOf,
  rowOfTile,
  rowsInView,
  rowsOf,
  sectionAt,
  suggestedLetters,
  TILE,
  tileKey,
  type Section,
  type Tile,
} from './model';

const tiles = (n: number, prefix: string): Tile[] =>
  Array.from({ length: n }, (_, i) => ({ kind: 'emoji', id: `${prefix}${i}`, label: `${prefix}${i}` }));
const SECTIONS: Section[] = [
  { id: 'recent', label: 'Recent', tiles: [] },
  { id: 'a', label: 'A', tiles: tiles(10, 'a') },
  { id: 'b', label: 'B', tiles: tiles(9, 'b') },
];

/** The window's storage, in memory. */
class Memory {
  #items = new Map<string, string>();
  getItem = (key: string) => this.#items.get(key) ?? null;
  setItem = (key: string, value: string) => void this.#items.set(key, value);
  clear = () => this.#items.clear();
}
let localStorage: Memory;
beforeEach(() => {
  localStorage = new Memory();
  vi.stubGlobal('localStorage', localStorage);
});
afterEach(() => vi.unstubAllGlobals());

describe('the rows of the grid', () => {
  it('are a head and rows of nine for each section that has tiles', () => {
    const { rows, height } = rowsOf(SECTIONS);
    expect(
      rows.map((r) => (r.kind === 'head' ? `head ${r.section.id}` : `tiles ${r.tiles.length} @${r.first}`)),
    ).toEqual(['head a', 'tiles 9 @0', 'tiles 1 @9', 'head b', 'tiles 9 @10']);
    const row = TILE + GAP;
    expect(rows.map((r) => r.top)).toEqual([0, HEAD, HEAD + row, HEAD + 2 * row, 2 * HEAD + 2 * row]);
    expect(height).toBe(2 * HEAD + 3 * row);
    expect(COLUMNS).toBe(9);
  });

  it('in view are those the view crosses, and two before and after', () => {
    const many: Section[] = [{ id: 'm', label: 'M', tiles: tiles(9 * 40, 'm') }];
    const { rows } = rowsOf(many);
    const shown = rowsInView(rows, 20 * (TILE + GAP), 200);
    const first = shown[0];
    const last = shown[shown.length - 1];
    expect(first && first.top).toBeLessThan(20 * (TILE + GAP));
    expect(shown.length).toBeLessThan(12);
    expect(last && last.top + last.height).toBeGreaterThan(20 * (TILE + GAP) + 200);
    expect(rowsInView(rows, 1e9, 200)).toEqual([]);
  });

  it('name the section at the top, where its head is, and the row of a tile', () => {
    const { rows } = rowsOf(SECTIONS);
    expect(sectionAt(rows, 0)).toBe('a');
    const b = headTop(rows, 'b') ?? -1;
    expect(sectionAt(rows, b - 5)).toBe('a');
    expect(sectionAt(rows, b)).toBe('b');
    expect(headTop(rows, 'recent')).toBeNull();
    expect(rowOfTile(rows, 9)?.first).toBe(9);
    expect(rowOfTile(rows, 12)?.section.id).toBe('b');
    expect(rowOfTile(rows, 99)).toBeUndefined();
  });

  it('tell a sign from an emoji of the same name', () => {
    expect(tileKey({ kind: 'glyph', id: 'rocket' })).not.toBe(tileKey({ kind: 'emoji', id: 'rocket' }));
  });
});

describe('the letters a name suggests', () => {
  it('are its initials, its last word’s first one or two, its first word’s first, in capitals', () => {
    expect(suggestedLetters('Claude Personal')).toEqual(['CP', 'P', 'PE', 'C']);
    expect(suggestedLetters('atlas')).toEqual(['A', 'AT']);
    expect(suggestedLetters('billing-api')).toEqual(['BA', 'A', 'AP', 'B']);
    expect(suggestedLetters('  ')).toEqual([]);
  });
});

describe('what is kept for the next time', () => {
  it('the recent ones, the latest first, two rows of each kind', () => {
    expect(recentOf('emoji')).toEqual([]);
    noteRecent('emoji', 'fox');
    noteRecent('emoji', 'cat');
    noteRecent('emoji', 'fox');
    noteRecent('glyph', 'rocket');
    expect(recentOf('emoji')).toEqual(['fox', 'cat']);
    expect(recentOf('glyph')).toEqual(['rocket']);
    for (let i = 0; i < 30; i++) noteRecent('emoji', `e${i}`);
    expect(recentOf('emoji')).toHaveLength(RECENT_KEPT);
    localStorage.setItem('monolith.marks.recentEmoji', '{"odd":1}');
    expect(recentOf('emoji')).toEqual([]);
  });

  it('the skin tone and the tab', () => {
    expect([keptTone(), keptTab()]).toEqual([null, null]);
    keepTone('medium_dark');
    keepTab('glyphs');
    expect([keptTone(), keptTab()]).toEqual(['medium_dark', 'glyphs']);
    localStorage.setItem('monolith.marks.emojiTone', '"purple"');
    expect(keptTone()).toBeNull();
  });
});
