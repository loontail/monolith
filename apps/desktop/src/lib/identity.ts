// Who is who: the colours, letters and signs of accounts, Git and browser profiles, authors and
// hosts. They are data, not theme: the same colour in Black and Fog, never the only carrier (a
// letter and a name stand beside them), and away from the colours of states. Only #rrggbb ever
// reaches a style.

import { emojiShaped } from './emoji';
import { contrast, fromOklch, mix, parseHex, toHex, toOklch, TOKENS, type Rgb } from './palette';
import type { Theme } from './theme.svelte';

/**
 * The palette of AI accounts, browser profiles and projects, in the order of their hues (the core's
 * `mark::COLORS`): what the icon editor offers. White letters read on each at 4.5:1. What each kind
 * takes when it is new is a list of its own, below.
 */
export const IDENTITY_COLORS: readonly { readonly id: string; readonly value: string }[] = [
  { id: 'crimson', value: '#c7454f' },
  { id: 'rust', value: '#b4552d' },
  { id: 'amber', value: '#a7610c' },
  { id: 'ochre', value: '#8e6e0c' },
  { id: 'olive', value: '#6b7230' },
  { id: 'green', value: '#3f7f3a' },
  { id: 'emerald', value: '#178357' },
  { id: 'sea', value: '#2f7d6b' },
  { id: 'teal', value: '#108178' },
  { id: 'cyan', value: '#057e90' },
  { id: 'azure', value: '#017aa5' },
  { id: 'steel', value: '#4a7193' },
  { id: 'blue', value: '#2f6fd0' },
  { id: 'indigo', value: '#5a5fd0' },
  { id: 'violet', value: '#8457c9' },
  { id: 'purple', value: '#9b55bc' },
  { id: 'orchid', value: '#a950a8' },
  { id: 'magenta', value: '#b03f8e' },
  { id: 'plum', value: '#9c3f6f' },
  { id: 'rose', value: '#c2476e' },
  { id: 'stone', value: '#6c6156' },
  { id: 'mauve', value: '#67576a' },
  { id: 'graphite', value: '#4c4d4f' },
  { id: 'slate', value: '#3d4450' },
];

/** The palette's colour of a name it has (`slate`, `blue`); a name it has not is a mistake. */
export function identityTone(id: string): string {
  const found = IDENTITY_COLORS.find((c) => c.id === id);
  if (!found) throw new Error(`no colour ${id} in the palette`);
  return found.value;
}

/** The palette's colour of a stored one, whatever its case; undefined for one it has not. */
export const paletteColor = (stored: string | null | undefined): string | undefined =>
  IDENTITY_COLORS.find((c) => c.value === stored?.toLowerCase())?.value;

/** AI accounts, in the order new ones take them. */
export const AVATAR_COLORS: readonly string[] = [
  '#8457c9', // violet
  '#2f6fd0', // blue
  '#108178', // teal
  '#3d4450', // slate
  '#b03f8e', // magenta
  '#5a5fd0', // indigo
  '#4a7193', // steel
  '#9c3f6f', // plum
];

/** Git profiles, as rings, and browser profiles, as rounded squares. */
export const RING_COLORS: readonly string[] = [
  '#8457c9', // violet
  '#2f6fd0', // blue
  '#12877d', // teal
  '#b03f8e', // magenta
  '#5a5fd0', // indigo
  '#4a7193', // steel
  '#b4552d', // rust
  '#6b7230', // olive
];

/** Authors who are none of the user's profiles, by hash of their e-mail. */
export const AUTHOR_RINGS: readonly string[] = [
  '#b4552d',
  '#2f7d6b',
  '#6b7230',
  '#5a6bd0',
  '#b03f8e',
  '#3f7f3a',
  '#6d5db3',
  '#4a7193',
];

/** The colour a new account takes: the first none of `used` has, else they start over (the core's
 * `next_color`). */
export function nextAccountColor(used: readonly string[]): string {
  const taken = new Set(used.map((c) => c.toLowerCase()));
  const free = AVATAR_COLORS.find((c) => !taken.has(c));
  return free ?? (AVATAR_COLORS[used.length % AVATAR_COLORS.length] as string);
}

/** Colours come from the database: only #rrggbb reaches a style property. */
export function safeColor(value: string, fallback = 'var(--fg-faint)'): string {
  return /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
}

/** The colour of a stored account, slate for anything unusable. */
export const identityColor = (stored: string): string => safeColor(stored, '#3d4450');

/**
 * The signs an AI account, a browser profile or a project can show on its colour instead of its
 * letters, by the groups the icon editor shows them in, in its order. Plain things, never a
 * product's mark. The core keeps the same names in the same order, after `initial`
 * (`monolith_core::mark::GLYPHS`).
 */
// prettier-ignore
export const GLYPH_GROUPS = [
  {
    id: 'work',
    glyphs: [
      'briefcase', 'building', 'landmark', 'library', 'book', 'book-open', 'notebook-pen', 'graduation',
      'school', 'pen-tool', 'pencil', 'ruler', 'calculator', 'presentation', 'chart-line', 'chart-pie',
      'clipboard-list', 'folder', 'file-text', 'archive', 'calendar', 'clock', 'mail', 'inbox', 'send',
      'megaphone', 'handshake', 'users', 'user', 'id-card', 'award', 'target', 'lightbulb', 'flask',
      'microscope', 'telescope', 'atom', 'dna', 'scale', 'gavel', 'stethoscope', 'wallet', 'piggy-bank',
      'banknote', 'coins', 'store', 'shopping-cart', 'shopping-bag', 'package',
    ],
  },
  {
    id: 'places',
    glyphs: [
      'house', 'map', 'map-pin', 'compass', 'globe', 'earth', 'mountain', 'mountain-snow', 'tent', 'castle',
      'factory', 'warehouse', 'hotel', 'hospital', 'tree', 'trees', 'tree-palm', 'waves', 'anchor', 'ship',
      'sailboat', 'plane', 'car', 'bus', 'train-front', 'tram-front', 'bike', 'rocket', 'fuel', 'signpost',
      'route', 'navigation', 'flag', 'fence', 'lamp-desk',
    ],
  },
  {
    id: 'nature',
    glyphs: [
      'sun', 'moon', 'leaf', 'sprout', 'flower', 'flower-2', 'clover', 'tree-deciduous', 'shell', 'feather',
      'bird', 'fish', 'cat', 'dog', 'rabbit', 'turtle', 'snail', 'bug', 'rat', 'squirrel', 'panda',
      'paw-print', 'egg', 'apple', 'cherry', 'citrus', 'grape', 'banana', 'carrot', 'wheat', 'nut',
      'cloud-rain', 'cloud-snow', 'snowflake', 'flame', 'droplet', 'wind', 'rainbow', 'zap', 'sunrise',
      'sunset', 'moon-star', 'star', 'sparkles', 'orbit',
    ],
  },
  {
    id: 'tech',
    glyphs: [
      'code', 'terminal', 'cpu', 'server', 'database', 'cloud', 'hard-drive', 'monitor', 'laptop',
      'smartphone', 'tablet', 'keyboard', 'mouse', 'gamepad-2', 'headphones', 'radio', 'wifi', 'battery',
      'plug', 'cable', 'router', 'satellite', 'satellite-dish', 'bot', 'brain', 'circuit-board',
      'microchip', 'binary', 'braces', 'shield', 'lock', 'key', 'fingerprint', 'scan', 'qr-code', 'layers',
      'box', 'boxes', 'blocks', 'puzzle', 'component', 'workflow', 'network', 'webhook', 'container', 'cog',
      'wrench', 'hammer', 'drill', 'pickaxe', 'construction',
    ],
  },
  {
    id: 'objects',
    glyphs: [
      'coffee', 'cup-soda', 'beer', 'wine', 'pizza', 'cake', 'cookie', 'ice-cream-cone', 'candy', 'popcorn',
      'sandwich', 'soup', 'croissant', 'utensils', 'chef-hat', 'gift', 'palette', 'brush', 'paintbrush',
      'camera', 'film', 'music', 'guitar', 'piano', 'drum', 'mic', 'glasses', 'shirt', 'crown', 'gem',
      'diamond', 'umbrella', 'bell', 'lamp', 'hourglass', 'watch', 'alarm-clock', 'scissors', 'paperclip',
      'pin', 'magnet', 'dice-5', 'trophy', 'medal', 'ticket', 'dumbbell', 'volleyball', 'backpack',
      'luggage', 'sword', 'wand-sparkles', 'ghost', 'skull', 'baby',
    ],
  },
  {
    id: 'symbols',
    glyphs: [
      'heart', 'infinity', 'hash', 'at-sign', 'asterisk', 'circle', 'square', 'triangle', 'hexagon',
      'octagon', 'pentagon', 'shapes', 'bookmark', 'tag', 'check', 'badge-check', 'shield-check', 'smile',
      'laugh', 'thumbs-up', 'hand', 'quote', 'sigma', 'pi', 'omega', 'percent', 'ampersand', 'euro',
      'dollar-sign', 'circle-dot', 'eye', 'recycle', 'radiation', 'biohazard', 'sparkle', 'star-half',
    ],
  },
] as const;

/** A group of the signs. */
export type GlyphGroup = (typeof GLYPH_GROUPS)[number]['id'];

/** Every sign, the letters (`initial`) first: the core's `GLYPHS`. */
export const MARK_GLYPHS = ['initial', ...GLYPH_GROUPS.flatMap((group) => group.glyphs)] as const;
export type MarkGlyph = 'initial' | (typeof GLYPH_GROUPS)[number]['glyphs'][number];

/** A stored sign as one there is; anything else is the letter. */
export const glyphOf = (stored: string | null | undefined): MarkGlyph =>
  (MARK_GLYPHS as readonly string[]).includes(stored ?? '') ? (stored as MarkGlyph) : 'initial';

/**
 * What a mark shows on its colour, as the core keeps it: an emoji, else a sign, else letters (those
 * typed, or without them those of its name).
 */
export interface MarkSign {
  /** `initial`: its letters, or its emoji. */
  readonly glyph: string;
  readonly emoji: string | null;
  readonly letters: string | null;
}

/** Nothing chosen: the letters of its name. */
export const PLAIN_SIGN: MarkSign = { glyph: 'initial', emoji: null, letters: null };

/** The sign of what has one (an account's or a browser profile's view), as a mark takes it. */
export const signOf = (
  of: { glyph?: string | null; emoji?: string | null; letters?: string | null } | null | undefined,
): { glyph: string | null; emoji: string | null; letters: string | null } => ({
  glyph: of?.glyph ?? null,
  emoji: of?.emoji ?? null,
  letters: of?.letters ?? null,
});

/** A mark's sign and its colour (#rrggbb; null: a project without one). */
export interface MarkLook extends MarkSign {
  readonly color: string | null;
}

/** The same sign and colour. */
export const sameLook = (a: MarkLook, b: MarkLook): boolean =>
  a.glyph === b.glyph &&
  (a.emoji ?? null) === (b.emoji ?? null) &&
  (a.letters ?? null) === (b.letters ?? null) &&
  (a.color?.toLowerCase() ?? null) === (b.color?.toLowerCase() ?? null);

/**
 * A sign as the core keeps it (`mark::Sign::check`): with an emoji neither the sign nor letters,
 * with a sign no letters, letters upper case; null for what it refuses (an emoji by its form only).
 */
export function checkedSign(glyph: string, emoji?: string | null, letters?: string | null): MarkSign | null {
  if (!(MARK_GLYPHS as readonly string[]).includes(glyph)) return null;
  if (emoji != null) return emojiShaped(emoji) ? { glyph: 'initial', emoji, letters: null } : null;
  if (glyph !== 'initial') return { glyph, emoji: null, letters: null };
  if (letters == null) return PLAIN_SIGN;
  const chars = [...letters.trim()];
  const ok = chars.length > 0 && chars.length <= 2 && chars.every((ch) => /[\p{L}\p{N}]/u.test(ch));
  return ok ? { glyph, emoji: null, letters: letters.trim().toLocaleUpperCase() } : null;
}

/** How an identity's colour is drawn; every value #rrggbb. */
export interface IdentityMark {
  /**
   * An AI account's or a browser profile's fill, from the top left to the bottom right: a neighbour
   * hue a little lighter, the colour, a deeper shade of it. White reads on each, so on every point
   * between them too (mixed in sRGB, none is lighter than the lighter of its ends). The same in both
   * themes.
   */
  readonly fill: readonly [string, string, string];
  /** A Git profile's or an author's ring, from the top left to the bottom right. */
  readonly ring: readonly [string, string];
  /** Inside the ring, by theme: a tint of the colour, and the initials in a shade of it. */
  readonly inside: Readonly<Record<Theme, { readonly ground: string; readonly ink: string }>>;
}

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];

/** A colour as it is shown: whole channels. */
const shown = (rgb: Rgb): Rgb => parseHex(toHex(rgb)) ?? BLACK;

/** White letters read on a ground. */
const whiteReads = (ground: Rgb): boolean => contrast(WHITE, ground) >= 4.5;

/** As much darker, all channels scaled down alike, as white letters on it take. */
function deepened(rgb: Rgb): Rgb {
  for (let part = 1; part > 0; part -= 0.01) {
    const darker = shown([rgb[0] * part, rgb[1] * part, rgb[2] * part]);
    if (whiteReads(darker)) return darker;
  }
  return BLACK;
}

/**
 * The colour `shift` off `lightness` in OKLCH, or as much darker, in steps of 0.005, as white letters
 * on it take.
 */
function underWhite(lightness: number, shift: number, chroma: number, hue: number): Rgb {
  for (let step = shift; lightness + step > 0; step -= 0.005) {
    const color = fromOklch(lightness + step, chroma, hue);
    if (whiteReads(color)) return color;
  }
  return BLACK;
}

/**
 * A shade of `rgb` from `start` of the way to `to`, and further in steps of 0.02 until it has 4.5:1
 * on `ground`.
 */
function inkOver(rgb: Rgb, to: Rgb, start: number, ground: Rgb): Rgb {
  for (let share = start; share <= 1.0001; share += 0.02) {
    const shade = shown(mix(rgb, to, share));
    if (contrast(shade, ground) >= 4.5) return shade;
  }
  return to;
}

/**
 * Inside a ring: how much of the colour its tint has over the theme's card, and where its initials
 * start on their way from the colour, and towards what.
 */
const INSIDE: Readonly<Record<Theme, { tint: number; ink: number; toward: Rgb }>> = {
  dark: { tint: 0.22, ink: 0.8, toward: WHITE },
  light: { tint: 0.14, ink: 0.3, toward: BLACK },
};

const identityMarks = new Map<string, IdentityMark>();

/**
 * How an identity of a colour is drawn. Its fill: at the top left the hue 25° on in OKLCH and 0.06
 * lighter, or less where white would not read; the colour itself, deepened where white does not read
 * on it (the rings' teal); at the bottom right 6° back and 0.08 darker. Its ring: 25° on and 0.08
 * lighter to 6° back and 0.04 darker, around a tint of the colour over the theme's card with the
 * initials in a shade of it at 4.5:1. Opaque, so the same on every ground; whatever is stored that is
 * not #rrggbb draws as slate.
 */
export function identityMark(color: string): IdentityMark {
  const known = identityMarks.get(color);
  if (known) return known;
  const rgb = parseHex(identityColor(color)) ?? [61, 68, 80];
  const [lightness, chroma, hue] = toOklch(rgb);
  const fill = [
    underWhite(lightness, 0.06, chroma, hue + 25),
    whiteReads(rgb) ? rgb : deepened(rgb),
    underWhite(lightness, -0.08, chroma * 0.92, hue - 6),
  ];
  const ring = [fromOklch(lightness + 0.08, chroma, hue + 25), fromOklch(lightness - 0.04, chroma, hue - 6)];
  const inside = (theme: Theme) => {
    const { tint, ink, toward } = INSIDE[theme];
    const ground = shown(mix(parseHex(TOKENS[theme].card) ?? BLACK, rgb, tint));
    return { ground: toHex(ground), ink: toHex(inkOver(rgb, toward, ink, ground)) };
  };
  const [from, mid, to] = fill.map(toHex) as [string, string, string];
  const [start, end] = ring.map(toHex) as [string, string];
  const mark: IdentityMark = {
    fill: [from, mid, to],
    ring: [start, end],
    inside: { dark: inside('dark'), light: inside('light') },
  };
  identityMarks.set(color, mark);
  return mark;
}

/** A stable number from a text (FNV-1a): the same author always gets the same ring. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (const ch of text) {
    h ^= ch.codePointAt(0) ?? 0;
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** An author's ring: by e-mail, case aside (or by name, where Git gave no address). */
export function ringColor(email: string): string {
  return AUTHOR_RINGS[hash(email.trim().toLowerCase()) % AUTHOR_RINGS.length] as string;
}

// ---- A picture made from an e-mail ----

/** The side of the square a made picture is drawn in, units. */
export const PICTURE_BOX = 80;

/** A shape of a made picture, in a square of `PICTURE_BOX` units; every colour #rrggbb. */
export type PictureShape =
  | {
      readonly kind: 'square';
      /** Its middle. */
      readonly cx: number;
      readonly cy: number;
      readonly side: number;
      /** Turned about its middle, degrees. */
      readonly angle: number;
      readonly fill: string;
    }
  | {
      readonly kind: 'circle';
      readonly cx: number;
      readonly cy: number;
      readonly r: number;
      readonly fill: string;
    }
  | {
      readonly kind: 'bar';
      /** Its top edge, before it is turned about the square's middle. */
      readonly y: number;
      readonly height: number;
      readonly angle: number;
      readonly fill: string;
    };

/** A picture made from an e-mail: a ground and three shapes over it, the last on top. */
export interface IdentityPicture {
  readonly ground: string;
  readonly shapes: readonly PictureShape[];
}

/** The hues of the states (amber, green, red): no tone of a picture goes near them. */
const STATE_HUES = (['attention-fill', 'ok-fill', 'error-fill'] as const).map(
  (token) => toOklch(parseHex(TOKENS.dark[token]) ?? BLACK)[2],
);

/** Degrees between two hues. */
const hueGap = (a: number, b: number): number => Math.abs(((((a - b) % 360) + 540) % 360) - 180);

/** A stream of numbers in [0, 1) from a seed (mulberry32): the same seed, the same stream. */
function stream(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The tones of a picture of a colour, in OKLCH: its deep shade, the colour, a lighter neighbour 28°
 * along, a pale one 20° back, and a far neighbour 50° along, or 35° or 20° where that keeps it off
 * the states' hues (the way `way` first, then the other).
 */
function pictureTones(rgb: Rgb, way: 1 | -1): { deep: Rgb; main: Rgb; lifted: Rgb; pale: Rgb; far: Rgb } {
  const [lightness, chroma, hue] = toOklch(rgb);
  const offStates = (turn: number) => Math.min(...STATE_HUES.map((state) => hueGap(hue + turn, state)));
  const turns = [50, 35, 20].flatMap((turn) => [turn * way, -turn * way]);
  const farTurn =
    turns.find((turn) => offStates(turn) >= 18) ??
    turns.reduce((best, turn) => (offStates(turn) > offStates(best) ? turn : best));
  const along = Math.sign(farTurn);
  return {
    deep: fromOklch(lightness - 0.13, chroma * 0.95, hue - 8 * along),
    main: rgb,
    lifted: fromOklch(Math.min(0.8, lightness + 0.13), chroma * 0.9, hue + 28 * along),
    pale: fromOklch(Math.min(0.9, lightness + 0.3), chroma * 0.5, hue - 20 * along),
    far: fromOklch(lightness + 0.03, chroma, hue + farTurn),
  };
}

const round = (n: number) => Math.round(n * 10) / 10;

/** Whether a point of the square is in a shape. */
function holds(shape: PictureShape, x: number, y: number): boolean {
  const turned = (cx: number, cy: number, angle: number): [number, number] => {
    const a = (-angle * Math.PI) / 180;
    const dx = x - cx;
    const dy = y - cy;
    return [dx * Math.cos(a) - dy * Math.sin(a), dx * Math.sin(a) + dy * Math.cos(a)];
  };
  if (shape.kind === 'circle') return (x - shape.cx) ** 2 + (y - shape.cy) ** 2 <= shape.r ** 2;
  if (shape.kind === 'square') {
    const [dx, dy] = turned(shape.cx, shape.cy, shape.angle);
    return Math.abs(dx) <= shape.side / 2 && Math.abs(dy) <= shape.side / 2;
  }
  const middle = PICTURE_BOX / 2;
  const [, dy] = turned(middle, middle, shape.angle);
  return dy + middle >= shape.y && dy + middle <= shape.y + shape.height;
}

/**
 * How much of what a round avatar shows each layer has, the ground first: the share of a grid of
 * points in the inscribed circle where it is the top one.
 */
function shares(shapes: readonly PictureShape[]): number[] {
  const counts = Array<number>(shapes.length + 1).fill(0);
  let all = 0;
  const middle = PICTURE_BOX / 2;
  for (let i = 0; i < 16; i++)
    for (let j = 0; j < 16; j++) {
      const x = (i + 0.5) * (PICTURE_BOX / 16);
      const y = (j + 0.5) * (PICTURE_BOX / 16);
      if ((x - middle) ** 2 + (y - middle) ** 2 > middle ** 2) continue;
      all++;
      let top = 0;
      shapes.forEach((shape, k) => {
        if (holds(shape, x, y)) top = k + 1;
      });
      counts[top] = (counts[top] ?? 0) + 1;
    }
  return counts.map((n) => n / (all || 1));
}

/** The least share of the round avatar the ground and each shape keep, by layer. */
const LEAST = [0.1, 0.12, 0.1, 0.05];

/** One laying out of the shapes, by the numbers of `next`. */
function layOut(next: () => number, tones: ReturnType<typeof pictureTones>): IdentityPicture {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T;
  const span = (from: number, to: number) => from + next() * (to - from);
  const deepGround = next() < 0.5;
  const ground = deepGround ? tones.deep : tones.main;
  // The square and the circle take two of the strong tones, the third shape a light one.
  const strong = [deepGround ? tones.main : tones.deep, tones.lifted, tones.far];
  const squareFill = pick(strong);
  const left = strong.filter((tone) => tone !== squareFill);
  const circleFill = pick(left);
  const lightFill =
    squareFill === tones.lifted || circleFill === tones.lifted
      ? tones.pale
      : pick([tones.pale, tones.lifted]);
  const middle = PICTURE_BOX / 2;
  const square: PictureShape = {
    kind: 'square',
    cx: round(span(22, 58)),
    cy: round(span(22, 58)),
    side: round(span(42, 58)),
    angle: Math.round(span(8, 82)),
    fill: toHex(squareFill),
  };
  const at = span(0, 2 * Math.PI);
  const off = span(8, 26);
  const circle: PictureShape = {
    kind: 'circle',
    cx: round(middle + off * Math.cos(at)),
    cy: round(middle + off * Math.sin(at)),
    r: round(span(14, 22)),
    fill: toHex(circleFill),
  };
  let third: PictureShape;
  if (next() < 0.65) {
    const height = round(span(8, 12));
    third = {
      kind: 'bar',
      y: round(middle + span(-14, 14) - height / 2),
      height,
      angle: Math.round(span(-60, 60)),
      fill: toHex(lightFill),
    };
  } else {
    const dotAt = span(0, 2 * Math.PI);
    const dotOff = span(10, 22);
    third = {
      kind: 'circle',
      cx: round(middle + dotOff * Math.cos(dotAt)),
      cy: round(middle + dotOff * Math.sin(dotAt)),
      r: round(span(6, 9)),
      fill: toHex(lightFill),
    };
  }
  const shapes = next() < 0.5 ? [square, circle, third] : [circle, square, third];
  return { ground: toHex(ground), shapes };
}

const pictures = new Map<string, IdentityPicture>();

/**
 * The picture an e-mail makes in a colour (a Git profile's, or an author's `ringColor`): on the
 * colour's deep shade or the colour itself, a turned square, a circle and a bar or a dot in other
 * tones of it, within 60° of its hue and away from the states' hues; where each lies, how large and
 * how turned comes from the e-mail, case aside. Layouts that leave the ground or a shape hardly seen
 * in a round avatar are passed over. Opaque, the same in both themes, the same on every computer;
 * nothing is kept. Whatever is stored that is not #rrggbb draws as slate.
 */
export function identityPicture(email: string, color: string): IdentityPicture {
  const key = email.trim().toLowerCase();
  const id = `${color}|${key}`;
  const known = pictures.get(id);
  if (known) return known;
  const seed = hash(key);
  const tones = pictureTones(parseHex(identityColor(color)) ?? [61, 68, 80], seed & 1 ? 1 : -1);
  let picture = layOut(stream(seed), tones);
  for (let attempt = 1; attempt < 8; attempt++) {
    const seen = shares(picture.shapes);
    if (seen.every((share, layer) => share >= (LEAST[layer] ?? 0))) break;
    picture = layOut(stream(seed + attempt * 0x9e3779b9), tones);
  }
  pictures.set(id, picture);
  return picture;
}

/** White or near-black letters, whichever reads better on a #rrggbb ground. */
export function inkOn(color: string): '#ffffff' | '#14181c' {
  const ground = parseHex(color);
  if (!ground) return '#ffffff';
  return contrast([255, 255, 255], ground) >= contrast([20, 24, 28], ground) ? '#ffffff' : '#14181c';
}

/**
 * A colour as the ground of letters: where none read on it (the rings' teal), as much darker as it
 * takes for white ones.
 */
export function letterGround(color: string): string {
  const rgb = parseHex(color);
  const ink = parseHex(inkOn(color));
  if (!rgb || !ink || contrast(ink, rgb) >= 4.5) return color;
  for (let part = 0.99; part > 0; part -= 0.01) {
    const darker: Rgb = [Math.round(rgb[0] * part), Math.round(rgb[1] * part), Math.round(rgb[2] * part)];
    if (contrast([255, 255, 255], darker) >= 4.5)
      return `#${darker.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  }
  return color;
}

/** One or two letters for a mark: the first letters of the first two words. */
export function initials(label: string): string {
  const words = label
    .trim()
    .split(/[\s._-]+/u)
    .filter(Boolean);
  const letters = words.slice(0, 2).map((w) => [...w][0] ?? '');
  const text = letters.join('').toLocaleUpperCase();
  return text === '' ? '?' : text;
}

/** The kinds of Git hosts; Gitea stands for Forgejo too, `ssh` for any other server. */
export type HostKind = 'github' | 'gitlab' | 'bitbucket' | 'gitea' | 'azureDevops' | 'ssh';

const HOST_LETTERS: Readonly<Record<HostKind, string>> = {
  github: 'G',
  gitlab: 'L',
  bitbucket: 'B',
  gitea: 'F',
  azureDevops: 'A',
  ssh: 'S',
};

/** The letter that stands for a Git host (there are no host logos). */
export const hostLetter = (kind: HostKind): string => HOST_LETTERS[kind];
