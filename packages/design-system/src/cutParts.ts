// A line of text in parts that look apart (what a search found, marked in it), for `CutParts`: the
// parts as a line that does not wrap shows them, and the parts on each side of a cut.

import type { ClassValue } from 'svelte/elements';

/** A part of a line: its text, and how it looks apart from the rest (a `<mark>` with `mark`). */
export interface CutPart {
  text: string;
  class?: ClassValue;
  mark?: boolean;
}

const SPACE = /[\t\n\f\r ]+/u;

/**
 * The parts as the line shows them: a run of ASCII whitespace one space, across parts too, none at
 * its ends (as `collapse` does to one text); empty parts left out. `pre` keeps the spaces as they are.
 */
export function shownParts(parts: readonly CutPart[], pre = false): CutPart[] {
  if (pre) return parts.filter((part) => part.text !== '');
  const out: CutPart[] = [];
  // A space stands just before: the next whitespace is dropped (at the start too).
  let spaced = true;
  for (const part of parts) {
    let text = '';
    for (const piece of part.text.split(new RegExp(`(${SPACE.source})`, 'u'))) {
      if (piece === '') continue;
      if (SPACE.test(piece)) {
        if (!spaced) text += ' ';
        spaced = true;
      } else {
        text += piece;
        spaced = false;
      }
    }
    if (text !== '') out.push({ ...part, text });
  }
  // None at the end: one space at most, in the last part.
  const last = out.at(-1);
  if (last?.text.endsWith(' ')) {
    const text = last.text.slice(0, -1);
    if (text === '') out.pop();
    else out[out.length - 1] = { ...last, text };
  }
  return out;
}

/** The parts before `offset` of their joined text and those from it, a part across it in two. */
export function splitParts(
  parts: readonly CutPart[],
  offset: number,
): { before: CutPart[]; after: CutPart[] } {
  const before: CutPart[] = [];
  const after: CutPart[] = [];
  let at = 0;
  for (const part of parts) {
    const end = at + part.text.length;
    if (end <= offset) before.push(part);
    else if (at >= offset) after.push(part);
    else {
      before.push({ ...part, text: part.text.slice(0, offset - at) });
      after.push({ ...part, text: part.text.slice(offset - at) });
    }
    at = end;
  }
  return { before, after };
}
