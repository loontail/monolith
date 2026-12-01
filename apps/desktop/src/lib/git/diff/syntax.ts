// A diff's code in the editor's colours. Each side of the diff (its unchanged lines with the removed
// ones, and with the added ones) is read as one text by the grammar the editor gives the file
// (workspace/editor/languages.ts) and coloured by the editor's style (`appHighlight`, Rust's
// primitive types as keywords as the editor's `rustPrimitives` does). A diff read whole holds the
// whole file, so each side is that file and a string or a comment over several lines is coloured as
// in the editor; of a diff read in pieces, a run that began in a line that is not shown may be
// coloured wrong. A side is parsed a few milliseconds at a time, so a long diff never holds a frame,
// and the lines are coloured a block at a time as they are drawn, then kept. A chunk of its own,
// with the editor's languages.

import type { Language, LanguageDescription } from '@codemirror/language';
import { highlightTree } from '@lezer/highlight';
import type { DiffRun } from '$lib/components/ui';
import { languageFor, loadLanguage } from '$lib/workspace/editor/languages';
import { appHighlight, isRustPrimitive, RUST_TYPE_NODE } from '$lib/workspace/editor/theme';
import type { Line } from './rows';

type Parser = Language['parser'];
type Tree = ReturnType<Parser['parse']>;

/** A side of a diff: the file before or after the change. */
export type DiffSide = 'old' | 'new';

/** How long the parse works at a time, ms: the rest of the frame is the page's. */
export const SLICE_MS = 5;
/** Steps of the parse between two looks at the clock. */
const STEPS = 64;
/** A side longer than this, in characters, stays plain. */
export const MOST_TEXT = 4_000_000;
/** A line longer than this stays plain: its runs would weigh more than they show. */
export const MOST_LINE = 4_000;
/**
 * Lines coloured together: the style is laid on a range of the tree in one walk, which costs the
 * way down to the range once, not once per line.
 */
const BLOCK = 64;

const NEWLINE = String.fromCharCode(10);

/** The grammar of a diff's file: by its name, then by its first line (`#!`); null: it has none. */
export function grammarOf(path: string, lines: readonly Line[]): LanguageDescription | null {
  const first = lines.find((l) => l.kind !== 'del' && l.new === 1);
  return languageFor(path, first?.text ?? '');
}

/** The parser of a grammar, its chunk loaded; null where it does not load. */
export async function parserOf(grammar: LanguageDescription): Promise<Parser | null> {
  return (await loadLanguage(grammar))?.language.parser ?? null;
}

/** The token of a style's classes: `syn-keyword` is `keyword`; what is not a colour is none. */
function tokenOf(classes: string): string | null {
  for (const name of classes.split(' ')) if (name.startsWith('syn-')) return name.slice(4);
  return null;
}

/**
 * Waits for the next task: the page draws and answers in between. A message, not a timer: timers
 * set from timers wait 4 ms each after a few.
 */
function nextTask(): Promise<void> {
  return new Promise((done) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      done();
    };
    port2.postMessage(null);
  });
}

/** A coloured stretch of a side's text. */
interface Span {
  readonly from: number;
  readonly to: number;
  readonly token: string;
}

/** One side's lines as one text, its tree once it is parsed, and the runs of the lines drawn. */
class SideText {
  readonly lines: Line[] = [];
  /** Where each of its lines starts in the text. */
  readonly starts: number[] = [];
  /** A line's place among the side's, by `Line.at`. */
  readonly index = new Map<number, number>();
  readonly text: string;
  tree: Tree | null = null;
  readonly #runs = new Map<number, readonly DiffRun[] | null>();

  constructor(all: readonly Line[], side: DiffSide) {
    const kind = side === 'old' ? 'del' : 'add';
    let at = 0;
    for (const line of all) {
      if (line.kind !== 'context' && line.kind !== kind) continue;
      this.index.set(line.at, this.lines.length);
      this.lines.push(line);
      this.starts.push(at);
      at += line.text.length + 1;
    }
    this.text = this.lines.map((l) => l.text).join(NEWLINE);
  }

  /** The runs of its `i`th line; null while it is not parsed, or where the line stays plain. */
  runs(i: number, rust: boolean): readonly DiffRun[] | null {
    const tree = this.tree;
    if (!tree) return null;
    if (!this.#runs.has(i)) this.#colour(tree, Math.floor(i / BLOCK) * BLOCK, rust);
    return this.#runs.get(i) ?? null;
  }

  /** Colours the block of lines from `first` on. */
  #colour(tree: Tree, first: number, rust: boolean): void {
    const last = Math.min(this.lines.length, first + BLOCK) - 1;
    const from = this.starts[first] ?? 0;
    const to = (this.starts[last] ?? 0) + (this.lines[last]?.text.length ?? 0);
    const spans: Span[] = [];
    highlightTree(
      tree,
      appHighlight,
      (a, b, classes) => {
        const token = tokenOf(classes);
        if (token) spans.push({ from: a, to: b, token });
      },
      from,
      to,
    );
    // Laid over the style's, which leaves these names plain.
    const primitives: Span[] = [];
    if (rust)
      tree.iterate({
        from,
        to,
        enter: (node) => {
          if (node.name === RUST_TYPE_NODE && isRustPrimitive(this.text.slice(node.from, node.to)))
            primitives.push({ from: node.from, to: node.to, token: 'keyword' });
        },
      });
    const marks = merge(spans, primitives);
    let k = 0;
    for (let i = first; i <= last; i++) {
      const start = this.starts[i] ?? 0;
      const text = this.lines[i]?.text ?? '';
      if (text.length > MOST_LINE) {
        this.#runs.set(i, null);
        continue;
      }
      const end = start + text.length;
      // The marks are in the text's order: what ends before this line is behind for good.
      while (k < marks.length && (marks[k]?.to ?? 0) <= start) k++;
      const runs: DiffRun[] = [];
      let at = start;
      for (let m = marks[k], j = k; m && m.from < end; m = marks[++j]) {
        const [a, b] = [Math.max(m.from, start), Math.min(m.to, end)];
        if (a > at) runs.push({ text: text.slice(at - start, a - start), token: null });
        if (b > a) runs.push({ text: text.slice(a - start, b - start), token: m.token });
        at = Math.max(at, b);
      }
      if (at < end) runs.push({ text: text.slice(at - start), token: null });
      this.#runs.set(i, runs);
    }
  }
}

/** Two lists of marks in the text's order as one; where they overlap, the first one's stands. */
function merge(first: readonly Span[], second: readonly Span[]): readonly Span[] {
  if (second.length === 0) return first;
  const out: Span[] = [];
  let j = 0;
  for (const s of first) {
    for (let o = second[j]; o && o.to <= s.from; o = second[++j]) out.push(o);
    while ((second[j]?.from ?? Infinity) < s.to) j++;
    out.push(s);
  }
  out.push(...second.slice(j));
  return out;
}

/** Parses a text a slice at a time; null when it was stopped, or the grammar failed on it. */
async function parseSliced(parser: Parser, text: string, job: { stopped: boolean }): Promise<Tree | null> {
  try {
    const parse = parser.startParse(text);
    for (;;) {
      const end = performance.now() + SLICE_MS;
      // A step is short: the clock is read every so many.
      for (let step = 1; ; step++) {
        const tree = parse.advance();
        if (tree) return tree;
        if (step % STEPS === 0 && performance.now() >= end) break;
      }
      await nextTask();
      if (job.stopped) return null;
    }
  } catch {
    return null;
  }
}

/** The colours of one diff's lines, one side after the other as each is parsed. */
export class DiffColours {
  readonly path: string;
  readonly #sides: Readonly<Record<DiffSide, SideText>>;
  readonly #rust: boolean;

  constructor(path: string, lines: readonly Line[], grammar: LanguageDescription) {
    this.path = path;
    this.#sides = { new: new SideText(lines, 'new'), old: new SideText(lines, 'old') };
    this.#rust = grammar.name === 'Rust';
  }

  /**
   * Parses the new side, then the old one; `ready` is told as each is done. False: it was stopped
   * (`job.stopped`) before the end.
   */
  async parse(parser: Parser, job: { stopped: boolean }, ready: () => void): Promise<boolean> {
    for (const side of ['new', 'old'] as const) {
      const text = this.#sides[side];
      if (text.lines.length === 0 || text.text.length > MOST_TEXT) continue;
      const tree = await parseSliced(parser, text.text, job);
      if (job.stopped) return false;
      if (!tree) continue;
      text.tree = tree;
      ready();
    }
    return true;
  }

  /**
   * A line's runs on a side (an unchanged line is on both; an added one only on the new, a removed
   * one on the old); null while that side is not parsed, or where the line stays plain. A line whose
   * text is not the one that was parsed (the diff was read again) has none.
   */
  runs(line: Line, side: DiffSide = 'new'): readonly DiffRun[] | null {
    const own = line.kind === 'add' ? 'new' : line.kind === 'del' ? 'old' : side;
    const text = this.#sides[own];
    const i = text.index.get(line.at);
    if (i === undefined || text.lines[i]?.text !== line.text) return null;
    return text.runs(i, this.#rust);
  }
}
