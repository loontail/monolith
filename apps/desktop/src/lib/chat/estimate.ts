// The height a row of the transcript is assumed to have before it was measured. Cheap: it is asked
// once for every row of a long chat, so a window's guess reads what its result says of itself (the
// lines a Read showed, the first lines of an output), never the whole of it.

import { readFacts } from './cards';
import { PREVIEW_LINES, TERMINAL_LINES, windowKind } from './windows';
import { SPACE_PX, type ViewRow, type WindowStep } from './turns';

/** Characters a line of the column holds, and of a message. */
const LINE = 100;
const BUBBLE_LINE = 74;
const LINE_PX = 20.25;
/** A message's line under it (its time, tokens and actions). */
const FOOT_PX = 29;
/** A window's frame: its title bar, its status row and their borders. */
const BAR_PX = 35;
const STATUS_PX = 31;
const CODE_PX = 20;

const lines = (text: string, width: number): number => {
  let n = 0;
  // Long texts: their length says enough.
  if (text.length > 20_000) return Math.ceil(text.length / width);
  for (const line of text.split('\n')) n += Math.max(1, Math.ceil(line.length / width));
  return n;
};

/** Lines of a text up to `max`, read from its start only. */
function firstLines(text: string, max: number): number {
  let n = text.trim() === '' ? 0 : 1;
  for (let i = text.indexOf('\n'); i >= 0 && n <= max; i = text.indexOf('\n', i + 1)) n++;
  return Math.min(n, max + 1);
}

export function estimateRow(row: ViewRow): number {
  return SPACE_PX[row.space] + height(row);
}

function windowHeight(step: WindowStep, open: boolean): number {
  if (open) return 420;
  if (step.kind === 'denial') return BAR_PX + STATUS_PX;
  if (step.kind === 'agent') return BAR_PX + 74 + STATUS_PX;
  if (step.kind === 'page') return BAR_PX + 96 + STATUS_PX;
  const item = step.item;
  const result = item.result?.text ?? item.error ?? '';
  const body = (n: number, cap: number) =>
    n === 0 ? 0 : Math.min(n, cap) * CODE_PX + 12 + (n > cap ? 28 : 0);
  switch (windowKind(step)) {
    case 'read': {
      const facts = readFacts(item.result?.structured);
      return BAR_PX + body(facts?.lines ?? firstLines(result, PREVIEW_LINES), PREVIEW_LINES) + STATUS_PX;
    }
    case 'edit':
    case 'write':
      return BAR_PX + 8 * CODE_PX + 12 + STATUS_PX;
    case 'terminal':
      return (
        BAR_PX +
        30 +
        body(item.phase === 'running' ? 0 : firstLines(result, TERMINAL_LINES), TERMINAL_LINES) +
        STATUS_PX
      );
    case 'search':
    case 'files':
      return BAR_PX + body(firstLines(result, PREVIEW_LINES), PREVIEW_LINES) * 1.2 + STATUS_PX;
    case 'plan':
      return BAR_PX + 120;
    default:
      return BAR_PX + body(firstLines(result, 4), 4) + STATUS_PX;
  }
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
    case 'thought':
      return 22 + (row.item.readable ? lines(row.item.text, LINE) * LINE_PX : 0) + FOOT_PX;
    case 'text':
      return (row.item.report ? 240 : lines(row.item.text, LINE) * LINE_PX) + FOOT_PX;
    case 'tool':
      return windowHeight(row.step, row.open);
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
