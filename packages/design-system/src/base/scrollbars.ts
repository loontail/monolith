// Scroll bars over the content, as on a Mac. No box keeps room for one: the native bars are not drawn
// (styles/scrollbars.css), so what scrolls runs to its edge and nothing moves when a bar comes. One
// layer over the page draws a thin round thumb on the edge of the box the user scrolls (a wheel, a
// key, a touch or a press in it, just before), and of the box whose edge the pointer is in (a strip
// of BAND_PX along it; of boxes inside each other the innermost). It widens while the pointer is in
// the strip, stays while the pointer is there or drags it, and fades out a second after the last
// scroll. Dragging the thumb scrolls its box; a press beside the thumb pages toward the press, again
// and again while held. The wheel and the keys stay the box's own: the layer lets the pointer through
// but while a thumb is dragged, and a press in a strip is taken where it is, before the page hears
// it. A box scrolled by code (a chat that follows what it streams) shows no bar, unless the code
// scrolls it for the user's wheel elsewhere and says so (`scrollsForUser`: the graph's lanes, which
// the wheel over their rows moves).
//
// The layer is above every layer of the page, and where something else lies over a box (a menu, a
// dialog, a panel that floats) that part of its bar is cut away: the page is asked what it shows
// along the bar when the bar comes or its box moves (`elementFromPoint`). So a list in a dialog has
// its bar over the dialog, and the list under the dialog none. A bar never lies over the native
// browser window: no box of the app is under it, and a menu over it has its hole. Where a rounded
// corner clips its box (the sheet's in the frame, a menu's), its track starts past the corner.
//
// What it costs: listeners on the window in the capture phase, passive but the press, that note the
// event and ask for a frame; the frame reads the boxes that scrolled or are under the pointer, and
// what scrolls is looked up once per element (kept, and dropped when the window changes its size).
// Nothing is read while nothing moves. A box that draws a bar of its own (xterm.js) is left alone, and
// one that says all it holds is in view (`data-no-scroll-bar`) has none.
// The viewer frames, documents of their own, follow theirs with this same module
// (src-viewers/shared/frame.ts).

/** The strip along a box's edge that brings its bar under the pointer, px. */
export const BAND_PX = 10;
/** The thumb's distance from the edge, and its thickness at rest (scrollbars.css), px. */
export const INSET_PX = 2;
export const THIN_PX = 4;
/** The shortest a thumb gets, px. */
export const MIN_THUMB_PX = 24;
/** How long a bar stays after the last scroll. */
export const QUIET_MS = 1000;
/** How long it stays after the pointer left its strip, or let its thumb go. */
export const LEAVE_MS = 500;
/** How long its fade out takes (scrollbars.css). */
export const FADE_MS = 300;
/** How long after a wheel, a key, a touch or a press in a box a scroll of it is the user's. */
export const INPUT_MS = 500;
/** A press beside the thumb pages once, then again every REPEAT_MS once it is held for HOLD_MS. */
export const HOLD_MS = 300;
export const REPEAT_MS = 50;
/** The part of what shows that a page moves (Chromium's). */
export const PAGE = 0.875;
/** How far apart the points along a bar are where the page is asked what covers it, px. */
export const SAMPLE_PX = 16;
/** Boxes that draw a bar of their own. */
const OWN_BARS = '.xterm';
/**
 * A box that scrolls only by room it keeps, all it holds in view (Git's rows under Find's window):
 * no bar, though it scrolls.
 */
const NO_BAR = 'data-no-scroll-bar';
/** How long what scrolls is kept of an element before it is looked up again, ms. */
const KEEP_MS = 2000;
/** How long after a press of ours its click and context menu may come, ms. */
const AFTER_MS = 1000;

/** The event of `scrollsForUser`. */
const FOR_USER = 'monolith:scroll-for-user';

/**
 * Code is about to scroll `box` for what the user does elsewhere (their wheel over the rows whose
 * lanes it scrolls): its bar shows as if they scrolled it themselves.
 */
export function scrollsForUser(box: Element): void {
  box.dispatchEvent(new Event(FOR_USER, { bubbles: true }));
}

export type Axis = 'x' | 'y';

/** A part of a track: where it starts and how long it is, px. */
export interface Run {
  readonly start: number;
  readonly length: number;
}

/** The thumb on a track `track` px long, of a box that shows `client` of `content` px, scrolled `at`. */
export function thumbOf(track: number, client: number, content: number, at: number): Run {
  if (track <= 0) return { start: 0, length: 0 };
  const range = content - client;
  if (range <= 0) return { start: 0, length: track };
  const length = Math.min(track, Math.max(MIN_THUMB_PX, (track * client) / content));
  const share = Math.min(1, Math.max(0, at / range));
  return { start: (track - length) * share, length };
}

/** Where a box scrolled `from` goes when its thumb is dragged `moved` px along its track. */
export function draggedTo(from: number, moved: number, track: number, thumb: number, range: number): number {
  const room = track - thumb;
  if (room <= 0 || range <= 0) return from;
  return Math.min(range, Math.max(0, from + (moved * range) / room));
}

/** The way a press `at` px along the track pages: back, forth, or not at all on the thumb. */
export function towards(at: number, thumb: Run): -1 | 0 | 1 {
  if (at < thumb.start) return -1;
  if (at >= thumb.start + thumb.length) return 1;
  return 0;
}

/**
 * The parts of a line `length` px long where `open` holds, asked every `step` px, and to the pixel
 * where it changes. A part shorter than a step between two closed points is not found; a closed one
 * shorter than a step between two open parts is left open (the 6 px edge of a split that stands over
 * a list does not cut its bar, wherever the points fall).
 */
export function openRuns(length: number, open: (at: number) => boolean, step = SAMPLE_PX): Run[] {
  const end = Math.floor(length);
  if (end <= 0) return [];
  const points: number[] = [];
  for (let at = 0; at < end - 1; at += step) points.push(at);
  points.push(end - 1);
  /** The first point after `from` (where `open` is not `to`) where it is, up to `until`. */
  const change = (from: number, until: number, to: boolean): number => {
    let [lo, hi] = [from, until];
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (open(mid) === to) hi = mid;
      else lo = mid;
    }
    return hi;
  };
  const runs: Run[] = [];
  let start: number | null = null;
  let last = -1;
  for (const at of points) {
    const now = open(at);
    if (now && start === null) start = last < 0 ? 0 : change(last, at, true);
    else if (!now && start !== null) {
      runs.push({ start, length: change(last, at, false) - start });
      start = null;
    }
    last = at;
  }
  if (start !== null) runs.push({ start, length: end - start });
  const joined: Run[] = [];
  for (const run of runs) {
    const before = joined.at(-1);
    if (before && run.start - (before.start + before.length) < step)
      joined[joined.length - 1] = { start: before.start, length: run.start + run.length - before.start };
    else joined.push(run);
  }
  return joined;
}

/** The `clip-path` that leaves `runs` of a strip `length` px long along `axis`: '' for all of it. */
export function clipOf(runs: readonly Run[], length: number, axis: Axis): string {
  const [first] = runs;
  if (runs.length === 1 && first && first.start <= 0 && first.start + first.length >= Math.floor(length))
    return '';
  // One rectangle after the other, joined along their side: what lies between two has no area.
  const points = runs.flatMap(({ start, length: long }) => {
    const [a, b] = [`${start}px`, `${start + long}px`];
    return axis === 'y'
      ? [`0 ${a}`, `100% ${a}`, `100% ${b}`, `0 ${b}`]
      : [`${a} 0`, `${a} 100%`, `${b} 100%`, `${b} 0`];
  });
  return `polygon(${points.join(', ')})`;
}

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface Bar {
  readonly box: HTMLElement;
  readonly axis: Axis;
  readonly el: HTMLDivElement;
  readonly thumb: HTMLDivElement;
  /** A scroll shows it until then. */
  until: number;
  /** The pointer is in its strip; over its thumb. */
  hot: boolean;
  over: boolean;
  /** Its thumb is dragged: by which pointer, from where along the axis, the box scrolled how far. */
  drag: { readonly id: number; readonly at: number; readonly from: number } | null;
  /** A press beside the thumb pages while it is held: which way, where along the track it is now. */
  paging: {
    readonly id: number;
    readonly way: -1 | 1;
    at: number;
    timer: ReturnType<typeof setTimeout>;
  } | null;
  shown: boolean;
  /** Its box changed or scrolled: it is drawn again in the next frame. */
  dirty: boolean;
  /** What is around its box scrolled, and the box with it. */
  carried: boolean;
  /** Where it was drawn: its strip, the track's length and the thumb on it, the strip it was cut for. */
  strip: Rect | null;
  /** How far its track starts in from the inset, past a rounded corner that clips its box. */
  lead: number;
  track: number;
  run: Run;
  cut: string;
  /** What was written last, so that a frame that changes nothing writes nothing. */
  readonly drawn: Map<string, string>;
  gone: ReturnType<typeof setTimeout> | undefined;
}

type Written = 'transform' | 'width' | 'height' | 'clipPath';

/**
 * Draws the scroll bars of every box of the window's page, as above. Returns the stop, which takes
 * the layer away.
 */
export function followScrollbars(win: Window & typeof globalThis = window): () => void {
  const doc = win.document;
  if (!doc.body) return () => {};

  const layer = doc.createElement('div');
  layer.className = 'scroll-layer';
  // What the bars do, the wheel and the keys do too.
  layer.setAttribute('aria-hidden', 'true');
  doc.body.append(layer);

  const bars = new Set<Bar>();
  let scrollers = new WeakMap<Element, HTMLElement | null>();
  let keptSince = 0;
  let input: { at: number; target: EventTarget | null } = { at: -Infinity, target: null };
  let pointer: { x: number; y: number; target: Element | null; buttons: number } | null = null;
  let pointed = false;
  /** The boxes that scrolled since the last frame, and whether the user scrolled them. */
  const scrolled = new Map<HTMLElement, boolean>();
  let recut = false;
  /** Until then what a press of ours ends in is ours too (its click, its context menu). */
  let swallowUntil = 0;
  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const now = () => performance.now();
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(draw);
  };
  const ours = (target: EventTarget | null): target is Element =>
    target instanceof win.Element && layer.contains(target);

  // ---- What scrolls ----

  const scrollsBy = (el: Element, axis: Axis): boolean => {
    const style = win.getComputedStyle(el);
    const overflow = axis === 'y' ? style.overflowY : style.overflowX;
    return overflow === 'auto' || overflow === 'scroll' || overflow === 'overlay';
  };
  /**
   * More than rounding is out of view along `axis`, and the box's style lets it scroll there; not in
   * a box that says it has nothing more to show (`NO_BAR`).
   */
  const overflows = (box: HTMLElement, axis: Axis): boolean =>
    (axis === 'y' ? box.scrollHeight - box.clientHeight : box.scrollWidth - box.clientWidth) > 1 &&
    !box.hasAttribute(NO_BAR) &&
    scrollsBy(box, axis);

  /** `el` or the nearest box around it whose style scrolls, unless that draws its own bar. */
  const scrollerOf = (el: Element | null): HTMLElement | null => {
    if (now() - keptSince > KEEP_MS) {
      scrollers = new WeakMap();
      keptSince = now();
    }
    const path: Element[] = [];
    let found: HTMLElement | null = null;
    for (let at = el; at && at !== doc.documentElement && at !== layer; at = at.parentElement) {
      const known = scrollers.get(at);
      if (known !== undefined) {
        found = known;
        break;
      }
      path.push(at);
      if (at.matches(OWN_BARS)) break;
      if (at instanceof win.HTMLElement && (scrollsBy(at, 'y') || scrollsBy(at, 'x'))) {
        found = at.closest(OWN_BARS) ? null : at;
        break;
      }
    }
    for (const e of path) scrollers.set(e, found);
    return found;
  };

  /** The box's padding box on the screen, or null while it shows nothing. */
  const rectOf = (box: HTMLElement): Rect | null => {
    const r = box.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    // A box in a scaled parent (a menu that opens) is drawn larger or smaller than it lays out.
    const sx = box.offsetWidth > 0 ? r.width / box.offsetWidth : 1;
    const sy = box.offsetHeight > 0 ? r.height / box.offsetHeight : 1;
    return {
      x: r.left + box.clientLeft * sx,
      y: r.top + box.clientTop * sy,
      w: box.clientWidth * sx,
      h: box.clientHeight * sy,
    };
  };

  // ---- Rounded corners ----

  let rounders = new WeakMap<HTMLElement, Element[]>();
  let roundersSince = 0;
  const rounded = (style: CSSStyleDeclaration): boolean =>
    [
      style.borderTopLeftRadius,
      style.borderTopRightRadius,
      style.borderBottomLeftRadius,
      style.borderBottomRightRadius,
    ].some((r) => parseFloat(r) > 0);
  /** The box and the boxes around it that clip what it shows with a rounded corner (the sheet). */
  const roundersOf = (box: HTMLElement): Element[] => {
    if (now() - roundersSince > KEEP_MS) {
      rounders = new WeakMap();
      roundersSince = now();
    }
    const known = rounders.get(box);
    if (known) return known;
    const found: Element[] = [];
    for (
      let at: Element | null = box;
      at && at !== doc.body && at !== doc.documentElement;
      at = at.parentElement
    ) {
      const style = win.getComputedStyle(at);
      if ((style.overflowX !== 'visible' || style.overflowY !== 'visible') && rounded(style)) found.push(at);
    }
    rounders.set(box, found);
    return found;
  };
  /**
   * How far a bar's two ends keep in from the rounded corners that clip its box, px: the layer is over
   * everything, so a thumb in such a corner would stand over what is round it (the frame round the
   * sheet). The track starts where the corner's curve ends.
   */
  const roundedEnds = (box: HTMLElement, s: Rect, vertical: boolean): [number, number] => {
    let [lead, tail] = [0, 0];
    for (const el of roundersOf(box)) {
      const c = el.getBoundingClientRect();
      const style = win.getComputedStyle(el);
      const r = (v: string) => (parseFloat(v) || 0) - INSET_PX;
      // The strip's outer side stands within a corner's reach of the clip's side.
      if (vertical) {
        const inset = c.right - (s.x + s.w);
        const [top, bottom] = [r(style.borderTopRightRadius), r(style.borderBottomRightRadius)];
        if (inset < top) lead = Math.max(lead, top - (s.y - c.top));
        if (inset < bottom) tail = Math.max(tail, bottom - (c.bottom - (s.y + s.h)));
      } else {
        const inset = c.bottom - (s.y + s.h);
        const [left, right] = [r(style.borderBottomLeftRadius), r(style.borderBottomRightRadius)];
        if (inset < left) lead = Math.max(lead, left - (s.x - c.left));
        if (inset < right) tail = Math.max(tail, right - (c.right - (s.x + s.w)));
      }
    }
    return [lead, tail];
  };

  /** The innermost box around `target` whose strip the point is in. */
  const stripAt = (target: Element | null, x: number, y: number): { box: HTMLElement; axis: Axis } | null => {
    for (let box = scrollerOf(target); box; box = scrollerOf(box.parentElement)) {
      const r = rectOf(box);
      if (!r || x < r.x || y < r.y || x >= r.x + r.w || y >= r.y + r.h) continue;
      if (x >= r.x + r.w - BAND_PX && overflows(box, 'y')) return { box, axis: 'y' };
      if (y >= r.y + r.h - BAND_PX && overflows(box, 'x')) return { box, axis: 'x' };
    }
    return null;
  };

  /** What the page shows at a point, under the bars. */
  const under = (x: number, y: number): Element | null => {
    const hit = doc.elementFromPoint(x, y);
    if (!hit || !layer.contains(hit)) return hit;
    return doc.elementsFromPoint(x, y).find((e) => !layer.contains(e)) ?? null;
  };

  /** The user scrolled `box`: they turned the wheel, pressed a key, touched or pressed in it just now. */
  const theirs = (box: HTMLElement): boolean => {
    if (now() - input.at > INPUT_MS) return false;
    const t = input.target;
    return (
      t === doc || t === doc.body || t === doc.documentElement || (t instanceof win.Node && box.contains(t))
    );
  };

  // ---- The bars ----

  const sizes = new win.ResizeObserver(() => {
    for (const bar of bars) bar.dirty = true;
    schedule();
  });
  const watched = new Map<HTMLElement, Element[]>();
  /** A bar follows its box's size and its content's: the thumb's length is theirs. */
  const watch = (box: HTMLElement) => {
    if (watched.has(box)) return;
    const els = [box, ...Array.from(box.children).slice(0, 64)];
    for (const el of els) sizes.observe(el);
    watched.set(box, els);
  };
  const unwatch = (box: HTMLElement) => {
    for (const bar of bars) if (bar.box === box) return;
    for (const el of watched.get(box) ?? []) sizes.unobserve(el);
    watched.delete(box);
  };

  const find = (box: HTMLElement, axis: Axis): Bar | undefined => {
    for (const bar of bars) if (bar.box === box && bar.axis === axis) return bar;
    return undefined;
  };

  const make = (box: HTMLElement, axis: Axis): Bar => {
    const el = doc.createElement('div');
    el.className = 'scroll-bar';
    el.dataset.axis = axis;
    const thumb = doc.createElement('div');
    thumb.className = 'scroll-thumb';
    el.append(thumb);
    // The colours of the box's theme: a part of the page may have the other one.
    const style = win.getComputedStyle(box);
    for (const name of ['--thumb', '--thumb-hover']) {
      const value = style.getPropertyValue(name).trim();
      if (value) el.style.setProperty(name, value);
    }
    layer.append(el);
    const bar: Bar = {
      box,
      axis,
      el,
      thumb,
      until: 0,
      hot: false,
      over: false,
      drag: null,
      paging: null,
      shown: false,
      dirty: true,
      carried: false,
      strip: null,
      lead: 0,
      track: 0,
      run: { start: 0, length: 0 },
      cut: '',
      drawn: new Map(),
      gone: undefined,
    };
    bars.add(bar);
    watch(box);
    return bar;
  };

  const flag = (el: HTMLElement, name: string, on: boolean) => {
    if (on !== el.hasAttribute(`data-${name}`)) el.toggleAttribute(`data-${name}`, on);
  };
  /** Its look follows what the pointer does with it; it takes the pointer only while held. */
  const mark = (bar: Bar) => {
    const held = bar.drag !== null || bar.paging !== null;
    flag(bar.el, 'shown', bar.shown);
    flag(bar.el, 'wide', bar.shown && (bar.hot || held));
    flag(bar.el, 'over', bar.shown && bar.over && !held);
    flag(bar.el, 'held', bar.shown && bar.drag !== null);
    flag(bar.el, 'live', bar.shown && held);
  };

  const show = (bar: Bar) => {
    clearTimeout(bar.gone);
    bar.gone = undefined;
    bar.shown = true;
    mark(bar);
  };
  /** It fades out, and is taken away then. */
  const hide = (bar: Bar) => {
    bar.shown = false;
    bar.hot = false;
    bar.over = false;
    mark(bar);
    clearTimeout(bar.gone);
    bar.gone = setTimeout(() => drop(bar), FADE_MS);
  };
  const drop = (bar: Bar) => {
    clearTimeout(bar.gone);
    if (bar.paging) clearTimeout(bar.paging.timer);
    bar.el.remove();
    bars.delete(bar);
    unwatch(bar.box);
  };

  const write = (bar: Bar, el: HTMLElement, name: Written, value: string) => {
    const key = `${el === bar.el ? 'bar' : 'thumb'} ${name}`;
    if (bar.drawn.get(key) === value) return;
    bar.drawn.set(key, value);
    el.style[name] = value;
  };

  /** Reads its box and draws it; false when there is nothing to draw (it is taken away then). */
  const place = (bar: Bar): boolean => {
    const { box, axis, carried } = bar;
    bar.dirty = false;
    bar.carried = false;
    const vertical = axis === 'y';
    const r = box.isConnected ? rectOf(box) : null;
    if (!r || !overflows(box, axis)) {
      drop(bar);
      return false;
    }
    const band = Math.min(BAND_PX, vertical ? r.w : r.h);
    const strip: Rect = vertical
      ? { x: r.x + r.w - band, y: r.y, w: band, h: r.h }
      : { x: r.x, y: r.y + r.h - band, w: r.w, h: band };
    const key = [strip.x, strip.y, strip.w, strip.h].map(Math.round).join(' ');
    // What is around its box scrolled: a bar that only a scroll showed goes at once.
    if (carried && bar.strip && key !== bar.cut && !bar.hot && !bar.drag && !bar.paging) {
      drop(bar);
      return false;
    }
    // Where the other bar would be, this one ends; and it keeps out of a rounded corner that clips its
    // box.
    const corner = overflows(box, vertical ? 'x' : 'y') ? BAND_PX : 0;
    let [lead, tail] = roundedEnds(box, strip, vertical);
    // What floats over its scroller (a pane's glass head, the chat's dock, Git's tools) keeps the
    // track out of it: it runs from the scroll padding at its top to the one at its foot. A scroller
    // that fades out at its ends (`scrollFade`, in a section) has nothing over it: the padding only
    // keeps the keys' row clear of the fades, and the track runs its whole height.
    if (vertical && !box.hasAttribute('data-fade')) {
      const style = win.getComputedStyle(box);
      lead = Math.max(lead, parseFloat(style.scrollPaddingTop) || 0);
      tail = Math.max(tail, parseFloat(style.scrollPaddingBottom) || 0);
    }
    const track = (vertical ? strip.h : strip.w) - 2 * INSET_PX - corner - lead - tail;
    if (track < MIN_THUMB_PX) {
      drop(bar);
      return false;
    }
    const run = vertical
      ? thumbOf(track, box.clientHeight, box.scrollHeight, box.scrollTop)
      : thumbOf(track, box.clientWidth, box.scrollWidth, Math.abs(box.scrollLeft));
    bar.strip = strip;
    bar.lead = lead;
    bar.track = track;
    bar.run = run;

    write(bar, bar.el, 'transform', `translate(${strip.x}px, ${strip.y}px)`);
    write(bar, bar.el, 'width', `${strip.w}px`);
    write(bar, bar.el, 'height', `${strip.h}px`);
    const along = INSET_PX + lead + run.start;
    write(bar, bar.thumb, 'transform', vertical ? `translateY(${along}px)` : `translateX(${along}px)`);
    write(bar, bar.thumb, vertical ? 'height' : 'width', `${run.length}px`);

    if (key !== bar.cut || recut) {
      bar.cut = key;
      const middle = vertical
        ? strip.x + strip.w - INSET_PX - THIN_PX / 2
        : strip.y + strip.h - INSET_PX - THIN_PX / 2;
      const runs = openRuns(vertical ? strip.h : strip.w, (at) => {
        const hit = vertical ? under(middle, strip.y + at) : under(strip.x + at, middle);
        return hit !== null && box.contains(hit);
      });
      flag(bar.el, 'covered', runs.length === 0);
      write(
        bar,
        bar.el,
        'clipPath',
        runs.length === 0 ? '' : clipOf(runs, vertical ? strip.h : strip.w, axis),
      );
    }
    return true;
  };

  /** Where along a bar's track the pointer is, px. */
  const along = (bar: Bar, x: number, y: number): number => {
    const s = bar.strip;
    if (!s) return -1;
    return (bar.axis === 'y' ? y - s.y : x - s.x) - INSET_PX - bar.lead;
  };
  const within = (s: Rect | null, x: number, y: number): boolean =>
    s !== null && x >= s.x && x < s.x + s.w && y >= s.y && y < s.y + s.h;

  /** Which strip the pointer is in: that bar shows and widens, the one it left goes soon. */
  const hover = (t: number) => {
    const p = pointer;
    let found: { box: HTMLElement; axis: Axis } | null = null;
    // A press that selects or drags something of the page is not one on a bar.
    if (p && p.buttons === 0) found = stripAt(ours(p.target) ? under(p.x, p.y) : p.target, p.x, p.y);
    for (const bar of bars) {
      const hot = found !== null && bar.box === found.box && bar.axis === found.axis;
      const over = hot && p !== null && towards(along(bar, p.x, p.y), bar.run) === 0;
      if (hot && !bar.hot) bar.dirty = true;
      if (!hot && bar.hot) bar.until = Math.max(bar.until, t + LEAVE_MS);
      if (hot === bar.hot && over === bar.over) continue;
      bar.hot = hot;
      bar.over = over;
      mark(bar);
    }
    if (found && !find(found.box, found.axis)) make(found.box, found.axis).hot = true;
  };

  const draw = () => {
    frame = 0;
    const t = now();
    if (pointed) {
      pointed = false;
      hover(t);
    }
    for (const [box, mine] of scrolled) {
      for (const bar of bars) {
        if (bar.box === box) bar.dirty = true;
        else if (box.contains(bar.box)) bar.carried = bar.dirty = true;
      }
      if (!mine) continue;
      for (const axis of ['y', 'x'] as const) {
        const bar = find(box, axis) ?? (overflows(box, axis) ? make(box, axis) : undefined);
        if (bar) bar.until = t + QUIET_MS;
      }
    }
    scrolled.clear();
    for (const bar of [...bars]) {
      const wanted = bar.hot || bar.drag !== null || bar.paging !== null || bar.until > t;
      if (!wanted && !bar.shown) continue;
      if ((bar.dirty || recut) && !place(bar)) continue;
      if (wanted && !bar.shown) show(bar);
    }
    recut = false;

    let next = Infinity;
    for (const bar of [...bars]) {
      if (!bar.shown || bar.hot || bar.drag || bar.paging) continue;
      if (bar.until > t) next = Math.min(next, bar.until);
      else hide(bar);
    }
    clearTimeout(timer);
    timer = next < Infinity ? setTimeout(schedule, next - t) : undefined;
  };

  // ---- Pressing and dragging ----

  const held = (id: number): Bar | undefined => {
    for (const bar of bars) if (bar.drag?.id === id || bar.paging?.id === id) return bar;
    return undefined;
  };

  const page = (bar: Bar, way: -1 | 1) => {
    const { box } = bar;
    input = { at: now(), target: box };
    if (bar.axis === 'y') box.scrollTop += way * PAGE * box.clientHeight;
    else box.scrollLeft += way * PAGE * box.clientWidth;
  };
  /** While the press is held, the box goes on paging until the thumb reaches the pointer. */
  const repeat = (bar: Bar) => {
    const p = bar.paging;
    if (!p || towards(p.at, bar.run) !== p.way) return;
    page(bar, p.way);
    p.timer = setTimeout(() => repeat(bar), REPEAT_MS);
  };

  const end = (bar: Bar) => {
    if (bar.paging) clearTimeout(bar.paging.timer);
    bar.drag = null;
    bar.paging = null;
    bar.until = Math.max(bar.until, now() + LEAVE_MS);
    mark(bar);
    pointed = true;
    schedule();
  };

  /** The page hears nothing of what a bar takes: no menu closes, no row opens, the focus stays. */
  const stop = (e: Event, cancel = true) => {
    e.stopImmediatePropagation();
    if (cancel && e.cancelable) e.preventDefault();
  };

  // ---- Listeners ----

  const note = (e: Event) => {
    input = { at: now(), target: e.target };
  };

  const onscroll = (e: Event) => {
    const box = e.target;
    // The page itself never scrolls here: nothing but its boxes.
    if (!(box instanceof win.HTMLElement)) return;
    const mine = theirs(box);
    if (!mine) {
      let moves = false;
      for (const bar of bars) if (box.contains(bar.box)) moves = true;
      if (!moves) return;
    }
    scrolled.set(box, mine || scrolled.get(box) === true);
    schedule();
  };

  const onpointermove = (e: PointerEvent) => {
    const target = e.target instanceof win.Element ? e.target : null;
    pointer = { x: e.clientX, y: e.clientY, target, buttons: e.buttons };
    const bar = held(e.pointerId);
    if (!bar) {
      if (e.buttons !== 0) note(e);
      pointed = true;
      schedule();
      return;
    }
    stop(e, false);
    input = { at: now(), target: bar.box };
    if (bar.paging) bar.paging.at = along(bar, e.clientX, e.clientY);
    else if (bar.drag) {
      const { box } = bar;
      const vertical = bar.axis === 'y';
      const range = vertical ? box.scrollHeight - box.clientHeight : box.scrollWidth - box.clientWidth;
      const moved = (vertical ? e.clientY : e.clientX) - bar.drag.at;
      const to = draggedTo(bar.drag.from, moved, bar.track, bar.run.length, range);
      if (vertical) box.scrollTop = to;
      else box.scrollLeft = to;
    }
  };

  const onpointerdown = (e: PointerEvent) => {
    note(e);
    swallowUntil = 0;
    if (pointer) pointer.buttons = e.buttons;
    let bar: Bar | undefined;
    for (const b of bars) if (b.shown && b.hot && within(b.strip, e.clientX, e.clientY)) bar = b;
    if (!bar) return;
    stop(e);
    swallowUntil = Infinity;
    if (e.button !== 0) return;
    const at = along(bar, e.clientX, e.clientY);
    const way = towards(at, bar.run);
    const { box } = bar;
    const vertical = bar.axis === 'y';
    if (way === 0)
      bar.drag = {
        id: e.pointerId,
        at: vertical ? e.clientY : e.clientX,
        from: vertical ? box.scrollTop : Math.abs(box.scrollLeft),
      };
    else {
      page(bar, way);
      bar.paging = { id: e.pointerId, way, at, timer: setTimeout(() => repeat(bar), HOLD_MS) };
    }
    // Held, the strip takes the pointer, also outside the window.
    mark(bar);
    try {
      bar.el.setPointerCapture(e.pointerId);
    } catch {
      // A pointer the browser does not know (a script's event) is not captured.
    }
  };

  const onpointerup = (e: PointerEvent) => {
    if (pointer) pointer.buttons = e.buttons;
    const bar = held(e.pointerId);
    if (bar) end(bar);
    if (!bar && !ours(e.target) && now() >= swallowUntil) return;
    stop(e);
    if (swallowUntil === Infinity) swallowUntil = now() + AFTER_MS;
  };

  /**
   * What follows a press of ours: its context menu and the click it ends in (on what holds both
   * ends, the strip and what was under it), and whatever lands on a held strip.
   */
  const onmouse = (e: MouseEvent) => {
    if (now() < swallowUntil || ours(e.target)) stop(e);
  };

  const onkey = (e: KeyboardEvent) => {
    note(e);
    // A key's click is the page's.
    swallowUntil = 0;
  };

  const onout = (e: PointerEvent) => {
    if (e.relatedTarget !== null) return;
    // The pointer left the window.
    pointer = null;
    pointed = true;
    schedule();
  };

  const onresize = () => {
    scrollers = new WeakMap();
    recut = true;
    schedule();
  };

  // A menu, a popover, a dialog came or went: what covers the bars is asked again. Not for the text
  // and comment nodes a portal leaves in the body as it comes and goes (a row of a long list scrolled
  // out of view takes its own away): they cover nothing, and asking again reads the page along every
  // bar, a long frame in a long chat that scrolls.
  const children = new win.MutationObserver((records) => {
    if (bars.size === 0) return;
    const element = (nodes: NodeList) => Array.from(nodes).some((n) => n.nodeType === win.Node.ELEMENT_NODE);
    if (!records.some((r) => element(r.addedNodes) || element(r.removedNodes))) return;
    recut = true;
    schedule();
  });
  children.observe(doc.body, { childList: true });

  const passive = { capture: true, passive: true } as const;
  const active = { capture: true } as const;
  const listeners: [string, EventListener, AddEventListenerOptions][] = [
    ['scroll', onscroll, passive],
    ['wheel', note, passive],
    [FOR_USER, note, passive],
    ['keydown', onkey as EventListener, passive],
    ['touchstart', note, passive],
    ['touchmove', note, passive],
    ['pointermove', onpointermove as EventListener, passive],
    ['pointerout', onout as EventListener, passive],
    ['pointerdown', onpointerdown as EventListener, active],
    ['pointerup', onpointerup as EventListener, active],
    ['pointercancel', onpointerup as EventListener, active],
    ['lostpointercapture', onpointerup as EventListener, active],
    ['mousedown', onmouse as EventListener, active],
    ['mouseup', onmouse as EventListener, active],
    ['click', onmouse as EventListener, active],
    ['auxclick', onmouse as EventListener, active],
    ['dblclick', onmouse as EventListener, active],
    ['contextmenu', onmouse as EventListener, active],
    ['resize', onresize, passive],
  ];
  for (const [type, f, options] of listeners) win.addEventListener(type, f, options);

  return () => {
    for (const [type, f, options] of listeners) win.removeEventListener(type, f, options);
    sizes.disconnect();
    children.disconnect();
    if (frame) cancelAnimationFrame(frame);
    clearTimeout(timer);
    for (const bar of [...bars]) drop(bar);
    layer.remove();
  };
}
