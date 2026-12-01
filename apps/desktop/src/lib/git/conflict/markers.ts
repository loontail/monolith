// Conflict markers in a file's text: where each block is and what its
// sides hold; the merge tool asks whether its output still has any. Git writes three layouts: `merge`
// (current, `=======`, incoming), `diff3` and `zdiff3` (with the base after `|||||||`). A block ends at
// the closing marker of its own length, so the longer markers of a nested conflict are its text. Pure.

/** Lines of a block, by index: `from` included, `to` not. */
export interface Span {
  readonly from: number;
  readonly to: number;
}

export interface MarkerBlock {
  /** Its opening marker's line. */
  readonly start: number;
  /** Its closing marker's line. */
  readonly end: number;
  /** How many characters its markers have (7, or what `conflict-marker-size` says). */
  readonly size: number;
  readonly current: Span;
  readonly base: Span | null;
  readonly incoming: Span;
  /** What the markers say after them: a branch, a commit, "HEAD". */
  readonly currentLabel: string;
  readonly baseLabel: string | null;
  readonly incomingLabel: string;
}

/** A marker line: `size` times `ch`, then the end of the line or a space and a label. */
function marker(line: string, ch: string): { size: number; label: string } | null {
  let n = 0;
  while (line[n] === ch) n++;
  if (n < 7) return null;
  const rest = line.slice(n);
  if (rest !== '' && rest[0] !== ' ' && rest[0] !== '\r') return null;
  return { size: n, label: rest.trim() };
}

const is = (line: string | undefined, ch: string, size: number): { label: string } | null => {
  const m = line === undefined ? null : marker(line, ch);
  return m && m.size === size ? m : null;
};

/** The blocks of a text given as lines, first to last. A block that is not closed is not one. */
export function blocksIn(lines: readonly string[]): MarkerBlock[] {
  const blocks: MarkerBlock[] = [];
  for (let i = 0; i < lines.length; i++) {
    const open = marker(lines[i] ?? '', '<');
    if (!open) continue;
    const { size } = open;
    let base: number | null = null;
    let baseLabel: string | null = null;
    let middle = -1;
    let end = -1;
    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j];
      if (middle < 0 && base === null) {
        const pipe = is(line, '|', size);
        if (pipe) {
          base = j;
          baseLabel = pipe.label;
          continue;
        }
      }
      if (middle < 0) {
        if (is(line, '=', size)) middle = j;
        // Another opening marker of this length before the middle: this one was not a block.
        else if (is(line, '<', size)) break;
        continue;
      }
      const close = is(line, '>', size);
      if (close) {
        end = j;
        blocks.push({
          start: i,
          end,
          size,
          current: { from: i + 1, to: base ?? middle },
          base: base === null ? null : { from: base + 1, to: middle },
          incoming: { from: middle + 1, to: end },
          currentLabel: open.label,
          baseLabel,
          incomingLabel: close.label,
        });
        break;
      }
      if (is(line, '<', size) || is(line, '=', size)) break;
    }
    if (end >= 0) i = end;
  }
  return blocks;
}

/** The lines of a text and what ends them; the last one may end with nothing. */
export function splitLines(text: string): { lines: string[]; breaks: string[] } {
  const lines: string[] = [];
  const breaks: string[] = [];
  const pattern = /\r\n|\n|\r/gu;
  let at = 0;
  for (const m of text.matchAll(pattern)) {
    lines.push(text.slice(at, m.index));
    breaks.push(m[0]);
    at = m.index + m[0].length;
  }
  lines.push(text.slice(at));
  breaks.push('');
  return { lines, breaks };
}

/** Markers are left in a text. */
export const hasMarkers = (text: string): boolean => blocksIn(splitLines(text).lines).length > 0;
