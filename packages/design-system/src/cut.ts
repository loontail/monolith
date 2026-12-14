// Text cut to its room with the ellipsis flush against what stays: "browser…", never "browser …";
// a path's tail "…/docs/ai". The browser's own `text-overflow: ellipsis` sets its mark after the
// last character that fits, a space too, and no CSS moves it, so `CutText` measures instead.
//
// Here: the maths (`cutAt`, pure), the widths of text in an element's font (a canvas context per
// font, widths kept; tabular digits as the page lays them out), and the one watch over every cut text (`watchCut`): a shared ResizeObserver
// for the room, a shared MutationObserver for the classes and style of the element, its parent and
// the page, the fonts as they load, and a check after each new cut that its ellipsis stands inside
// the room and that the page does not lay the whole text out in it; what stands in a view kept
// behind another tab reads nothing until it shows (keptView.ts). Reads come before writes: an
// observer's callback reads every element first (layout is clean there), then hands each owner its
// box; what waits for a frame waits for one `requestAnimationFrame` together.

import { canvasFont } from './base/typography';
import { isKept, KEPT_MARK } from './keptView';

export type CutAt = 'end' | 'start';

export const ELLIPSIS = '…';

/** Widths of text, px. */
export type Width = (text: string) => number;

/** What a cut text stands in: its room, px, and the key of its font. */
export interface CutBox {
  room: number;
  font: string;
  /** Moves on when the same font measures otherwise (a web font loaded). */
  turn: number;
}

/** A width as layout keeps it: in 64ths of a px, rounded up (a canvas's is a hair under the page's). */
const laid = (width: number): number => Math.ceil(width * 64 - 1e-3) / 64;

/** Whitespace and separators: dropped where the cut leaves them on its edge. */
const LOOSE = /^[\s\-‐‑‒–—_/\\·•,;:|]+$/u;
/** A path's separator right before what is kept of its tail stays: "…/docs/ai". */
const PATH = /^[/\\]$/u;

const graphemes =
  typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

/** Offsets between the graphemes of `text`, both ends included: an emoji or a letter with its marks is one. */
export function graphemeBounds(text: string): number[] {
  const out = [0];
  if (graphemes) for (const { index, segment } of graphemes.segment(text)) out.push(index + segment.length);
  else {
    let at = 0;
    for (const point of text) out.push((at += point.length));
  }
  return out;
}

/**
 * Where `text` is cut to stand in `room` px with the ellipsis, widths by `width`: null when it fits
 * whole. At the end `text.slice(0, offset)` shows, the ellipsis after it; at the start the ellipsis,
 * then `text.slice(offset)`. The most graphemes that fit, less the whitespace and separators the cut
 * leaves on its edge, so the ellipsis stands right against a word; at the start a path is cut at a
 * separator, which stays before the whole names kept, and inside a name only where not even its
 * last one fits.
 */
export function cutAt(text: string, room: number, width: Width, at: CutAt = 'end'): number | null {
  if (text === '' || !(room > 0) || laid(width(text)) <= room) return null;
  const limit = room - laid(width(ELLIPSIS));
  const bounds = graphemeBounds(text);
  const count = bounds.length - 1;
  const piece = (i: number) => text.slice(bounds[i], bounds[i + 1]);
  if (at === 'end') {
    // The most graphemes from the start that fit: each one more is wider.
    let low = 0;
    let high = count - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (laid(width(text.slice(0, bounds[mid]))) <= limit) low = mid;
      else high = mid - 1;
    }
    while (low > 0 && LOOSE.test(piece(low - 1))) low--;
    return bounds[low] ?? 0;
  }
  // The fewest graphemes dropped from the start.
  let low = 1;
  let high = count;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (laid(width(text.slice(bounds[mid]))) <= limit) high = mid;
    else low = mid + 1;
  }
  // A path gives way by whole names: what is kept starts at its first separator that fits with a
  // name after it ("…/runtime/src", never "…untime/src"); where not even the last name fits, or
  // there is no separator, the most characters that fit.
  for (let i = low; i < count - 1; i++)
    if (PATH.test(piece(i)) && !LOOSE.test(piece(i + 1))) return bounds[i] ?? text.length;
  while (low < count && LOOSE.test(piece(low))) {
    if (PATH.test(piece(low)) && low + 1 < count && !LOOSE.test(piece(low + 1))) break;
    low++;
  }
  return bounds[low] ?? text.length;
}

/** Runs of ASCII whitespace as one space, none at the ends: what a line that does not wrap shows. */
export function collapse(text: string): string {
  return text.replace(/[\t\n\f\r ]+/gu, ' ').trim();
}

// ---- Widths in an element's font ----

/** How many widths a font keeps; then it starts again. */
const KEPT = 4000;

/** Runs of digits, and of what is not. */
const DIGIT_RUNS = /[0-9]+|[^0-9]+/gu;

/**
 * Each digit's width as the page lays it out with `numeric` (`font-variant-numeric`) in `font`, px:
 * a canvas knows no `tabular-nums`, so its digits are the font's own, wider or narrower than the
 * page's (a number the page lays out whole in a box as wide as itself measured wider, cut for a
 * frame). Laid out once by the page, out of sight, ten of each digit in a row; null where the
 * digits are the font's own or nothing is laid out.
 */
function tabularDigits(font: string, numeric: string): number[] | null {
  if (!numeric.includes('tabular-nums') || !document.body) return null;
  const probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText =
    'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;contain:layout style paint;white-space:pre';
  probe.style.font = font;
  probe.style.fontVariantNumeric = numeric;
  for (let digit = 0; digit < 10; digit++) {
    const run = document.createElement('span');
    run.style.display = 'block';
    run.style.width = 'max-content';
    run.textContent = String(digit).repeat(10);
    probe.append(run);
  }
  document.body.append(probe);
  // One layout for the ten.
  const widths = [...probe.children].map((run) => run.getBoundingClientRect().width / 10);
  probe.remove();
  return widths.every((width) => width > 0) ? widths : null;
}

/** A font's widths: its own canvas context, and what it measured. */
class FontWidths {
  readonly #context: CanvasRenderingContext2D | null;
  readonly #spacing: number;
  readonly #transform: string;
  /** Each digit's width where the page's are not the canvas's (`tabular-nums`), px; else null. */
  readonly #digits: number[] | null;
  readonly #kept = new Map<string, number>();

  constructor(key: string) {
    const [font = '', spacing = '', transform = '', numeric = ''] = key.split('|');
    this.#context = document.createElement('canvas').getContext('2d');
    if (this.#context) this.#context.font = font;
    this.#spacing = Number.parseFloat(spacing) || 0;
    this.#transform = transform;
    this.#digits = this.#context ? tabularDigits(font, numeric) : null;
  }

  get ready(): boolean {
    return this.#context !== null;
  }

  readonly width: Width = (text) => {
    const kept = this.#kept.get(text);
    if (kept !== undefined) return kept;
    if (this.#kept.size >= KEPT) this.#kept.clear();
    const shown =
      this.#transform === 'uppercase'
        ? text.toUpperCase()
        : this.#transform === 'lowercase'
          ? text.toLowerCase()
          : text;
    const digits = this.#digits;
    let width = 0;
    if (!digits) width = this.#context?.measureText(shown).width ?? 0;
    // Tabular digits are as wide as the page lays them out, whatever stands beside them; what is
    // between them as the canvas measures it.
    else
      for (const [run] of shown.matchAll(DIGIT_RUNS))
        if (/[0-9]/u.test(run)) for (const digit of run) width += digits[Number(digit)] ?? 0;
        else width += this.#context?.measureText(run).width ?? 0;
    // Letter spacing follows every typographic character, the last one too.
    if (this.#spacing !== 0) width += this.#spacing * (graphemeBounds(text).length - 1);
    this.#kept.set(text, width);
    return width;
  };
}

let given: ((font: string) => Width) | null = null;
const fonts = new Map<string, FontWidths>();

/**
 * For tests: widths by `measure` instead of a canvas (null: the canvas again), and the watch starts
 * over, with the ResizeObserver the page has now.
 */
export function measureWith(measure: ((font: string) => Width) | null): void {
  given = measure;
  fonts.clear();
  sizes?.disconnect();
  looks?.disconnect();
  shows?.disconnect();
  sizes = looks = shows = null;
  waiting.clear();
  due.clear();
  watched.clear();
  restyled.clear();
  checked.clear();
}

/** The widths of text in the font of `key`; null where nothing measures (no canvas). */
export function widthsOf(key: string): Width | null {
  if (given) return given(key);
  let font = fonts.get(key);
  if (!font) fonts.set(key, (font = new FontWidths(key)));
  return font.ready ? font.width : null;
}

/** An element's font as a key: the canvas's `font`, then letter spacing, case and the digits' kind. */
function fontKey(style: CSSStyleDeclaration): string {
  const numeric = style.fontVariantNumeric === 'normal' ? '' : (style.fontVariantNumeric ?? '');
  return `${canvasFont(style)}|${style.letterSpacing === 'normal' ? '' : style.letterSpacing}|${style.textTransform}|${numeric}`;
}

// ---- The watch ----

interface Watched {
  /** The owner's: the box changed. */
  set: (box: CutBox) => void;
  room: number;
  font: string;
  /**
   * What canvas widths missed here, px (digits of `tabular-nums`): taken off the room; below zero
   * where they took the text to be wider than the page lays it out, added to it.
   */
  slack: number;
  /** The text and how often its cut was moved in after it ran over. */
  text: string;
  rounds: number;
  /** Its ellipsis, while it is cut. */
  mark: () => HTMLElement | null;
}

/** Marks a watched element, for what changes above it. */
const MARK = 'data-cut-text';
/** Marks one cut at its start that stands at its box's start (`CutText` `align`). */
const ALIGNED = 'data-cut-align';
/** A cut that still runs over after this many moves is left as it is: the page misreads it (a transform). */
const ROUNDS = 3;
const watched = new Map<HTMLElement, Watched>();
let turn = 0;
let sizes: ResizeObserver | null = null;
let looks: MutationObserver | null = null;
/** What waits for the next frame: its font read again; its cut checked, with its text. */
const restyled = new Set<HTMLElement>();
const checked = new Map<HTMLElement, string>();
/** Every font is measured again: one has loaded. */
let reloaded = false;
let frame = 0;
/**
 * What stands in a view kept behind another tab (keptView.ts): its reads wait until the view shows, with
 * the text of a cut that waits to be checked. Then its font is read and its box handed again (`due`).
 */
const waiting = new Map<HTMLElement, string | null>();
const due = new Set<HTMLElement>();
let shows: MutationObserver | null = null;

/** `el` stands in a kept view: what it would read waits (`text`: a cut to check then). */
function wait(el: HTMLElement, text: string | null = null): void {
  waiting.set(el, text ?? waiting.get(el) ?? null);
}

/** A kept view shows again: what waited in it reads now. */
function shown(records: readonly MutationRecord[]): void {
  for (const { target } of records) {
    if (!(target instanceof HTMLElement) || target.hasAttribute(KEPT_MARK)) continue;
    for (const [el, text] of waiting) {
      if (!target.contains(el) || isKept(el)) continue;
      waiting.delete(el);
      restyled.add(el);
      due.add(el);
      if (text !== null) checked.set(el, text);
    }
  }
  if (restyled.size > 0) later();
}

function hand(at: Watched): void {
  at.set({ room: Math.max(0, at.room - at.slack), font: at.font, turn });
}

/** A new font: what canvas widths missed in the old one does not hold. */
function refont(at: Watched, font: string): void {
  if (font === at.font) return;
  // Its widths made among the reads (a font with `tabular-nums` lays its digits out once).
  widthsOf(font);
  at.font = font;
  at.slack = 0;
  at.rounds = 0;
}

function resized(entries: readonly ResizeObserverEntry[] = []): void {
  const changed: Watched[] = [];
  // Every read first: layout is clean here.
  for (const entry of entries) {
    const at = watched.get(entry.target as HTMLElement);
    const room = entry.contentBoxSize?.[0]?.inlineSize ?? entry.contentRect?.width;
    if (!at || typeof room !== 'number') continue;
    // In a kept view: its room is kept, its font read once it shows.
    if (isKept(entry.target)) {
      at.room = room;
      wait(entry.target as HTMLElement);
      continue;
    }
    const font = fontKey(getComputedStyle(entry.target));
    if (room === at.room && font === at.font) continue;
    refont(at, font);
    at.room = room;
    trustPage(entry.target as HTMLElement, at);
    changed.push(at);
  }
  for (const at of changed) hand(at);
}

/** How far canvas widths may take a text the page lays out whole to be wider than its room, px. */
const HAIR = 1;

/**
 * A text not cut yet that the page lays out whole in its room is never cut for a hair canvas widths
 * add (a box as wide as its own text: a count, a time): the room is taken as wide as they take the
 * text to be, so its first picture is the whole text, not a cut that the check after it takes back.
 */
function trustPage(el: HTMLElement, at: Watched): void {
  const width = widthsOf(at.font);
  if (!width || el.hasAttribute('data-cut')) return;
  const shown = el.textContent ?? '';
  const text = getComputedStyle(el).whiteSpace.startsWith('pre') ? shown : collapse(shown);
  const over = laid(width(text)) - (at.room - at.slack);
  // Only then is the page asked: a text far wider or narrower than its room reads no layout.
  if (!(over > 0 && over <= HAIR) || !(el.clientWidth > 0) || el.scrollWidth > el.clientWidth) return;
  at.slack -= over;
}

/** Classes or a style changed on a watched element, its parent or the page: its font may have. */
function restyle(records: readonly MutationRecord[]): void {
  for (const { target } of records) {
    if (!(target instanceof HTMLElement)) continue;
    if (watched.has(target)) restyled.add(target);
    else
      for (const el of target.querySelectorAll<HTMLElement>(`[${MARK}]`))
        if (watched.has(el)) restyled.add(el);
  }
  if (restyled.size > 0) later();
}

function fontsLoaded(): void {
  turn++;
  reloaded = true;
  fonts.clear();
  for (const el of watched.keys()) restyled.add(el);
  later();
}

function later(): void {
  if (frame === 0) frame = requestAnimationFrame(nextFrame);
}

/** The reads of a frame, then the writes. */
function nextFrame(): void {
  frame = 0;
  const changed = new Set<Watched>();
  for (const el of restyled) {
    const at = watched.get(el);
    if (!at || at.room < 0) continue;
    if (isKept(el)) {
      wait(el);
      continue;
    }
    const font = fontKey(getComputedStyle(el));
    if (font === at.font && !reloaded && !due.has(el)) continue;
    refont(at, font);
    changed.add(at);
  }
  restyled.clear();
  due.clear();
  reloaded = false;
  for (const [el, text] of checked) {
    const at = watched.get(el);
    if (!at || changed.has(at)) continue;
    if (isKept(el)) {
      wait(el, text);
      continue;
    }
    // It holds another text by now (a live line that went on): what the page lays out is not the
    // cut that was drawn. A cut of the new text is checked by itself.
    const held = el.textContent ?? '';
    if (held !== text && collapse(held) !== text) continue;
    if (text !== at.text) {
      // Another text: measured afresh, and what was missed in the last one is checked again.
      at.text = text;
      at.rounds = 0;
      if (at.slack > 0) {
        at.slack = 0;
        changed.add(at);
        continue;
      }
    }
    // The page lays the whole text out in its room: no cut, the room as wide as canvas widths take
    // the text to be (kept for the next texts: a counter's digits change, their font does not).
    // Measured against the room the page gives it now: the observer's last may be from before the
    // text grew (a box as wide as its last, shorter text).
    const whole = wholeWidth(el, at);
    if (whole !== null) {
      at.room = whole.room;
      at.slack = Math.min(0, whole.room - whole.width);
      changed.add(at);
      continue;
    }
    if (at.rounds >= ROUNDS) continue;
    const over = overrun(el, at);
    if (over === 0) continue;
    at.rounds++;
    at.slack += over;
    changed.add(at);
  }
  checked.clear();
  for (const at of changed) hand(at);
}

const px = (value: string): number => Number.parseFloat(value) || 0;

/**
 * A cut text that the page lays out whole in its room (canvas widths took it to be wider: digits of
 * `tabular-nums` narrower there than their own, or its room grew with its text): its width by canvas
 * widths and its room as laid out now, px; null for one that runs over, or one not laid out. Cut or
 * not, the whole text stands on its line, so the page says.
 */
function wholeWidth(el: HTMLElement, at: Watched): { width: number; room: number } | null {
  const width = widthsOf(at.font);
  if (!width || !el.isConnected || !(el.clientWidth > 0) || !(el.offsetWidth > 0)) return null;
  // One that stands at its start has what it does not show off the line: the page lays out only the
  // cut there, never the whole.
  if (el.hasAttribute(ALIGNED)) return null;
  if (el.scrollWidth > el.clientWidth) return null;
  // Its content box to the fraction of a px the cut is made in; under a transform (a dialog that
  // zooms in) the page reports the box scaled, so the layout's whole px.
  const box = el.getBoundingClientRect().width;
  const outer = Math.abs(box - el.offsetWidth) < 1 ? box : el.offsetWidth;
  const style = getComputedStyle(el);
  const inset = (side: 'Left' | 'Right') => px(style[`border${side}Width`]) + px(style[`padding${side}`]);
  return { width: laid(width(at.text)), room: outer - inset('Left') - inset('Right') };
}

/** How far a cut's ellipsis stands past the element's room, whole px: what canvas widths missed. */
function overrun(el: HTMLElement, at: Watched): number {
  const mark = at.mark();
  const width = widthsOf(at.font);
  if (!mark || !width || !el.isConnected) return 0;
  const box = el.getBoundingClientRect();
  const outer = el.offsetWidth;
  // Not laid out (hidden): nothing to check.
  if (!(box.width > 0) || !(outer > 0)) return 0;
  // A transform (a dialog that zooms in) scales what the page reports; the layout is unscaled.
  const scale = box.width / outer;
  const style = getComputedStyle(el);
  const inset = (side: 'Left' | 'Right') => px(style[`border${side}Width`]) + px(style[`padding${side}`]);
  const left = inset('Left');
  const right = inset('Right');
  // The frame can precede ResizeObserver. A cut made for the previous width says nothing about
  // the font in the new one. The observer will have the new cut checked in turn.
  if (Math.abs(outer - left - right - at.room) > HAIR) return 0;
  const place = mark.getBoundingClientRect();
  const ellipsis = width(ELLIPSIS) * scale;
  // At its start the ellipsis has its room and what shows follows it: the line ends where they do.
  if (el.hasAttribute(ALIGNED) && mark.parentElement) {
    const end = mark.parentElement.getBoundingClientRect().right - (box.right - right * scale);
    return end / scale > 0.5 ? Math.ceil(end / scale) : 0;
  }
  // The ellipsis is drawn from its mark the way the mark runs: rightwards, or leftwards.
  const over =
    getComputedStyle(mark).direction === 'rtl'
      ? box.left + left * scale - (place.right - ellipsis)
      : place.left + ellipsis - (box.right - right * scale);
  return over / scale > 0.5 ? Math.ceil(over / scale) : 0;
}

/**
 * Watches `el`, a text that may be cut (`data-cut-text` on it): `set` gets its room and font once
 * they are known and whenever they change; until then it is not cut. `mark` finds its ellipsis
 * while it is cut. Returns the end of the watch. Where nothing measures (no ResizeObserver) it
 * never calls `set`: the CSS truncation stays.
 */
export function watchCut(
  el: HTMLElement,
  set: (box: CutBox) => void,
  mark: () => HTMLElement | null,
): () => void {
  if (typeof ResizeObserver === 'undefined' || typeof requestAnimationFrame !== 'function') return () => {};
  if (!sizes || !looks) {
    sizes = new ResizeObserver(resized);
    looks = new MutationObserver(restyle);
    // The look of the page: its text size, its fonts.
    looks.observe(document.documentElement, { attributes: true });
    document.fonts?.addEventListener('loadingdone', fontsLoaded);
  }
  if (!shows) {
    // A view kept behind another tab that shows again.
    shows = new MutationObserver(shown);
    shows.observe(document.body, { attributes: true, attributeFilter: [KEPT_MARK], subtree: true });
  }
  watched.set(el, { set, room: -1, font: '', slack: 0, text: '', rounds: 0, mark });
  sizes.observe(el);
  const classes = { attributes: true, attributeFilter: ['class', 'style'] };
  looks.observe(el, classes);
  if (el.parentElement) looks.observe(el.parentElement, classes);
  return () => {
    watched.delete(el);
    restyled.delete(el);
    checked.delete(el);
    waiting.delete(el);
    due.delete(el);
    sizes?.unobserve(el);
  };
}

/**
 * After a cut of `text` is drawn: in the next frame, where its ellipsis ran over the room, the room
 * shrinks by as much, a few times at most.
 */
export function checkCut(el: HTMLElement, text: string): void {
  if (!watched.has(el)) return;
  checked.set(el, text);
  later();
}
