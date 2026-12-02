// The height a row of the transcript is assumed to have before it was measured. Cheap: it is asked
// once for every row of a long chat, so an opened step's guess reads what its result says of itself
// (the lines a Read showed, the last lines of an output), never the whole of it.

import { readFacts } from './cards';
import { bodyKind, PREVIEW_LINES, TERMINAL_LINES } from './bodies';
import type { Step } from './steps';
import { SPACE_PX, type ViewRow } from './turns';

/** Characters a line of the column holds, of a message, and of a text on the line of work. */
const LINE = 100;
const BUBBLE_LINE = 74;
const STEP_LINE = 96;
const LINE_PX = 20.25;
/** A message's line under it (its time, tokens and actions), and under a text on the line of work. */
const FOOT_PX = 29;
const STEP_FOOT_PX = 24;
/** A row of work, its line or a step, with the pixel between steps. */
const WORK_PX = 26;
const STEP_PX = 31;
/** An opened step's body: its frame and the air around it, and a line of code in it. */
const BODY_PX = 14;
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

/** An opened step's body. */
function bodyHeight(step: Step, whole: boolean): number {
  if (whole) return 420;
  if (step.kind === 'denial') return BODY_PX + 40;
  if (step.kind === 'agent') return BODY_PX + 74;
  if (step.kind === 'page') return BODY_PX + 96;
  const item = step.item;
  const result = item.result?.text ?? item.error ?? '';
  const body = (n: number, cap: number) =>
    n === 0 ? 0 : Math.min(n, cap) * CODE_PX + 12 + (n > cap ? 28 : 0);
  switch (bodyKind(step)) {
    case 'read': {
      const facts = readFacts(item.result?.structured);
      return BODY_PX + body(facts?.lines ?? firstLines(result, PREVIEW_LINES), PREVIEW_LINES);
    }
    case 'edit':
    case 'write':
      return BODY_PX + 8 * CODE_PX + 12;
    case 'terminal':
      return (
        BODY_PX + body(item.phase === 'running' ? 0 : firstLines(result, TERMINAL_LINES), TERMINAL_LINES)
      );
    case 'search':
    case 'files':
      return BODY_PX + body(firstLines(result, PREVIEW_LINES), PREVIEW_LINES) * 1.2;
    case 'plan':
      return BODY_PX + 120;
    default:
      return BODY_PX + body(firstLines(result, 4), 4);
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
    case 'work':
      return WORK_PX;
    case 'thought':
      return row.item.readable ? 6 + lines(row.item.text, STEP_LINE) * LINE_PX + STEP_FOOT_PX : STEP_PX;
    case 'note':
      return 6 + lines(row.item.text, STEP_LINE) * LINE_PX + STEP_FOOT_PX;
    case 'step':
      return STEP_PX + (row.open ? bodyHeight(row.step, row.whole) : 0);
    case 'text':
      return (row.item.report ? 240 : lines(row.item.text, LINE) * LINE_PX) + FOOT_PX;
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
