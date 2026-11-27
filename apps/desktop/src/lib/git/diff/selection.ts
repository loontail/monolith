// Which lines of a diff the user means (docs/design/redesign/git.md 2.4, 2.7, 6.8): the lines picked on
// the numbers, else the current run of changes. What is sent is their numbers on the side they are on:
// removed lines by their old number, added lines by their new one. Pure.

import type { Picks } from '../api';
import type { Block, Line } from './rows';

export type { Picks };

/** The changed lines from one line to another, both included, whichever comes first. */
export function rangeOf(lines: readonly Line[], anchor: number, to: number): number[] {
  const [from, end] = anchor <= to ? [anchor, to] : [to, anchor];
  const out: number[] = [];
  for (let i = Math.max(0, from); i <= Math.min(lines.length - 1, end); i++)
    if (lines[i]?.kind !== 'context') out.push(i);
  return out;
}

/** The lines of a run of changes. */
export function linesOfBlock(block: Block): number[] {
  return Array.from({ length: block.to - block.from + 1 }, (_, i) => block.from + i);
}

/** What the core is sent for some lines. */
export function picksOf(lines: readonly Line[], picked: Iterable<number>): Picks {
  const old: number[] = [];
  const now: number[] = [];
  for (const at of picked) {
    const line = lines[at];
    if (line?.kind === 'del' && line.old !== null) old.push(line.old);
    else if (line?.kind === 'add' && line.new !== null) now.push(line.new);
  }
  const up = (a: number, b: number) => a - b;
  return { old: [...new Set(old)].sort(up), new: [...new Set(now)].sort(up) };
}

export const nothingPicked = (picks: Picks): boolean => picks.old.length === 0 && picks.new.length === 0;

/** The run of changes a line is in; null for an unchanged line. */
export function blockAt(blocks: readonly Block[], lines: readonly Line[], at: number): Block | null {
  const id = lines[at]?.block ?? -1;
  return id < 0 ? null : (blocks[id] ?? null);
}

/** The run of changes before or after one; null at either end. */
export function nextBlock(blocks: readonly Block[], current: number | null, step: 1 | -1): Block | null {
  if (blocks.length === 0) return null;
  if (current === null) return step > 0 ? (blocks[0] ?? null) : (blocks.at(-1) ?? null);
  return blocks[current + step] ?? null;
}

/** A changed line by what it is: the same line in another reading of the diff. */
const keyOf = (line: Line): string => (line.kind === 'del' ? `-${line.old}` : `+${line.new}`);

/** The same lines in a diff that was read again; those that are not there any more are left out. */
export function carry(before: readonly Line[], after: readonly Line[], picked: Iterable<number>): number[] {
  const at = new Map<string, number>();
  for (const line of after) if (line.kind !== 'context') at.set(keyOf(line), line.at);
  const out: number[] = [];
  for (const i of picked) {
    const line = before[i];
    const found = line && line.kind !== 'context' ? at.get(keyOf(line)) : undefined;
    if (found !== undefined) out.push(found);
  }
  return out;
}

/**
 * The run of changes that is current after the diff was read again: the one with the same first line,
 * else the one that now stands where it stood, else the last one.
 */
export function carryBlock(
  before: { lines: readonly Line[]; blocks: readonly Block[] },
  after: { lines: readonly Line[]; blocks: readonly Block[] },
  current: number | null,
): number | null {
  if (after.blocks.length === 0) return null;
  const old = current === null ? undefined : before.blocks[current];
  if (!old) return current === null ? null : 0;
  const first = before.lines[old.from];
  const same = first ? carry(before.lines, after.lines, [first.at])[0] : undefined;
  if (same !== undefined) {
    const block = after.lines[same]?.block ?? -1;
    if (block >= 0) return block;
  }
  return Math.min(old.id, after.blocks.length - 1);
}

/** The line a double click or Enter opens in Edit: its number in the file as it is now. */
export function editLine(lines: readonly Line[], at: number): number | null {
  const line = lines[at];
  if (!line) return null;
  if (line.new !== null) return line.new;
  // A removed line: where it would be, the next line of the file that is still there.
  for (let i = at + 1; i < lines.length; i++) {
    const n = lines[i]?.new;
    if (n !== null && n !== undefined) return n;
  }
  for (let i = at - 1; i >= 0; i--) {
    const n = lines[i]?.new;
    if (n !== null && n !== undefined) return n + 1;
  }
  return 1;
}
