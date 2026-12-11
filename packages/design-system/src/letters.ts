// How wide letters are drawn, for marks that must hold them (`ProfileRing`, the graph's authors).
// A table, not a measurement: a font that is still on its way would measure wrong, and rows of a
// graph have hundreds of rings.

/** In em of the 600 weight of Geist, rounded up: the letters that are not about as wide as most. */
const WIDTHS: ReadonlyMap<string, number> = new Map(
  (
    [
      [0.3, 'IІіilj'],
      [0.45, 'fгrt'],
      [0.55, 'ГΓ'],
      [0.6, 'EFJLTYZЕТЈŁΕΖΞΣΤΥ?'],
      [0.75, 'GNOQØИЛОЦЭЄΗΘΝΟΠΩ'],
      [0.8, 'ΦДЂЋЪфыѢΨ'],
      [0.85, 'wшю'],
      [0.9, 'MmМФЫщњљΜ@'],
      [1, 'WÆæЖЮШж'],
      [1.05, 'Щ'],
      [1.1, 'ŒœЉЊ'],
    ] as const
  ).flatMap(([width, letters]) => [...letters].map((letter) => [letter, width] as const)),
);
const LARGE = 0.7;
const SMALL = 0.61;
/** An ideograph, or a letter of a script whose widths are not known here. */
const SQUARE = 1;
const PICTURE = 1.4;

/** About how wide a letter is, in em. */
export function letterWidth(letter: string): number {
  // Without its accents, which stand over it.
  const base = [...letter.normalize('NFD')][0] ?? '';
  const known = WIDTHS.get(base);
  if (known !== undefined) return known;
  if (/\p{Extended_Pictographic}/u.test(base)) return PICTURE;
  if (!/[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\d]/u.test(base)) return SQUARE;
  return base === base.toLocaleLowerCase() && !/\d/.test(base) ? SMALL : LARGE;
}

/**
 * How much letters of `text` px are narrowed to stand in a ring of `size` px: 1 where they fit as
 * they are. They may touch the ring, not leave it.
 */
export function ringFit(letters: readonly string[], size: number, text: number): number {
  return Math.min(
    1,
    (size - 2) / (letters.reduce((sum, letter) => sum + letterWidth(letter), 0) * text || 1),
  );
}
