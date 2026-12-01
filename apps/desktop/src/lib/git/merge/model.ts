// The merge tool's model, pure. A file in conflict is two sides, A (current) and B (incoming),
// each its whole text with a hunk for every conflict, and the output: what merged, and in each
// conflict's place what is picked of its two hunks (the lines of the side picked first, then the
// other's) or what was typed there. With nothing picked or typed a conflict is a hole: one empty
// line of the output, which Save waits for. Lines are kept without their breaks; the output has the
// file's own (`eol`) and ends with one where the file does.

import type { MergeText } from '../api';

export type Side = 'a' | 'b';

/** Lines `[from, to)` of a text. */
export interface Lines {
  readonly from: number;
  readonly to: number;
}

/** One conflict: its hunk in A and in B. */
export interface Conflict {
  readonly a: Lines;
  readonly b: Lines;
}

/** A side's text, line by line. */
export interface SideText {
  readonly lines: readonly string[];
  /** Its last line ends with a line break. */
  readonly ends: boolean;
}

/** The merged file in order: what merged, and the conflicts by their number. */
export type Piece =
  | { readonly kind: 'clean'; readonly lines: readonly string[] }
  | { readonly kind: 'conflict'; readonly index: number };

export interface MergeModel {
  readonly a: SideText;
  readonly b: SideText;
  readonly pieces: readonly Piece[];
  readonly conflicts: readonly Conflict[];
  /** The file ends with a line break after its last piece, where that is what merged. */
  readonly ends: boolean;
  /** The line break most of the file's lines end with. */
  readonly eol: '\n' | '\r\n';
}

/** What is picked of one conflict. */
export interface Picks {
  /** The lines of the side's hunk that are picked, by their place in it; null: none of that side. */
  readonly a: readonly number[] | null;
  readonly b: readonly number[] | null;
  /** The sides that are picked, the first picked first: its lines come first. */
  readonly order: readonly Side[];
}

export const NO_PICKS: Picks = { a: null, b: null, order: [] };

/** A text's lines without their breaks: git's lines, split at each `\n` (a `\r` before it goes too). */
export function splitText(text: string): SideText {
  if (text === '') return { lines: [], ends: false };
  const lines = text.split('\n');
  const ends = lines.at(-1) === '';
  if (ends) lines.pop();
  return { lines: lines.map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l)), ends };
}

/** The line break most lines of the texts end with. */
function eolOf(texts: readonly string[]): '\n' | '\r\n' {
  let crlf = 0;
  let lf = 0;
  for (const text of texts)
    for (const m of text.matchAll(/\r?\n/gu)) {
      if (m[0] === '\r\n') crlf++;
      else lf++;
    }
  return crlf > lf ? '\r\n' : '\n';
}

export function modelOf(merge: MergeText): MergeModel {
  const pieces: Piece[] = [];
  const conflicts: Conflict[] = [];
  const clean: string[] = [];
  let ends = true;
  merge.pieces.forEach((piece, i) => {
    if (piece.kind === 'clean') {
      const text = splitText(piece.text);
      clean.push(piece.text);
      pieces.push({ kind: 'clean', lines: text.lines });
      if (i === merge.pieces.length - 1) ends = text.ends;
    } else {
      pieces.push({ kind: 'conflict', index: conflicts.length });
      conflicts.push({ a: piece.current, b: piece.incoming });
    }
  });
  // What merged is the work file's own; with nothing merged, the sides say.
  const eol = eolOf(clean.some((t) => t.includes('\n')) ? clean : [merge.current, merge.incoming]);
  return { a: splitText(merge.current), b: splitText(merge.incoming), pieces, conflicts, ends, eol };
}

export const sizeOf = (hunk: Lines): number => hunk.to - hunk.from;

/** Something of the conflict is picked (an empty hunk too: its side has nothing there). */
export const picked = (p: Picks): boolean => p.a !== null || p.b !== null;

export type HunkState = 'all' | 'some' | 'none';

/** How much of a side's hunk is picked. */
export function hunkState(p: Picks, side: Side, size: number): HunkState {
  const lines = p[side];
  if (lines === null) return 'none';
  return lines.length >= size ? 'all' : 'some';
}

function withSide(p: Picks, side: Side, lines: readonly number[] | null): Picks {
  const order =
    lines === null
      ? p.order.filter((s) => s !== side)
      : p.order.includes(side)
        ? p.order
        : [...p.order, side];
  return side === 'a' ? { a: lines, b: p.b, order } : { a: p.a, b: lines, order };
}

const every = (size: number): number[] => Array.from({ length: size }, (_, k) => k);

/** The whole hunk, or (all of it was picked) none of it. */
export function toggleHunk(p: Picks, side: Side, size: number): Picks {
  return withSide(p, side, hunkState(p, side, size) === 'all' ? null : every(size));
}

/** One line of a hunk, in or out; a side without lines is no side picked. */
export function toggleLine(p: Picks, side: Side, line: number): Picks {
  const now = p[side] ?? [];
  const next = now.includes(line) ? now.filter((l) => l !== line) : [...now, line].sort((x, y) => x - y);
  return withSide(p, side, next.length === 0 ? null : next);
}

/** Every line of one side's hunk, and nothing of the other's. */
export function wholeSide(side: Side, size: number): Picks {
  return withSide(NO_PICKS, side, every(size));
}

/** Where the lines of what is picked come from, in the output's order. */
export function origins(model: MergeModel, index: number, p: Picks): { side: Side; line: number }[] {
  const conflict = model.conflicts[index];
  if (!conflict) return [];
  return p.order.flatMap((side) =>
    (p[side] ?? [])
      .map((k) => ({ side, line: conflict[side].from + k }))
      .filter(({ line }) => line < conflict[side].to),
  );
}

/** The lines a conflict's picks put into the output; `ends`: the last of them had a line break. */
export function pickedLines(model: MergeModel, index: number, p: Picks): { lines: string[]; ends: boolean } {
  let ends = true;
  const lines = origins(model, index, p).map(({ side, line }) => {
    const text = model[side];
    ends = line < text.lines.length - 1 || text.ends;
    return text.lines[line] ?? '';
  });
  return { lines, ends };
}

/** The output's lines (an empty last one where it ends with a line break) and each conflict's in it. */
export interface Output {
  readonly lines: readonly string[];
  readonly blocks: readonly Lines[];
}

/** The output with each conflict's picks in its place, or a hole. */
export function outputOf(model: MergeModel, picks: readonly Picks[]): Output {
  const lines: string[] = [];
  const blocks: Lines[] = [];
  let ends = true;
  model.pieces.forEach((piece, i) => {
    const last = i === model.pieces.length - 1;
    if (piece.kind === 'clean') {
      lines.push(...piece.lines);
      ends = last ? model.ends : true;
      return;
    }
    const p = picks[piece.index] ?? NO_PICKS;
    const from = lines.length;
    if (picked(p)) {
      const got = pickedLines(model, piece.index, p);
      lines.push(...got.lines);
      ends = !last || got.ends || got.lines.length === 0;
    } else {
      // The hole: one empty line, with its line break.
      lines.push('');
      ends = true;
    }
    blocks.push({ from, to: lines.length });
  });
  return { lines: ends || lines.length === 0 ? [...lines, ''] : lines, blocks };
}

/** The first conflict at or after `from` that has nothing picked or typed; else the first such. */
export function nextOpen(open: readonly boolean[], from: number): number {
  const after = open.findIndex((o, i) => o && i >= from);
  return after >= 0 ? after : open.indexOf(true);
}

// ---- Where the three scroll together ----

/** Heights in the three texts that stand side by side: each conflict's top and bottom. */
export type Anchor = readonly [number, number, number];

/**
 * Where the other texts stand when `which` is at `at`: between the two anchors around it, the same
 * share of the way. The anchors go down in all three.
 */
export function follow(anchors: readonly Anchor[], which: 0 | 1 | 2, at: number): [number, number, number] {
  const out: [number, number, number] = [at, at, at];
  let i = 0;
  while (i < anchors.length - 1 && (anchors[i + 1]?.[which] ?? 0) <= at) i++;
  const from = anchors[i];
  const to = anchors[i + 1] ?? from;
  if (!from || !to) return out;
  const span = to[which] - from[which];
  const share = span > 0 ? Math.min(1, Math.max(0, (at - from[which]) / span)) : 0;
  for (const k of [0, 1, 2] as const) out[k] = from[k] + share * (to[k] - from[k]);
  out[which] = at;
  return out;
}

// ---- What is kept of it ----

/** A block of the output: where it is, what is picked, whether it was typed in. */
export interface KeptBlock {
  readonly from: number;
  readonly to: number;
  readonly picks: Picks;
  readonly typed: boolean;
}

/** What the tool holds, as kept between runs: the output's text and its blocks. */
export interface KeptTool {
  readonly text: string;
  readonly blocks: readonly KeptBlock[];
}

/** As text a draft keeps in any encoding: what is not ASCII is escaped. */
export function keptText(kept: KeptTool): string {
  const json = JSON.stringify({ v: 1, ...kept });
  // JSON leaves no control character. Unit by unit (no `u` flag): both halves of a character beyond
  // the first plane go as `\uXXXX` too.
  return json.replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

const lineList = (v: unknown): v is number[] | null =>
  v === null || (Array.isArray(v) && v.every((n) => Number.isInteger(n) && n >= 0));

/** A kept tool of this file's conflicts, or null: another one's, another version's, or none. */
export function readKept(text: string, model: MergeModel): KeptTool | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const { v, text: doc, blocks } = raw as { v?: unknown; text?: unknown; blocks?: unknown };
  if (v !== 1 || typeof doc !== 'string' || !Array.isArray(blocks)) return null;
  if (blocks.length !== model.conflicts.length) return null;
  const out: KeptBlock[] = [];
  let at = 0;
  for (const [i, b] of blocks.entries()) {
    const { from, to, picks, typed } = (b ?? {}) as Record<string, unknown>;
    const p = (picks ?? {}) as Record<string, unknown>;
    const conflict = model.conflicts[i];
    if (!conflict || typeof from !== 'number' || typeof to !== 'number' || typeof typed !== 'boolean')
      return null;
    if (from < at || to < from || to > doc.length || !lineList(p.a) || !lineList(p.b)) return null;
    const order = Array.isArray(p.order) ? p.order.filter((s): s is Side => s === 'a' || s === 'b') : [];
    const fits = (side: Side, lines: number[] | null) =>
      lines === null || lines.every((k) => k < sizeOf(conflict[side]));
    if (!fits('a', p.a) || !fits('b', p.b)) return null;
    out.push({ from, to, typed, picks: { a: p.a, b: p.b, order } });
    at = to;
  }
  return { text: doc, blocks: out };
}
