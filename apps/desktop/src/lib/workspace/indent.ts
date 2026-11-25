// The indentation a file already uses (the file popover and the Tab key): tabs when more lines
// start with a tab than with spaces, else the most common step between consecutive space-indented
// lines. Only the first lines are looked at.

export interface Indentation {
  tabs: boolean;
  /** Columns per level (the tab width for tabs). */
  size: number;
}

export const DEFAULT_INDENT: Indentation = { tabs: false, size: 4 };

const SAMPLE_LINES = 2000;

export function detectIndent(text: string, fallback: Indentation = DEFAULT_INDENT): Indentation {
  let tabs = 0;
  let spaces = 0;
  const steps = new Map<number, number>();
  let previous = -1;
  let start = 0;
  for (let n = 0; n < SAMPLE_LINES && start <= text.length; n++) {
    let end = text.indexOf('\n', start);
    if (end < 0) end = text.length;
    const line = text.slice(start, end).replace(/\r$/u, '');
    start = end + 1;
    if (line.trim() === '') continue;
    if (line.startsWith('\t')) {
      tabs++;
      previous = -1;
      continue;
    }
    const width = line.length - line.trimStart().length;
    if (width > 0) spaces++;
    if (previous >= 0) {
      const step = Math.abs(width - previous);
      if (step >= 2 && step <= 8) steps.set(step, (steps.get(step) ?? 0) + 1);
    }
    previous = width;
    if (end === text.length) break;
  }
  if (tabs > spaces) return { tabs: true, size: fallback.size };
  if (spaces === 0) return fallback;
  let best = fallback.size;
  let count = 0;
  for (const [step, n] of steps) {
    if (n > count || (n === count && step < best)) {
      best = step;
      count = n;
    }
  }
  return { tabs: false, size: best };
}

/**
 * A line's indentation as `to` writes it, when it is not already: its columns (tabs reach the next
 * multiple of `tabSize`) as tabs and the spaces that are left, or as spaces alone.
 */
export function convertedIndent(line: string, tabSize: number, to: Indentation): string | null {
  const own = /^[ \t]*/u.exec(line)?.[0] ?? '';
  if (own === '') return null;
  let columns = 0;
  for (const c of own) columns += c === '\t' ? tabSize - (columns % tabSize) : 1;
  const next = to.tabs
    ? '\t'.repeat(Math.floor(columns / to.size)) + ' '.repeat(columns % to.size)
    : ' '.repeat(columns);
  return next === own ? null : next;
}
