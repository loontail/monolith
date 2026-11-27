// Hidden and zero-width characters made visible (BT-06, brief 8.4: a card shows the complete
// request). A tool input keeps every character as the CLI sent it; what a card, a diff or the
// JSON view shows replaces each hidden one with a token such as ⟨U+202E⟩, so a bidi override
// cannot reorder a command and a zero-width character cannot hide in a path. The set is the
// one the runtime uses for `hiddenCharacters` (Rust `stream::hidden`): both are tested
// against fixtures/unicode/hidden-chars.json. Tab, LF and CR stay as they are.

/** Inclusive code point ranges (the fixture's, in the same order). */
export const HIDDEN_RANGES: readonly (readonly [number, number])[] = [
  [0x00, 0x08],
  [0x0b, 0x0c],
  [0x0e, 0x1f],
  [0x7f, 0x9f],
  [0xad, 0xad],
  [0x34f, 0x34f],
  [0x61c, 0x61c],
  [0x115f, 0x1160],
  [0x17b4, 0x17b5],
  [0x180b, 0x180f],
  [0x200b, 0x200f],
  [0x2028, 0x202e],
  [0x2060, 0x2064],
  [0x2066, 0x206f],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0d],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xfff9, 0xfffb],
  [0x1d173, 0x1d17a],
  [0xe0000, 0xe007f],
  [0xe0100, 0xe01ef],
];

/** One character class over the same ranges, by code point: global, and one for tests. */
const CLASS = `[${HIDDEN_RANGES.map(([a, b]) => (a === b ? esc(a) : `${esc(a)}-${esc(b)}`)).join('')}]`;
const PATTERN = new RegExp(CLASS, 'gu');
const ANY = new RegExp(CLASS, 'u');

function esc(cp: number): string {
  return `\\u{${cp.toString(16)}}`;
}

export function isHidden(cp: number): boolean {
  for (const [a, b] of HIDDEN_RANGES) {
    if (cp < a) return false;
    if (cp <= b) return true;
  }
  return false;
}

/** The token a hidden character shows as: ⟨U+202E⟩. */
export function token(cp: number): string {
  return `⟨U+${cp.toString(16).toUpperCase().padStart(4, '0')}⟩`;
}

/** The text holds a hidden character. */
export function hasHidden(text: string): boolean {
  return ANY.test(text);
}

/** The text with each hidden character replaced by its token. */
export function visibleText(text: string): string {
  if (!hasHidden(text)) return text;
  return text.replace(PATTERN, (ch) => token(ch.codePointAt(0) ?? 0));
}

/**
 * The text as one line: hidden characters and line breaks as tokens, for a name in a row or a part of
 * a tooltip, where a line break of its own could pass for another line of what is said.
 */
export function visibleLine(text: string): string {
  return visibleText(text).replace(/[\n\r]/gu, (ch) => token(ch.codePointAt(0) ?? 0));
}

export interface TextPart {
  text: string;
  /** A token standing for a hidden character (the view marks it). */
  hidden: boolean;
}

/** The text split into plain parts and tokens, for a view that marks the tokens. */
export function visibleParts(text: string): TextPart[] {
  if (!hasHidden(text)) return [{ text, hidden: false }];
  const parts: TextPart[] = [];
  let at = 0;
  for (const m of text.matchAll(PATTERN)) {
    const i = m.index ?? 0;
    if (i > at) parts.push({ text: text.slice(at, i), hidden: false });
    parts.push({ text: token(m[0].codePointAt(0) ?? 0), hidden: true });
    at = i + m[0].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at), hidden: false });
  return parts;
}

/** Any string in a JSON value (keys included) holds a hidden character. */
export function valueHasHidden(value: unknown, depth = 0): boolean {
  if (depth > 64) return false;
  if (typeof value === 'string') return hasHidden(value);
  if (Array.isArray(value)) return value.some((v) => valueHasHidden(v, depth + 1));
  if (value !== null && typeof value === 'object')
    return Object.entries(value).some(([k, v]) => hasHidden(k) || valueHasHidden(v, depth + 1));
  return false;
}

/** How a token of a hidden character is drawn in a code block's runs (as `VisibleText` draws it). */
export const HIDDEN_RUN = 'mx-px rounded-xs bg-attention-fill/15 px-0.5 text-attention';

/**
 * The lines of a text as a code block's runs, every hidden character a marked token: a request's
 * JSON shown in full, with nothing that reorders or hides a part of it.
 */
export function visibleRuns(text: string): { text: string; cls: string | null }[][] {
  return text
    .split('\n')
    .map((line) =>
      visibleParts(line).map((part) => ({ text: part.text, cls: part.hidden ? HIDDEN_RUN : null })),
    );
}
