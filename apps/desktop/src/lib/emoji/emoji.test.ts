// The emoji a mark can show: the table the editor loads, the ids the core keeps, and the pictures
// the app ships are one set; a search finds by name and by word; a mark asks for the right picture.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  EMOJI_GROUPS,
  EMOJI_TONES,
  emojiBox,
  emojiShaped,
  emojiTitle,
  emojiUrl,
  findEmoji,
  inTone,
  loadEmoji,
  readTable,
  toneless,
  toneOf,
} from '.';
import stored from './table.json';

const STATIC = fileURLToPath(new URL('../../../static/emoji/', import.meta.url));
const CORE = readFileSync(
  fileURLToPath(new URL('../../../../../crates/monolith-core/src/emoji.txt', import.meta.url)),
  'utf8',
);
const table = readTable(stored as unknown as Parameters<typeof readTable>[0]);
const every = table.groups.flatMap((g) => g.emoji);

describe('the set', () => {
  it('is the whole of Fluent Emoji, by Unicode’s groups, each id once', () => {
    expect(table.groups.map((g) => g.id)).toEqual([...EMOJI_GROUPS]);
    expect(every.length).toBe(1595);
    expect(new Set(every.map((e) => e.id)).size).toBe(every.length);
    expect(every.filter((e) => e.toned).length).toBe(310);
    expect(every.every((e) => emojiShaped(e.id) && toneOf(e.id) === null)).toBe(true);
    // Unicode's order within a group.
    expect(table.groups[0]?.emoji.slice(0, 3).map((e) => e.id)).toEqual([
      'grinning_face',
      'grinning_face_with_big_eyes',
      'grinning_face_with_smiling_eyes',
    ]);
  });

  it('is the core’s, in the same order, with the same skin tones', () => {
    const core = CORE.trim().split('\n');
    expect(core).toEqual(every.map((e) => (e.toned ? `${e.id}*` : e.id)));
  });

  it('has its pictures, 3D and Flat, in every tone it has, and nothing else', () => {
    const ids = every.flatMap((e) => [
      e.id,
      ...(e.toned ? EMOJI_TONES.map((tone) => `${e.id}-${tone}`) : []),
    ]);
    for (const kind of ['3d', 'flat']) {
      const files = readdirSync(`${STATIC}${kind}`).sort();
      expect(files, kind).toEqual(ids.map((id) => `${id}.webp`).sort());
    }
    // The licence the third-party list carries.
    expect(readFileSync(`${STATIC}LICENSE`, 'utf8')).toMatch(/MIT License[\s\S]*Microsoft Corporation/u);
    expect(existsSync(`${STATIC}3d/fox.webp`)).toBe(true);
  });

  it('loads once, as the table', async () => {
    const loaded = await loadEmoji();
    expect(loaded.byId.get('fox')).toEqual({
      id: 'fox',
      name: 'fox',
      words: 'face',
      group: 'animals',
      toned: false,
    });
    expect(await loadEmoji()).toBe(loaded);
  });
});

describe('a search', () => {
  it('finds by the start of a word of the name or of the words, the names first', () => {
    const cats = findEmoji(table, 'cat').map((e) => e.id);
    expect(cats.slice(0, 2)).toEqual(['grinning_cat', 'grinning_cat_with_smiling_eyes']);
    expect(cats).toContain('cat_face');
    expect(cats).toContain('black_cat');
    // A word of its keywords only: after the names.
    const wave = findEmoji(table, 'wave').map((e) => e.id);
    expect(wave).toContain('waving_hand');
    expect(findEmoji(table, 'Waving  HAND').map((e) => e.id)).toEqual(['waving_hand']);
    expect(findEmoji(table, '   ')).toEqual([]);
    expect(findEmoji(table, 'zzzqqq')).toEqual([]);
  });
});

describe('a mark', () => {
  it('asks for the Flat drawing under 22 px and the 3D picture from it, for ids of an emoji’s form only', () => {
    expect(emojiUrl('fox', 16)).toBe('/emoji/flat/fox.webp');
    expect(emojiUrl('fox', 20)).toBe('/emoji/flat/fox.webp');
    expect(emojiUrl('fox', 22)).toBe('/emoji/3d/fox.webp');
    expect(emojiUrl('waving_hand-medium_dark', 44)).toBe('/emoji/3d/waving_hand-medium_dark.webp');
    for (const bad of [null, undefined, '', '../x', 'Fox', 'fox.webp', 'fox-purple', 'a/b', 'fox-dark-dark'])
      expect(emojiUrl(bad, 26), String(bad)).toBeNull();
  });

  it('draws it at about seven tenths of its size', () => {
    expect([16, 18, 20, 24, 26, 28, 40, 44].map(emojiBox)).toEqual([12, 13, 14, 17, 18, 20, 28, 30]);
    expect(emojiBox(22)).toBe(16);
    expect(emojiBox(88)).toBe(60);
  });

  it('keeps an emoji’s tone apart from its id', () => {
    expect([toneless('waving_hand-dark'), toneOf('waving_hand-dark'), toneOf('fox')]).toEqual([
      'waving_hand',
      'dark',
      null,
    ]);
    expect(inTone('waving_hand', 'medium', true)).toBe('waving_hand-medium');
    expect(inTone('waving_hand-dark', null, true)).toBe('waving_hand');
    expect(inTone('fox', 'medium', false)).toBe('fox');
    expect(emojiTitle('chequered flag')).toBe('Chequered flag');
  });
});
