// A commit's body as blocks to show at any width: git and editors wrap a message at a fixed column
// (72 most often), and those breaks are no part of what it says. A line that was wrapped because its
// next word would not have fitted joins the next; a line that stops short of the column was ended on
// purpose and keeps its break. Lists, quotes, tables and code keep their shape. Pure.
//
// The wrap column is read from the message itself: its longest line of words (a lone address or path
// does not count, nor code). A message whose lines are all short was never wrapped: every break stays.

/** How a block stands from the one before: after a blank line, or on the next line. */
export type Gap = 'para' | 'line';

export type Block =
  /** Words; each of `lines` is a line of its own (a break kept), already joined where it was wrapped. */
  | { kind: 'text'; lines: string[]; gap: Gap }
  /** An item of a list: its marker as written ("-", "•", "3."), its words as `text`'s. */
  | { kind: 'item'; marker: string; ordered: boolean; lines: string[]; gap: Gap }
  /** Code, as written: a fenced block's lines, or lines indented by four spaces or a tab. */
  | { kind: 'code'; text: string; gap: Gap }
  /** Lines quoted with ">", as written. */
  | { kind: 'quote'; lines: string[]; gap: Gap };

/** A message whose wrap column is less than this was never wrapped. */
const LEAST_WRAP = 50;

const FENCE = /^\s{0,3}(```|~~~)/u;
const ITEM = /^(\s{0,3})([-*+•]|\d{1,3}[.)])\s+/u;
const QUOTE = /^\s*>/u;
const TABLE = /^\s*\|/u;
const INDENTED = /^(?: {4}|\t)/u;
/** A line of a trailer's kind: "Refs: #412", "Signed-off-by: …". */
const KEY_VALUE = /^[A-Z][A-Za-z0-9-]*: \S/u;
/** A line that ends in a hard break: two spaces or more, or a backslash. */
const HARD = /(?: {2,}|\\)$/u;

const segmenter =
  typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

/** How many characters a reader sees in `text`: an emoji or a letter with its marks is one. */
function graphemes(text: string): number {
  return segmenter ? [...segmenter.segment(text)].length : [...text].length;
}

interface Line {
  /** As written, without the whitespace at its end (and a backslash of a hard break). */
  text: string;
  /** It ends in a hard break. */
  hard: boolean;
}

type Kind = 'blank' | 'item' | 'quote' | 'table' | 'prose';

function kindOf(text: string): Kind {
  if (text.trim() === '') return 'blank';
  if (ITEM.test(text)) return 'item';
  if (QUOTE.test(text)) return 'quote';
  if (TABLE.test(text)) return 'table';
  return 'prose';
}

/** Its leading spaces, a tab as four. */
function indentOf(text: string): number {
  let n = 0;
  for (const c of text) {
    if (c === ' ') n++;
    else if (c === '\t') n += 4;
    else break;
  }
  return n;
}

const firstWord = (text: string): string => text.trim().split(/\s+/u)[0] ?? '';

/** A line of words: it has a space after its first character (a lone address or path has none). */
const wordy = (text: string): boolean => /\s/u.test(text.trim().slice(1));

/** Splits a message into lines, each marked where it ends in a hard break; no blank lines at its ends. */
function linesOf(message: string): Line[] {
  const lines = message
    .replace(/\r\n?/gu, '\n')
    .split('\n')
    .map((raw) => {
      const hard = HARD.test(raw);
      let text = raw.trimEnd();
      if (hard && text.endsWith('\\') && !text.endsWith('\\\\')) text = text.slice(0, -1).trimEnd();
      return { text, hard };
    });
  while (lines.length > 0 && lines[0]?.text.trim() === '') lines.shift();
  while (lines.length > 0 && lines.at(-1)?.text.trim() === '') lines.pop();
  return lines;
}

/** The column the message was wrapped at: its longest line of words or of a list's item. */
function wrapColumn(lines: readonly Line[], code: ReadonlySet<number>): number {
  let most = 0;
  lines.forEach((line, i) => {
    if (code.has(i)) return;
    const kind = kindOf(line.text);
    if ((kind === 'prose' || kind === 'item') && wordy(line.text))
      most = Math.max(most, graphemes(line.text));
  });
  return most;
}

/** The lines that are code: fenced (the fences too), or an indented run after a blank line. */
function codeLines(lines: readonly Line[]): Set<number> {
  const code = new Set<number>();
  /** The column the words of the last item start at, while a list runs. */
  let item: number | null = null;
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i]?.text ?? '';
    const fence = FENCE.exec(text);
    if (fence) {
      const mark = fence[1] ?? '```';
      code.add(i);
      for (i++; i < lines.length; i++) {
        code.add(i);
        if ((lines[i]?.text ?? '').trimStart().startsWith(mark)) break;
      }
      item = null;
      continue;
    }
    const start = ITEM.exec(text);
    if (start) item = start[0].length;
    else if (kindOf(text) !== 'blank' && indentOf(text) < 2) item = null;
    const after = i === 0 || (lines[i - 1]?.text.trim() ?? '') === '';
    if (!after || !INDENTED.test(text) || text.trim() === '') continue;
    // An indented run after a blank line, unless it goes on with an item of a list above it.
    let end = i;
    while (end < lines.length && (INDENTED.test(lines[end]?.text ?? '') || lines[end]?.text.trim() === ''))
      end++;
    while (end > i && lines[end - 1]?.text.trim() === '') end--;
    const run = lines.slice(i, end);
    const least = Math.min(...run.filter((l) => l.text.trim() !== '').map((l) => indentOf(l.text)));
    if (item !== null && least < item + 4) continue;
    for (let k = i; k < end; k++) code.add(k);
    i = end - 1;
  }
  return code;
}

/** Takes off a code block's indent: four spaces or a tab, as far as each line has it. */
const unindent = (text: string): string => text.replace(/^(?: {1,4}|\t)/u, '');

/**
 * The blocks of a commit's body, its trailers, co-authors and comment lines already apart: the
 * lines git or an editor wrapped joined again, every other break kept.
 */
export function messageBlocks(message: string): Block[] {
  const lines = linesOf(message);
  const code = codeLines(lines);
  const column = wrapColumn(lines, code);
  const wrapped = column >= LEAST_WRAP;
  const blocks: Block[] = [];
  let gap: Gap = 'line';
  /** The block lines are added to, while they go on with it. */
  let open: Block | null = null;

  /** Line `a` was wrapped before the first word of `b`: that word would not have fitted. */
  const fits = (a: Line, b: string): boolean =>
    !wrapped || graphemes(a.text) + 1 + graphemes(firstWord(b)) <= column - 2;
  const keyValue = (text: string) => KEY_VALUE.test(text.trim());
  /** Adds `text` to the last line of `block`: with a space, or none after a word's hyphen. */
  const join = (block: { lines: string[] }, text: string) => {
    const last = block.lines.at(-1) ?? '';
    const words = text.trim();
    block.lines[block.lines.length - 1] =
      /\p{L}-$/u.test(last) && /^\p{L}/u.test(words) ? last + words : `${last} ${words}`;
  };
  const push = (block: Block) => {
    blocks.push(block);
    gap = 'line';
    open = block;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as Line;
    const prev = i > 0 ? (lines[i - 1] as Line) : null;
    if (code.has(i)) {
      // A fence or an indented run: its lines as written, the fences left out.
      const run: string[] = [];
      const fenced = FENCE.test(line.text);
      let k = i;
      if (fenced) {
        const mark = FENCE.exec(line.text)?.[1] ?? '```';
        for (k = i + 1; k < lines.length && code.has(k); k++) {
          const text = lines[k]?.text ?? '';
          if (text.trimStart().startsWith(mark)) {
            k++;
            break;
          }
          run.push(text);
        }
      } else {
        for (; k < lines.length && code.has(k) && !FENCE.test(lines[k]?.text ?? ''); k++)
          run.push(unindent(lines[k]?.text ?? ''));
      }
      push({ kind: 'code', text: run.join('\n'), gap });
      open = null;
      i = k - 1;
      continue;
    }
    const kind = kindOf(line.text);
    if (kind === 'blank') {
      gap = 'para';
      open = null;
      continue;
    }
    const current = open as Block | null;
    const goesOn = prev !== null && current !== null && !prev.hard;
    if (kind === 'item') {
      const start = ITEM.exec(line.text);
      const marker = start?.[2] ?? '-';
      push({
        kind: 'item',
        marker,
        ordered: /\d/u.test(marker),
        lines: [line.text.slice(start?.[0].length ?? 0).trim()],
        gap,
      });
      continue;
    }
    if (kind === 'quote') {
      if (current?.kind === 'quote') current.lines.push(line.text);
      else push({ kind: 'quote', lines: [line.text], gap });
      continue;
    }
    if (current?.kind === 'item' && prev) {
      // An item's next line: indented, it is the item's; at the margin, the item's where the item
      // was wrapped there, else a line after the list.
      const indented = indentOf(line.text) >= 2 && kind === 'prose';
      if (indented && !prev.hard) {
        join(current, line.text);
        continue;
      }
      if (kind === 'prose' && goesOn && !keyValue(line.text) && !fits(prev, line.text)) {
        join(current, line.text);
        continue;
      }
      if (indented) {
        current.lines.push(line.text.trim());
        continue;
      }
      push({ kind: 'text', lines: [line.text], gap });
      continue;
    }
    if (current?.kind === 'text' && prev) {
      const breaks =
        prev.hard ||
        kindOf(prev.text) === 'table' ||
        kind === 'table' ||
        keyValue(line.text) ||
        fits(prev, line.text);
      if (breaks) current.lines.push(line.text);
      else join(current, line.text);
      continue;
    }
    push({ kind: 'text', lines: [line.text], gap });
  }
  return blocks;
}
