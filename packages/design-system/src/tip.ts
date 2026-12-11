// Tooltips (`Tip`). An element says what its tooltip is in attributes; one
// `TipLayer` for the whole page watches the pointer and the focus and shows it. So a mark in each
// of two thousand rows costs an attribute, and no closing menu or dialog waits for a tooltip.

import { FRAME_GAP } from './base/sizes';
import { say } from './say';
import type { Side } from './types';

export interface TipText {
  text: string;
  /** A word after the text, fainter: what a mark of an element that is only a mark says. */
  note: string;
  keys: readonly string[];
  side: Side;
  /** Its line breaks are kept; elsewhere one is a space, so a name from data cannot add a line. */
  lines: boolean;
}

/** Between the caps in the attribute; no cap holds it. */
const BETWEEN = '\n';

/** The attributes that give an element a tooltip. */
export function tipProps(tip: {
  text: string;
  note?: string;
  keys?: readonly string[];
  side?: Side;
  lines?: boolean;
}): Record<string, string> {
  if (tip.text === '') return {};
  const out: Record<string, string> = { 'data-tip': tip.text };
  if (tip.note) out['data-tip-note'] = tip.note;
  if (tip.keys && tip.keys.length > 0) out['data-tip-keys'] = tip.keys.join(BETWEEN);
  if (tip.side && tip.side !== 'bottom') out['data-tip-side'] = tip.side;
  if (tip.lines) out['data-tip-lines'] = '';
  return out;
}

/** The event that opens a tooltip at its element by itself (`flashTip`); `TipLayer` hears it. */
export const FLASH = 'monolith:tip-flash';

export interface Flash {
  text: string;
  side: Side;
  ms: number;
}

/**
 * Opens a tooltip saying `text` at `el` at once, wherever the pointer and the focus are, for `ms`:
 * what a click on it did ("Copied"). A press, Esc or another tooltip ends it sooner.
 */
export function flashTip(el: HTMLElement, text: string, ms: number, side: Side = 'bottom'): void {
  el.dispatchEvent(new CustomEvent<Flash>(FLASH, { bubbles: true, detail: { text, side, ms } }));
}

/** How long the reason a control is off stays once the control was used. */
export const WHY_MS = 2500;

/**
 * A control that is off for a reason (`why`) was used, by a click or its key: the reason, at once, in
 * its tooltip on the side it has, and once to a screen reader. Nothing else happens.
 */
export function flashWhy(el: HTMLElement, why: string): void {
  if (!el.isConnected) return;
  flashTip(el, why, WHY_MS, readTip(el)?.side ?? 'bottom');
  say(why, el);
}

/** What a mark that means something takes: a name and its tooltip; without a name it is decoration. */
export function named(label: string | undefined): Record<string, unknown> {
  if (label === undefined || label === '') return { 'aria-hidden': 'true' };
  return { role: 'img', 'aria-label': label, ...tipProps({ text: label }) };
}

const SIDES: readonly string[] = ['top', 'bottom', 'left', 'right'] satisfies Side[];

/** What an element's tooltip says now, or null. */
export function readTip(el: HTMLElement): TipText | null {
  const { tip: text, tipNote: note, tipKeys: keys, tipSide: side, tipLines: lines } = el.dataset;
  if (!text) return null;
  return {
    text,
    note: note ?? '',
    keys: keys ? keys.split(BETWEEN) : [],
    side: side && SIDES.includes(side) ? (side as Side) : 'bottom',
    lines: lines !== undefined,
  };
}

/** Words as they are compared: one space between them, no case, no closing ellipsis. */
const plain = (text: string): string =>
  text
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/\s*(?:…|\.\.\.)$/u, '')
    .toLocaleLowerCase();

/** The element, or something in it, shows less of its text than it holds. */
function cut(el: HTMLElement): boolean {
  for (const part of [el, ...el.querySelectorAll<HTMLElement>('*')]) {
    if (part.scrollWidth <= part.clientWidth + 1 && part.scrollHeight <= part.clientHeight + 1) continue;
    const style = getComputedStyle(part);
    if (style.overflowX !== 'visible' || style.overflowY !== 'visible') return true;
  }
  return false;
}

/**
 * The tooltip says only what its element shows, whole: its name repeated. Keys or a note add
 * something; an element that is cut is said whole by it.
 */
export function repeats(el: HTMLElement, tip: TipText): boolean {
  if (tip.note !== '' || tip.keys.length > 0) return false;
  // What is rendered, not what is hidden in it (`innerText`; a page without layout has none).
  const seen = plain(el.innerText ?? el.textContent);
  return seen !== '' && seen === plain(tip.text) && !cut(el);
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Between the element and its tooltip, and at least this much to the window's edge (a popover's). */
const GAP = 6;
const EDGE = FRAME_GAP;

const OPPOSITE: Readonly<Record<Side, Side>> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

/** The space beside `anchor` on a side of it. */
function room(anchor: Box, view: { width: number; height: number }, side: Side): number {
  if (side === 'top') return anchor.y;
  if (side === 'bottom') return view.height - anchor.y - anchor.height;
  if (side === 'left') return anchor.x;
  return view.width - anchor.x - anchor.width;
}

/**
 * Where a tooltip of `size` goes: on its side of `anchor` and centred on it, on the other side when
 * there is more room, and always inside the window. Whole pixels, so the text stays sharp.
 */
export function placeTip(
  anchor: Box,
  size: { width: number; height: number },
  view: { width: number; height: number },
  side: Side,
): { x: number; y: number; side: Side } {
  const upright = side === 'top' || side === 'bottom';
  const needed = (upright ? size.height : size.width) + GAP + EDGE;
  const other = OPPOSITE[side];
  const flips = room(anchor, view, side) < needed && room(anchor, view, other) > room(anchor, view, side);
  const on = flips ? other : side;
  let x = anchor.x + anchor.width / 2 - size.width / 2;
  let y = anchor.y + anchor.height / 2 - size.height / 2;
  if (on === 'top') y = anchor.y - GAP - size.height;
  else if (on === 'bottom') y = anchor.y + anchor.height + GAP;
  else if (on === 'left') x = anchor.x - GAP - size.width;
  else x = anchor.x + anchor.width + GAP;
  const within = (at: number, length: number, total: number) =>
    Math.round(Math.max(EDGE, Math.min(at, total - length - EDGE)));
  return { x: within(x, size.width, view.width), y: within(y, size.height, view.height), side: on };
}
