// The height a row of the transcript is assumed to have before it was measured.

import { SPACE_PX, type ViewRow } from './turns';

/** Characters a line of the column holds, and of a message. */
const LINE = 100;
const BUBBLE_LINE = 74;
const LINE_PX = 20.25;

const lines = (text: string, width: number): number => {
  let n = 0;
  // Long texts: their length says enough.
  if (text.length > 20_000) return Math.ceil(text.length / width);
  for (const line of text.split('\n')) n += Math.max(1, Math.ceil(line.length / width));
  return n;
};

export function estimateRow(row: ViewRow): number {
  return SPACE_PX[row.space] + height(row);
}

function height(row: ViewRow): number {
  switch (row.kind) {
    case 'user':
      return (
        (row.item.text ? Math.min(12, lines(row.item.text, BUBBLE_LINE)) * LINE_PX + 18 : 0) +
        (row.item.attachments.length > 0 ? 88 : 0)
      );
    case 'injected':
      return 19 + lines(row.item.text, LINE) * LINE_PX;
    case 'text':
      return row.item.report ? 240 : lines(row.item.text, LINE) * LINE_PX;
    case 'workText':
      return 8 + lines(row.item.text, LINE) * LINE_PX;
    case 'step':
      if (row.open && row.step.kind !== 'group') return 220;
      return row.step.kind === 'thought' ? 26 : 30;
    case 'record':
      return row.record.kind === 'question' ? row.record.rows.length * 62 : 26;
    case 'line':
      return row.line.kind === 'failed' ? 62 : 26;
    case 'divider':
      return 19;
    default:
      return 26;
  }
}
