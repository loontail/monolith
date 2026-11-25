// Where a row that is dragged, or moved with the arrows, goes (the list of browser profiles).

/** `ids` with `id` at `to` (cut to the list); the same list when nothing moves. */
export function moveTo(ids: readonly string[], id: string, to: number): readonly string[] {
  const from = ids.indexOf(id);
  const at = Math.max(0, Math.min(ids.length - 1, to));
  if (from < 0 || from === at) return ids;
  const out = ids.filter((other) => other !== id);
  out.splice(at, 0, id);
  return out;
}

/** Where a dragged row belongs: after every other row whose middle is above the pointer. */
export function placeAt(rows: readonly { top: number; height: number }[], from: number, y: number): number {
  return rows.filter((row, i) => i !== from && row.top + row.height / 2 < y).length;
}
