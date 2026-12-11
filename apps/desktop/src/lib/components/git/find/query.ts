// The words of Find's field that set a filter instead of being looked for: `author:`, `date:`,
// `branch:` and `@` (an author) at the start of a word, and what follows them up to a space. The
// word the caret is in opens the list of its filter at it; picked, the word goes and the filter is a
// chip before the field. None of them is looked for in the commits. Pure.

export type Qualifier = 'author' | 'date' | 'branch';

/** The words, as they are typed (any case), and the filter each sets. */
export const QUALIFIERS: readonly { readonly word: string; readonly kind: Qualifier }[] = [
  { word: 'author:', kind: 'author' },
  { word: 'date:', kind: 'date' },
  { word: 'branch:', kind: 'branch' },
  { word: '@', kind: 'author' },
];

/** The word a filter is typed with in the field: "author:". */
export const wordOf = (kind: Qualifier): string => `${kind}:`;

/** A filter's word the caret is in: its kind, what follows it, and where the word stands. */
export interface TypedFilter {
  readonly kind: Qualifier;
  /** What is typed after its word, up to the caret's word's end. */
  readonly query: string;
  /** Where the word starts and ends in the text. */
  readonly start: number;
  readonly end: number;
}

const PREFIX = /(?:^|\s)(author:|date:|branch:|@)(\S*)$/iu;
const ANY = /(^|\s)(?:author:|date:|branch:|@)\S*/giu;

/** The filter's word the caret is in (from its word up to the caret); null: none. */
export function typedAt(text: string, caret: number): TypedFilter | null {
  const before = text.slice(0, caret);
  const found = PREFIX.exec(before);
  if (!found) return null;
  const word = found[1]?.toLowerCase() ?? '';
  const kind = QUALIFIERS.find((q) => q.word === word)?.kind;
  if (!kind) return null;
  const after = /^\S*/u.exec(text.slice(caret))?.[0] ?? '';
  const start = caret - word.length - (found[2]?.length ?? 0);
  return { kind, query: `${found[2] ?? ''}${after}`, start, end: caret + after.length };
}

/**
 * What is looked for in the commits: the text without the filters' words. Text without them is as
 * it was typed, its spaces too (a regular expression counts them).
 */
export function searchedOf(text: string): string {
  if (!new RegExp(ANY.source, 'iu').test(text)) return text;
  return text.replace(ANY, '$1').replace(/\s+/gu, ' ').trim();
}

/** The text without a filter's word, and where the caret stands then. */
export function withoutWord(text: string, word: TypedFilter): { text: string; caret: number } {
  let before = text.slice(0, word.start);
  let after = text.slice(word.end);
  // One space between what stays, none at the start.
  if (before.endsWith(' ') && (after.startsWith(' ') || after === '')) after = after.replace(/^ +/u, '');
  if (before.trim() === '') before = '';
  return { text: `${before}${after}`, caret: before.length };
}

/** The text with a filter's word typed at the caret (a space before it where a word ends there). */
export function withWord(text: string, caret: number, kind: Qualifier): { text: string; caret: number } {
  const before = text.slice(0, caret);
  const gap = before === '' || /\s$/u.test(before) ? '' : ' ';
  const typed = `${before}${gap}${wordOf(kind)}`;
  return { text: `${typed}${text.slice(caret)}`, caret: typed.length };
}
