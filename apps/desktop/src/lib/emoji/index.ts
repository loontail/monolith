// The emoji a mark can show: Microsoft's Fluent Emoji (MIT), made by scripts/vendor-emoji.mjs. The
// pictures are files of static/emoji/ (3d/ 64 px, flat/ 40 px, a skin tone as `<id>-<tone>`), each
// asked for where it is first shown; their names, groups and search words are ./table.json, a chunk
// of its own that only the icon editor loads. The core keeps the same ids
// (`monolith_core::mark::check_emoji`).

/** The skin tones, as the end of an id (`waving_hand-dark`), lightest first. */
export const EMOJI_TONES = ['light', 'medium_light', 'medium', 'medium_dark', 'dark'] as const;
export type EmojiTone = (typeof EMOJI_TONES)[number];

/** The groups, in the order the editor shows them (the table's). */
export const EMOJI_GROUPS = [
  'smileys',
  'people',
  'animals',
  'food',
  'travel',
  'activities',
  'objects',
  'symbols',
  'flags',
] as const;
export type EmojiGroup = (typeof EMOJI_GROUPS)[number];

const ID = /^[a-z0-9_]+(?:-(?:light|medium_light|medium|medium_dark|dark))?$/u;

/** An id of the form an emoji has: nothing else ever reaches a picture's address. */
export const emojiShaped = (id: string | null | undefined): id is string =>
  typeof id === 'string' && ID.test(id);

/** The size under which a mark shows the Flat drawing, which keeps its lines at 16 to 20 px. */
export const FLAT_UNDER = 22;

/** Where the picture of an emoji is for a mark of `size` px; null for what is no emoji's id. */
export function emojiUrl(id: string | null | undefined, size: number): string | null {
  if (!emojiShaped(id)) return null;
  return `/emoji/${size < FLAT_UNDER ? 'flat' : '3d'}/${id}.webp`;
}

/** The emoji's size in a mark, px, by the mark's: about seven tenths of it. */
const BOXES: readonly (readonly [mark: number, box: number])[] = [
  [16, 12],
  [18, 13],
  [20, 14],
  [24, 17],
  [26, 18],
  [28, 20],
  [40, 28],
  [44, 30],
];

/** The emoji's box in a mark of `size` px: by the steps, between two on the line from one to the next. */
export function emojiBox(size: number): number {
  const first = BOXES[0] as (typeof BOXES)[number];
  const last = BOXES[BOXES.length - 1] as (typeof BOXES)[number];
  if (size <= first[0]) return Math.round((size * first[1]) / first[0]);
  if (size >= last[0]) return Math.round((size * last[1]) / last[0]);
  const at = BOXES.findIndex(([mark]) => mark >= size);
  const [m1, b1] = BOXES[at - 1] as (typeof BOXES)[number];
  const [m2, b2] = BOXES[at] as (typeof BOXES)[number];
  return Math.round(b1 + ((b2 - b1) * (size - m1)) / (m2 - m1));
}

/** An id without its tone. */
export const toneless = (id: string): string => id.split('-')[0] ?? id;

/** The tone of an id; null: the one without. */
export function toneOf(id: string): EmojiTone | null {
  const tone = id.split('-')[1];
  return (EMOJI_TONES as readonly string[]).includes(tone ?? '') ? (tone as EmojiTone) : null;
}

/** An emoji in a tone (null: the one without), where it has tones. */
export const inTone = (id: string, tone: EmojiTone | null, toned: boolean): string =>
  toned && tone ? `${toneless(id)}-${tone}` : toneless(id);

/** One emoji of the table. */
export interface Emoji {
  readonly id: string;
  /** Its name, as Unicode's CLDR has it (lower case but for names). */
  readonly name: string;
  /** The words search finds it by besides its name. */
  readonly words: string;
  readonly group: EmojiGroup;
  /** It has skin tones. */
  readonly toned: boolean;
}

/** The table, by group, in order. */
export interface EmojiTable {
  readonly groups: readonly { readonly id: EmojiGroup; readonly emoji: readonly Emoji[] }[];
  /** Every emoji, by id. */
  readonly byId: ReadonlyMap<string, Emoji>;
}

type Row = readonly [id: string, name: string, words: string, toned?: 1];
interface Stored {
  readonly groups: readonly { readonly id: string; readonly emoji: readonly Row[] }[];
}

/** The table as the file has it, read. */
export function readTable(stored: Stored): EmojiTable {
  const byId = new Map<string, Emoji>();
  const groups = stored.groups
    .filter((g): g is Stored['groups'][number] & { id: EmojiGroup } =>
      (EMOJI_GROUPS as readonly string[]).includes(g.id),
    )
    .map((g) => ({
      id: g.id,
      emoji: g.emoji.map(([id, name, words, toned]) => {
        const emoji: Emoji = { id, name, words, group: g.id, toned: toned === 1 };
        byId.set(id, emoji);
        return emoji;
      }),
    }));
  return { groups, byId };
}

let loading: Promise<EmojiTable> | null = null;

/** The table, loaded the first time it is asked for. */
export function loadEmoji(): Promise<EmojiTable> {
  loading ??= import('./table.json').then((m) => readTable(m.default as unknown as Stored));
  return loading;
}

/** The words of a query: what it says, in small letters. */
const wordsOf = (text: string): string[] =>
  text
    .toLocaleLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/**
 * The emoji a query finds: each of its words starts a word of the name or of the search words; those
 * whose name has them come first, in the table's order.
 */
export function findEmoji(table: EmojiTable, query: string): Emoji[] {
  const asked = wordsOf(query);
  if (asked.length === 0) return [];
  const named: Emoji[] = [];
  const meant: Emoji[] = [];
  for (const group of table.groups)
    for (const emoji of group.emoji) {
      const name = wordsOf(emoji.name);
      const all = [...name, ...wordsOf(emoji.words)];
      if (!asked.every((word) => all.some((w) => w.startsWith(word)))) continue;
      if (asked.every((word) => name.some((w) => w.startsWith(word)))) named.push(emoji);
      else meant.push(emoji);
    }
  return [...named, ...meant];
}

/** A name as a title: its first letter in capital (`fox`: Fox). */
export const emojiTitle = (name: string): string => name.charAt(0).toLocaleUpperCase() + name.slice(1);
