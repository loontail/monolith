// The CSV grid's layout (W3-06b): column widths from the header and the first page, capped,
// so a wide cell never makes a column the width of the screen.

export const ROW_HEIGHT = 26;
export const PAGE_ROWS = 1000;
const CHAR_PX = 7.4;
const MIN_COL = 56;
const MAX_COL = 360;

/** Pixel widths per column from the header and up to the first 200 rows. */
export function columnWidths(
  header: readonly string[] | null,
  rows: readonly (readonly string[])[],
): number[] {
  const cols = Math.max(header?.length ?? 0, ...rows.slice(0, 200).map((r) => r.length), 0);
  const out: number[] = [];
  for (let c = 0; c < cols; c++) {
    let chars = (header?.[c] ?? '').length + 2;
    for (const row of rows.slice(0, 200)) chars = Math.max(chars, Math.min(60, (row[c] ?? '').length));
    out.push(Math.round(Math.min(MAX_COL, Math.max(MIN_COL, chars * CHAR_PX + 20))));
  }
  return out;
}

/** The delimiter's name for the footer. */
export function delimiterName(d: string): string {
  return d === '\t' ? 'tab' : d === ',' ? 'comma' : d === ';' ? 'semicolon' : d === '|' ? 'pipe' : d;
}
