// The icon editor's model, pure: the rows of its grid (heads of groups and rows of tiles, each of a
// height, so that only those in view are drawn), the letters a name suggests, and what is used last.

import type { EmojiTone } from '../base/emoji';
import type { MarkGlyph } from '../base/identity';
import { SIGN } from '../base/sizes';

/** A tile of the grid: a sign, or an emoji (its id in the tone shown). */
export type Tile =
  | { readonly kind: 'glyph'; readonly id: Exclude<MarkGlyph, 'initial'>; readonly label: string }
  | { readonly kind: 'emoji'; readonly id: string; readonly label: string };

/** A tile's key: a sign and an emoji may have one name (`rocket`). */
export const tileKey = (tile: Pick<Tile, 'kind' | 'id'>): string => `${tile.kind}:${tile.id}`;

/** A part of the grid under a head: a group, the recent ones, or what a search found. */
export interface Section {
  readonly id: string;
  readonly label: string;
  /** What the head says beside the label (a count). */
  readonly note?: string;
  readonly tiles: readonly Tile[];
}

/** A row of the grid: a head or tiles, where it starts and how high it is, px. */
export type Row =
  | { readonly kind: 'head'; readonly section: Section; readonly top: number; readonly height: number }
  | {
      readonly kind: 'tiles';
      readonly section: Section;
      readonly tiles: readonly Tile[];
      /** The index of its first tile among all the tiles of the grid. */
      readonly first: number;
      readonly top: number;
      readonly height: number;
    };

/** The grid's measures, px: a tile and the gap after it, a head. */
export const COLUMNS = 9;
export const TILE = SIGN;
export const GAP = 2;
export const HEAD = 28;

/** The rows of the sections, `columns` tiles a row; an empty section has none. */
export function rowsOf(sections: readonly Section[], columns = COLUMNS): { rows: Row[]; height: number } {
  const rows: Row[] = [];
  let top = 0;
  let first = 0;
  for (const section of sections) {
    if (section.tiles.length === 0) continue;
    rows.push({ kind: 'head', section, top, height: HEAD });
    top += HEAD;
    for (let at = 0; at < section.tiles.length; at += columns) {
      const tiles = section.tiles.slice(at, at + columns);
      rows.push({ kind: 'tiles', section, tiles, first, top, height: TILE + GAP });
      first += tiles.length;
      top += TILE + GAP;
    }
  }
  return { rows, height: top };
}

/** The rows in view between `from` and `from + height`, and `extra` rows before and after. */
export function rowsInView(rows: readonly Row[], from: number, height: number, extra = 2): Row[] {
  let start = rows.findIndex((row) => row.top + row.height > from);
  if (start < 0) return [];
  let end = start;
  while (end < rows.length && (rows[end] as Row).top < from + height) end++;
  start = Math.max(0, start - extra);
  end = Math.min(rows.length, end + extra);
  return rows.slice(start, end);
}

/** The section whose head is at the top of the view, or above it the nearest. */
export function sectionAt(rows: readonly Row[], from: number): string | null {
  let at: string | null = null;
  for (const row of rows) {
    if (row.kind !== 'head') continue;
    if (row.top > from + 1) break;
    at = row.section.id;
  }
  return at ?? rows[0]?.section.id ?? null;
}

/** Where a section's head is, px; null for one the grid has not. */
export function headTop(rows: readonly Row[], section: string): number | null {
  return rows.find((row) => row.kind === 'head' && row.section.id === section)?.top ?? null;
}

/** A row of tiles. */
export type TileRow = Extract<Row, { kind: 'tiles' }>;

/** The row of the tile at `index`. */
export function rowOfTile(rows: readonly Row[], index: number): TileRow | undefined {
  return rows.find(
    (row): row is TileRow =>
      row.kind === 'tiles' && index >= row.first && index < row.first + row.tiles.length,
  );
}

/** Every tile of the grid, in order. */
export const tilesOf = (sections: readonly Section[]): Tile[] => sections.flatMap((s) => s.tiles);

/** The words of a name: split at spaces, dashes, underscores, dots and a small letter before a capital. */
function words(name: string): string[] {
  return name
    .trim()
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .split(/[\s._\-–—/\\]+/u)
    .map((w) => [...w].filter((ch) => /[\p{L}\p{N}]/u.test(ch)).join(''))
    .filter(Boolean);
}

const up = (text: string) => text.toLocaleUpperCase();

/**
 * The letters a name suggests, at most four: the first of its first two words, the first of the
 * last word, its first two, and the first of the first word ("Claude Personal": CP, P, PE, C), in
 * capitals as a mark keeps them.
 */
export function suggestedLetters(name: string): string[] {
  const all = words(name);
  const firstWord = all[0] ?? '';
  const lastWord = all[all.length - 1] ?? '';
  const initial = (w: string) => [...w][0] ?? '';
  const two = (w: string) => {
    const [a = '', b = ''] = [...w];
    return a + b.toLocaleLowerCase();
  };
  const found = [
    all.length > 1 ? up(initial(firstWord)) + up(initial(all[1] ?? '')) : '',
    up(initial(lastWord)),
    [...lastWord].length > 1 ? up(initial(lastWord)) + two(lastWord).slice(1) : '',
    up(initial(firstWord)),
    [...firstWord].length > 1 ? up(initial(firstWord)) + two(firstWord).slice(1) : '',
  ];
  return [...new Set(found.filter(Boolean).map(up))].slice(0, 4);
}

// ---- What was used last, kept in this window's storage ----

/** How many signs and emoji the Recent group keeps: two rows. */
export const RECENT_KEPT = 2 * COLUMNS;

const RECENT_KEY = { glyph: 'monolith.marks.recentGlyphs', emoji: 'monolith.marks.recentEmoji' } as const;
const TONE_KEY = 'monolith.marks.emojiTone';
const TAB_KEY = 'monolith.marks.tab';

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function read(key: string): unknown {
  try {
    const raw = storage()?.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    storage()?.setItem(key, JSON.stringify(value));
  } catch {
    // No storage: it lives for this run.
  }
}

/** The recent ones of a kind, the latest first. */
export function recentOf(kind: 'glyph' | 'emoji'): string[] {
  const list = read(RECENT_KEY[kind]);
  return Array.isArray(list)
    ? list.filter((x): x is string => typeof x === 'string' && x !== '').slice(0, RECENT_KEPT)
    : [];
}

/** `id` was chosen: it leads the recent ones of its kind. */
export function noteRecent(kind: 'glyph' | 'emoji', id: string): void {
  write(RECENT_KEY[kind], [id, ...recentOf(kind).filter((x) => x !== id)].slice(0, RECENT_KEPT));
}

/** The skin tone the user chose last for the emoji that have them; null: the one without. */
export function keptTone(): EmojiTone | null {
  const tone = read(TONE_KEY);
  return typeof tone === 'string' && ['light', 'medium_light', 'medium', 'medium_dark', 'dark'].includes(tone)
    ? (tone as EmojiTone)
    : null;
}

export function keepTone(tone: EmojiTone | null): void {
  write(TONE_KEY, tone);
}

/** The tab of the signs the editor showed last. */
export type SignTab = 'glyphs' | 'emoji' | 'letters';

export function keptTab(): SignTab | null {
  const tab = read(TAB_KEY);
  return tab === 'glyphs' || tab === 'emoji' || tab === 'letters' ? tab : null;
}

export function keepTab(tab: SignTab): void {
  write(TAB_KEY, tab);
}
