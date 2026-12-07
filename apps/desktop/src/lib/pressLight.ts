// A press that lights where the pointer is and gives under it, as glass does under a finger.
// While a row, a tab or a glass button is held (styles/theme.css lights it while it is `:active`):
//   - the light follows the pointer on a quick spring: `--press-x` and `--press-y` on the element,
//     px from its top left corner, on it or a little past its edge; a wide glow there, drawn a little
//     toward the plate's middle, as light spreads through glass, and a soft core where the pointer
//     is, which gathers as it presses (`--press-focus`, 0 to 1), flattened to a low plate's height
//     (`--press-half`, half its height), as far round as the plate takes (`--press-round`) (theme.css
//     `--press-lit`). Dragged off the plate, the light
//     thins out, till it is gone at the cancel distance (`--press-near`, 0 to 1);
//   - the plate gives: it sinks into its own box by a few hundredths of its size, at once, and
//     reaches toward the pointer like a rubber band: the edge nearer the pointer reaches out, the
//     other axis gives a little; inside the plate the pull is small, outside it ever slower toward its
//     limit. No edge goes past the room before an ancestor that clips it (a scrolling list, the tab
//     strip, a head), so nothing is cut, nor further than halfway to the control beside it on that
//     side (the next tab, a button of its toolbar, the row above or below), so it never covers one;
//     toward one it touches (rows flush in a list) it does not grow at all;
//   - dragged further away than the cancel distance, the plate goes back and its light out
//     (`data-held-off`; letting go there does not click, as nowhere off the element); back within
//     it, the press comes back.
// Let go where it clicks, the plate comes back and springs a px or so past its size, once, whatever
// its size (damped springs, not curves), and a soft light blooms from the pointer over it and fades
// (`--press-bloom`, its strength, at `--press-bloom-x`, `-y`, `--press-bloom-r` round); a press
// shorter than the give's least time keeps its give till then, so a quick click shows it too. Till it
// rests it keeps `data-held`, so what it chose comes as its light spreads (theme.css `--motion-pick`);
// a row or a tab so chosen marks the root meanwhile (`data-picking`), so what was chosen before goes
// as slowly. A press of the keys (Space held, Enter) on a plate that has the focus does the same from
// its middle. Under the pointer a plate takes a faint light where the pointer is (`data-lit`), which a
// press raises. Dragged (`data-dragging`), its press ends. With less motion the light follows and
// nothing gives, stretches or blooms; under forced colours, where no glass is drawn, nothing happens.
// One listener on the document hears the presses; frames run only while something is held, lit, or
// springs back.

/** A damped spring of unit mass: where it is, how fast it moves, where it goes. */
export interface Spring {
  v: number;
  vel: number;
  to: number;
}

/** A spring at rest at `v`. */
export const springAt = (v: number): Spring => ({ v, vel: 0, to: v });

/** A spring's stiffness and damping. */
export interface Shape {
  readonly k: number;
  readonly c: number;
}

/** Held, the plate follows briskly with little wobble, and gives quicker still (in about 60 ms); let
 * go, it reaches back toward the pointer's pull with a bounce (damping ratio about 0.38), and comes
 * back from its give at once, nearly without one (`BACK`), as it springs past its size (`POP`); the
 * light follows quicker than the plate, without overshoot, and gathers in the press's time. */
export const HELD: Shape = { k: 520, c: 34 };
export const GIVE: Shape = { k: 1600, c: 64 };
export const LET_GO: Shape = { k: 560, c: 18 };
export const BACK: Shape = { k: 900, c: 54 };
export const LIGHT: Shape = { k: 2500, c: 96 };
export const ON: Shape = { k: 1400, c: 75 };

/** The spring past its size as a plate is let go: kicked from 0, it peaks at 1 about 60 ms later and
 * comes back with one small swing the other way, a seventh of it (damping ratio about 0.53). */
export const POP: Shape = { k: 360, c: 20 };
/** How fast the spring past its size starts, so that it peaks at 1. */
export const POP_KICK = 37;

/** The longest step a spring takes, s: a stiff one over a long frame would run away. */
const STEP = 0.004;

/** Moves `s` on by `dt` seconds (semi-implicit Euler, in steps of 4 ms at most). */
export function advance(s: Spring, dt: number, { k, c }: Shape): void {
  const n = Math.max(1, Math.ceil(dt / STEP));
  const h = dt / n;
  for (let i = 0; i < n; i++) {
    s.vel += (-k * (s.v - s.to) - c * s.vel) * h;
    s.v += s.vel * h;
  }
}

/** Whether a spring has come to rest where it goes. */
export const atRest = (s: Spring): boolean => Math.abs(s.v - s.to) < 0.01 && Math.abs(s.vel) < 0.01;

/**
 * The pull toward the pointer along one axis, px, for a pointer `d` px from the plate's middle,
 * `half` its half size: inside the plate up to three tenths of `reach`; outside it a rubber band
 * that gives the rest ever more slowly and never all of it.
 */
export function pull(d: number, half: number, reach: number): number {
  if (reach <= 0 || half <= 0) return 0;
  const inside = Math.max(-half, Math.min(half, d));
  const out = d - inside;
  const near = reach * 0.3 * (inside / half);
  const far = Math.sign(out) * reach * 0.7 * (1 - 1 / (1 + Math.abs(out) / (reach * 3)));
  return near + far;
}

/** What a press does to a kind of plate: how far its edges reach toward the pointer at most (px,
 * across and down), how much of its size it gives while held (a fraction, `giveOf`), how far outside
 * it the press is let go, how far round its light is at most (px, `lightOf`) and its core (a share of
 * that, theme.css `--press-core`). */
export interface Kind {
  readonly reach: readonly [number, number];
  readonly give: number;
  readonly cancel: number;
  readonly light: number;
  readonly core: number;
}

/** A tab; a row, whose long plate stretches more soberly; a button, whose small one shows more; the
 * main button, whose light is wider and its core wide and faint. */
export const KINDS = {
  tab: { reach: [6, 3], give: 0.03, cancel: 56, light: 120, core: 0.3 },
  row: { reach: [5, 2.5], give: 0.025, cancel: 56, light: 120, core: 0.3 },
  button: { reach: [4, 3], give: 0.035, cancel: 44, light: 60, core: 0.3 },
  ink: { reach: [4, 3], give: 0.035, cancel: 44, light: 100, core: 0.5 },
} as const satisfies Record<string, Kind>;

/** The least and the most an edge goes in as a plate gives, px: a small button still shows it, a
 * long row does not shrink from its words. */
export const GIVE_PX: readonly [number, number] = [0.5, 3];

/** How far each edge of a plate of `box`'s size goes in while held, px, across and down: the kind's
 * share of its size, halved for each side, within `GIVE_PX`. */
export function giveOf(box: Pick<Box, 'width' | 'height'>, kind: Kind): [number, number] {
  const side = (size: number): number => Math.min(GIVE_PX[1], Math.max(GIVE_PX[0], (size * kind.give) / 2));
  return [side(box.width), side(box.height)];
}

/** How far round the light on a plate of `box`'s size is, px (theme.css `--press-r`, from
 * `--press-round`): the kind's, or a little more than the plate's longer side on a small one, so the
 * light on a small button falls off across it and is seen where the pointer is. */
export const lightOf = (box: Pick<Box, 'width' | 'height'>, kind: Kind): number =>
  Math.min(kind.light, Math.max(box.width, box.height) * 1.25);

/** The least and the most an edge goes out as a plate let go springs past its size, px: a small
 * button shows it as well as a long row, which does not grow from its words. */
export const OVER_PX: readonly [number, number] = [0.75, 1.5];

/** How far each edge of a plate of `box`'s size goes out at most as it springs past its size, px,
 * across and down: four hundredths of its size within `OVER_PX`. */
export function overOf(box: Pick<Box, 'width' | 'height'>): [number, number] {
  const side = (size: number): number => Math.min(OVER_PX[1], Math.max(OVER_PX[0], size * 0.04));
  return [side(box.width), side(box.height)];
}

/** A box on the screen, CSS px. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** A length at each side of a box: how far an edge reaches out, or may. */
export interface Sides {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** What an ancestor that clips its overflow lets show: the edges of its inside on the axes it clips,
 * infinite on one it does not. */
export type Clip = Sides;

/** How far two boxes may run into each other and still stand side by side, px: rows laid out flush
 * meet within a fraction of a px. */
const TOUCH = 1;

/**
 * How far each edge of `box` may reach: not past where one of `clips` cuts it, nor past halfway to the
 * nearest of `beside` (the controls around it) on that side, so two that reach toward each other
 * meet in the middle; none toward one it touches. One of `beside` is on a side where the two share
 * more than a px across it; one off a corner, or over the box, stands on none. Whole px, never under 0.
 */
export function roomIn(box: Box, clips: readonly Clip[], beside: readonly Box[] = []): Sides {
  let [left, top, right, bottom] = [-Infinity, -Infinity, Infinity, Infinity];
  for (const clip of clips) {
    left = Math.max(left, clip.left);
    top = Math.max(top, clip.top);
    right = Math.min(right, clip.right);
    bottom = Math.min(bottom, clip.bottom);
  }
  const [l, t, r, b] = [box.left, box.top, box.left + box.width, box.top + box.height];
  for (const other of beside) {
    const [ol, ot, or, ob] = [other.left, other.top, other.left + other.width, other.top + other.height];
    // What the two share down a side, and along the top or the foot.
    const down = Math.min(b, ob) - Math.max(t, ot);
    const along = Math.min(r, or) - Math.max(l, ol);
    if (down > TOUCH && along <= TOUCH) {
      if (ol + or > l + r) right = Math.min(right, (r + ol) / 2);
      else left = Math.max(left, (or + l) / 2);
    } else if (along > TOUCH && down <= TOUCH) {
      if (ot + ob > t + b) bottom = Math.min(bottom, (b + ot) / 2);
      else top = Math.max(top, (ob + t) / 2);
    }
  }
  const room = (n: number): number => Math.max(0, Math.floor(n));
  return {
    left: room(l - left),
    top: room(t - top),
    right: room(right - r),
    bottom: room(bottom - b),
  };
}

/**
 * How far each edge reaches out (in, where it is less than 0): in by `g` of its give (`give`, px
 * across and down; 1 held, 0 let go), out by `pop` of how far it springs past its size (`over`, px
 * across and down; 1 at most as it is let go) and, on the side of the pointer, out by the pull (`ex`
 * across, `ey` down); the other axis gives a little, so it reads as one soft body. No edge goes past
 * its room.
 */
export function edgesOf(
  ex: number,
  ey: number,
  g: number,
  give: readonly [number, number],
  room: Sides,
  pop = 0,
  over: readonly [number, number] = [0, 0],
): Sides {
  const [gx, gy] = [over[0] * pop - give[0] * g, over[1] * pop - give[1] * g];
  return {
    left: Math.min(gx + Math.max(0, -ex) - 0.25 * Math.abs(ey), room.left),
    right: Math.min(gx + Math.max(0, ex) - 0.25 * Math.abs(ey), room.right),
    top: Math.min(gy + Math.max(0, -ey) - 0.125 * Math.abs(ex), room.top),
    bottom: Math.min(gy + Math.max(0, ey) - 0.125 * Math.abs(ex), room.bottom),
  };
}

/** The transform that moves `box`'s edges out by `edges`, scaled about its `origin` (its
 * `transform-origin`, px from its top left corner). */
export function transformOf(box: Box, edges: Sides, origin: readonly [number, number]): string {
  const sx = (box.width + edges.left + edges.right) / box.width;
  const sy = (box.height + edges.top + edges.bottom) / box.height;
  const tx = origin[0] * (sx - 1) - edges.left;
  const ty = origin[1] * (sy - 1) - edges.top;
  return `translate(${tx.toFixed(2)}px, ${ty.toFixed(2)}px) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
}

/** Where the light stands for a pointer at (`x`, `y`): px from the box's top left corner, on it or a
 * little past its edge, so it is seen from outside too. */
export function lightAt(box: Box, x: number, y: number): [number, number] {
  const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
  return [
    clamp(x - box.left, -box.width * 0.08, box.width * 1.08),
    clamp(y - box.top, -box.height * 0.25, box.height * 1.25),
  ];
}

/**
 * How much of the light a press held at (`x`, `y`) keeps (0 to 1): all of it on `box`, off it ever
 * less, eased, and none from `cancel` px away, where the press is let go; so dragging away from a
 * plate dims its light before the press ends.
 */
export function nearOf(box: Box, x: number, y: number, cancel: number): number {
  const out = (at: number, from: number, size: number): number => Math.max(0, from - at, at - (from + size));
  const d = Math.hypot(out(x, box.left, box.width), out(y, box.top, box.height));
  return (1 - Math.min(1, d / cancel)) ** 1.5;
}

/** How much the light's core gathers under the pointer before a press, a share of a press's
 * (`--press-focus`): the wide glow carries the light then. */
export const FOCUS_LIT = 0.3;

/** How long the light blooms from where a press is let go, ms. */
export const BLOOM_MS = 320;

/**
 * The bloom of a press let go at (`x`, `y`) on `box` (px from its corner), of a `kind` of plate: how
 * far round it starts (the core of its light, theme.css `--press-core`) and ends, past the plate's
 * farthest corner, so it sweeps all of it.
 */
export function bloomOf(
  box: Pick<Box, 'width' | 'height'>,
  x: number,
  y: number,
  kind: Kind,
): [number, number] {
  const far = Math.hypot(Math.max(x, box.width - x), Math.max(y, box.height - y));
  const from = lightOf(box, kind) * kind.core;
  return [from, Math.max(from * 1.5, far * 1.1)];
}

/** The share of the bloom's time in which it comes up, as the light of the press goes. */
const BLOOM_RISE = 0.12;

/**
 * The bloom `t` ms after it starts: its strength (up to 1 in its first moments, so the light does
 * not jump as the press's own goes, then down to 0, faster at first, as light thins out as it
 * spreads) and how far it has spread (0 to 1, quick then slower), or none once it is over.
 */
export function bloomAt(t: number): [number, number] | null {
  if (t < 0 || t >= BLOOM_MS) return null;
  const p = t / BLOOM_MS;
  const rise = 1 - (1 - Math.min(1, p / BLOOM_RISE)) ** 2;
  const fall = Math.min(1, ((1 - p) / (1 - BLOOM_RISE)) ** 2);
  return [rise * fall, 1 - (1 - p) ** 3];
}

/** Whether a pointer at (`x`, `y`) is further than `cancel` px from the box. */
export function pastCancel(box: Box, x: number, y: number, cancel: number): boolean {
  const out = (at: number, from: number, size: number): number => Math.max(0, from - at, at - (from + size));
  return Math.hypot(out(x, box.left, box.width), out(y, box.top, box.height)) > cancel;
}

/** What a press lights and stretches: rows, tabs and the glass buttons. */
export const PRESSED =
  '.row-press, .tab[data-tab-id], .glass-plate, .glass-ghost, .glass-ink, .glass-danger, .glass-ghost-danger, .glass-soft-danger, .glass-chip, .glass-solid';
/** What is pressed inside one of them is pressed itself, not the plate round it. */
const INNER =
  'button, a[href], input, select, textarea, [contenteditable="true"], [role="button"], [role="link"], [role="checkbox"], [role="switch"], [role="menuitem"], [data-press]';
/** What cannot be pressed now: off, its reason given, dragged, or in an inert part. */
const OFF = ':disabled, [aria-disabled="true"], [data-why], [data-dragging]';

/** On what is held, or springs back after it. */
export const HELD_ATTRIBUTE = 'data-held';
/** On what is held while the pointer is past the cancel distance. */
export const HELD_OFF_ATTRIBUTE = 'data-held-off';
/** On a plate lit under the pointer, till its light has gone. */
export const LIT_ATTRIBUTE = 'data-lit';
/** On the root while a row or a tab let go becomes what was chosen (theme.css). */
export const PICKING_ATTRIBUTE = 'data-picking';
/** What the keys press, its focus on it: Space a button, Enter a link too. */
const KEYED = 'button, [role="button"], [role="tab"], a[href], [role="link"]';
const LINK = 'a[href], [role="link"]';

function kindOf(el: Element): Kind {
  if (el.matches('.tab[data-tab-id]')) return KINDS.tab;
  if (el.matches('.row-press')) return KINDS.row;
  if (el.matches('.glass-ink')) return KINDS.ink;
  return KINDS.button;
}

/** The plate a press on `target` is the press of, or none. */
function pressedBy(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const el = target.closest(PRESSED);
  if (!(el instanceof HTMLElement) || el.matches(OFF) || el.closest('[inert]')) return null;
  const inner = target.closest(INNER);
  return inner !== null && inner !== el && el.contains(inner) ? null : el;
}

/** What stands beside a plate as a control of its own, which its stretch keeps clear of: a field and
 * a segmented control by their rims, not by what they hold. */
const CONTROL = `${PRESSED}, ${INNER}, summary, [role="tab"], [role="option"], [role="treeitem"], [role="row"], [role="radio"], [role="menuitemcheckbox"], [role="menuitemradio"], .glass-field, .glass-groove`;

/** How far from a plate a control can stand and still be in the way of its stretch, px across and
 * down: twice the most an edge reaches out (its pull, and its spring past its size, within the most it
 * gives) and a px, so the whole px halfway (`roomIn`) is past it. */
export const besideReach = (kind: Kind): [number, number] => {
  const back = Math.max(GIVE_PX[1], OVER_PX[1]);
  return [2 * (back + kind.reach[0] + TOUCH), 2 * (back + kind.reach[1] + TOUCH)];
};

/** A parent of more children than this is a long list: what is in it is laid out in its order. */
const LONG = 24;

/**
 * The boxes of the controls around `el` (its box `box`, without what this module does to it) within
 * `far` px across and down. They are looked for outward from it: each ancestor's other children, the
 * nearest first, and in each one that comes within `far`, what is in it, from its end nearest `el`;
 * a control is one (what is in it is its own), a box clear of `far` is passed over and, in a long
 * list, ends the look that way. Up to the first ancestor whose box holds all of `far`: a press looks
 * at a few dozen boxes, however long its list.
 */
function besideOf(el: Element, box: Box, far: readonly [number, number]): Box[] {
  const near = {
    left: box.left - far[0],
    top: box.top - far[1],
    right: box.left + box.width + far[0],
    bottom: box.top + box.height + far[1],
  };
  const found: Box[] = [];
  // Whether `node` comes within `far`: one that is no box (`display: contents`) does, and what is in
  // it speaks for it; one with no size is not drawn, nor is what is in it.
  const look = (node: Element, forward: boolean): boolean => {
    const r = node.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) {
      if (getComputedStyle(node).display === 'contents') inside(node, forward);
      return true;
    }
    if (r.right <= near.left || r.left >= near.right || r.bottom <= near.top || r.top >= near.bottom)
      return false;
    if (node.matches(CONTROL)) found.push({ left: r.left, top: r.top, width: r.width, height: r.height });
    else inside(node, forward);
    return true;
  };
  // Siblings from `first` on, one way.
  const run = (first: Element | null, forward: boolean, long: boolean): void => {
    for (let c = first; c; c = forward ? c.nextElementSibling : c.previousElementSibling)
      if (!look(c, forward) && long) return;
  };
  const inside = (node: Element, forward: boolean): void =>
    run(forward ? node.firstElementChild : node.lastElementChild, forward, node.childElementCount > LONG);
  const root = el.ownerDocument.documentElement;
  for (let at: Element = el, p = el.parentElement; p; at = p, p = p.parentElement) {
    const long = p.childElementCount > LONG;
    run(at.previousElementSibling, false, long);
    run(at.nextElementSibling, true, long);
    if (p === root) break;
    const b = p.getBoundingClientRect();
    if (b.left <= near.left && b.top <= near.top && b.right >= near.right && b.bottom >= near.bottom) break;
  }
  return found;
}

/** An `overflow` that clips. */
const CLIPS = new Set(['hidden', 'clip', 'scroll', 'auto']);

/** The ancestors of `el` that clip what overflows them. */
function clipsOf(el: Element): Clip[] {
  const clips: Clip[] = [];
  const root = el.ownerDocument.documentElement;
  for (let p = el.parentElement; p && p !== root; p = p.parentElement) {
    const style = getComputedStyle(p);
    const paint = /\b(?:paint|strict|content)\b/u.test(style.contain);
    const [x, y] = [paint || CLIPS.has(style.overflowX), paint || CLIPS.has(style.overflowY)];
    if (!x && !y) continue;
    const b = p.getBoundingClientRect();
    const [left, top] = [b.left + p.clientLeft, b.top + p.clientTop];
    clips.push({
      left: x ? left : -Infinity,
      right: x ? left + p.clientWidth : Infinity,
      top: y ? top : -Infinity,
      bottom: y ? top + p.clientHeight : Infinity,
    });
  }
  return clips;
}

/** The room of `el`'s edges at `box`: before what clips it and halfway to the controls beside it. */
const roomOf = (el: Element, box: Box, kind: Kind): Sides =>
  roomIn(box, clipsOf(el), besideOf(el, box, besideReach(kind)));

/** What is measured of a plate without the transform this module puts on it. */
interface Measure {
  box: Box;
  origin: [number, number];
  /** It is moved by a transform of its own: it is not stretched. */
  moved: boolean;
}

function measure(el: HTMLElement): Measure {
  const was = el.style.transform;
  el.style.transform = '';
  const r = el.getBoundingClientRect();
  const style = getComputedStyle(el);
  const [ox = 0, oy = 0] = style.transformOrigin.split(' ').map((n) => Number.parseFloat(n) || 0);
  const moved = style.transform !== '' && style.transform !== 'none';
  el.style.transform = was;
  return {
    box: { left: r.left, top: r.top, width: Math.max(1, r.width), height: Math.max(1, r.height) },
    origin: [ox, oy],
    moved,
  };
}

/** A plate held, lit under the pointer, or springing back. */
interface Live {
  readonly el: HTMLElement;
  box: Box;
  origin: [number, number];
  room: Sides;
  kind: Kind;
  /** How far each edge goes in as it gives, and out as it springs past its size, px across and down. */
  give: [number, number];
  over: [number, number];
  /** It gives and blooms: not with less motion. */
  motion: boolean;
  /** It gives and stretches: with motion, and while pressed, unless a transform of its own moves it. */
  stretch: boolean;
  /** Pressed now. */
  held: boolean;
  /** Let go, springing back, blooming, or becoming what it chose. */
  back: boolean;
  /** The pointer is over it, no button down (`data-lit`). */
  hovered: boolean;
  /** The pointer is past the cancel distance while it is held. */
  off: boolean;
  /** When it was pressed, let go, and left by the pointer (`performance.now()`). */
  pressed: number;
  letGo: number;
  left: number;
  /** When its give is let go: as it is let go, or the give's least time after the press; infinite
   * while it is held. */
  release: number;
  /** Where its light blooms from as its give is let go (px from its corner), and how far round it
   * starts and ends; none where letting go does not click. */
  bloom: readonly [number, number, number, number] | null;
  /** Its spring past its size has been kicked. */
  popped: boolean;
  /** Let go, it becomes what was chosen in its list (`data-picking`). */
  picks: boolean;
  /** This module raised it over its neighbours (`z-index`). */
  raised: boolean;
  /** What was written on it last: its transform and the light's. */
  drawn: string;
  ex: Spring;
  ey: Spring;
  g: Spring;
  lx: Spring;
  ly: Spring;
  /** How much a press gathers its light, 0 to 1 (`--press-focus`). */
  on: Spring;
  /** How much of the light the pointer's distance leaves it, 0 to 1 (`--press-near`). */
  near: Spring;
  /** How far past its size it springs, a share of `over`. */
  pop: Spring;
}

/** How long a plate let go stays held at least, ms: what it chose comes in that time (theme.css
 * `--motion-pick`), its light keeping its place as it fades. */
const PICK_MS = 260;
/** The least time a plate gives for, ms: a quick click shows it too. */
const GIVE_MS = 80;
/** How long a button's light under the pointer takes to go once the pointer leaves it, ms (the
 * hover's time, `--motion-hover`, and a little). */
const LIT_MS = 160;

/** What the light of a press writes on the plate: its bloom's, and its place, the plate's half
 * height, how near the pointer is and how gathered the light (`paint`). */
const BLOOM = ['--press-bloom', '--press-bloom-r', '--press-bloom-x', '--press-bloom-y'] as const;
const PROPS = [
  '--press-x',
  '--press-y',
  '--press-half',
  '--press-round',
  '--press-near',
  '--press-focus',
  ...BLOOM,
] as const;

/**
 * Lights, gives and stretches what the pointer or the keys press under `root` while the glass is
 * drawn there (`data-glass`), and lights a plate under the pointer. `media` answers whether less
 * motion is asked for. Returns the stop.
 */
export function followPress(
  root: HTMLElement = document.documentElement,
  media: ((query: string) => MediaQueryList) | null = typeof window.matchMedia === 'function'
    ? window.matchMedia.bind(window)
    : null,
): () => void {
  const doc = root.ownerDocument;
  const win = window;
  const less = media?.('(prefers-reduced-motion: reduce)') ?? null;
  const live = new Map<HTMLElement, Live>();
  let held: Live | null = null;
  /** What is held is held by the keys: Space lets it go, the pointer does not move it. */
  let keyed = false;
  let hovered: Live | null = null;
  let at: [number, number] = [0, 0];
  let frame = 0;
  let last = 0;

  function liveOf(el: HTMLElement, box: Box, origin: [number, number], light: [number, number]): Live {
    const found = live.get(el);
    if (found) return found;
    const kind = kindOf(el);
    const s: Live = {
      el,
      box,
      origin,
      room: { left: 0, top: 0, right: 0, bottom: 0 },
      kind,
      give: giveOf(box, kind),
      over: overOf(box),
      motion: false,
      stretch: false,
      held: false,
      back: false,
      hovered: false,
      off: false,
      pressed: 0,
      letGo: 0,
      left: -Infinity,
      release: -Infinity,
      bloom: null,
      popped: false,
      picks: false,
      raised: false,
      drawn: '',
      ex: springAt(0),
      ey: springAt(0),
      g: springAt(0),
      lx: springAt(light[0]),
      ly: springAt(light[1]),
      on: springAt(0),
      near: springAt(1),
      pop: springAt(0),
    };
    live.set(el, s);
    return s;
  }

  function aim(s: Live): void {
    const [x, y] = at;
    const { box, kind } = s;
    s.off = s.held && !keyed && pastCancel(box, x, y, kind.cancel);
    s.el.toggleAttribute(HELD_OFF_ATTRIBUTE, s.off);
    const stretch = s.held && s.stretch && !s.off;
    s.ex.to = stretch ? pull(x - (box.left + box.width / 2), box.width / 2, kind.reach[0]) : 0;
    s.ey.to = stretch ? pull(y - (box.top + box.height / 2), box.height / 2, kind.reach[1]) : 0;
    s.on.to = s.held && !s.off ? 1 : 0;
    s.near.to = s.held && !keyed ? nearOf(box, x, y, kind.cancel) : 1;
    [s.lx.to, s.ly.to] = lightAt(box, x, y);
  }

  function paint(s: Live, now: number): void {
    const shape =
      s.stretch && (s.held || s.back)
        ? transformOf(s.box, edgesOf(s.ex.v, s.ey.v, s.g.v, s.give, s.room, s.pop.v, s.over), s.origin)
        : '';
    const px = (n: number): string => `${n.toFixed(1)}px`;
    const share = (n: number): string => Math.min(1, Math.max(0, n)).toFixed(3);
    const [x, y] = [s.lx.v, s.ly.v];
    const half = px(s.box.height / 2);
    const round = px(lightOf(s.box, s.kind));
    const near = share(s.near.v);
    const focus = share(FOCUS_LIT + (1 - FOCUS_LIT) * s.on.v);
    const at = bloomAt(now - s.release);
    const bloom: [string, string, string, string] | null =
      s.bloom && at
        ? [
            at[0].toFixed(3),
            px(s.bloom[2] + (s.bloom[3] - s.bloom[2]) * at[1]),
            px(s.bloom[0]),
            px(s.bloom[1]),
          ]
        : null;
    const drawn = `${shape} ${px(x)} ${px(y)} ${half} ${round} ${near} ${focus} ${bloom?.join(' ') ?? ''}`;
    if (drawn === s.drawn) return;
    s.drawn = drawn;
    const style = s.el.style;
    if (shape !== '') style.transform = shape;
    style.setProperty('--press-x', px(x));
    style.setProperty('--press-y', px(y));
    style.setProperty('--press-half', half);
    style.setProperty('--press-round', round);
    style.setProperty('--press-near', near);
    style.setProperty('--press-focus', focus);
    if (bloom) {
      const [strength, round, bx, by] = bloom;
      style.setProperty('--press-bloom', strength);
      style.setProperty('--press-bloom-r', round);
      style.setProperty('--press-bloom-x', bx);
      style.setProperty('--press-bloom-y', by);
    } else for (const name of BLOOM) style.removeProperty(name);
  }

  /** Its press is over: what the press wrote on it goes; its light under the pointer stays. */
  function unpress(s: Live): void {
    const style = s.el.style;
    if (s.stretch) style.removeProperty('transform');
    if (s.raised) style.removeProperty('z-index');
    Object.assign(s, { stretch: false, raised: false, back: false, bloom: null, picks: false, drawn: '' });
    s.el.removeAttribute(HELD_ATTRIBUTE);
    s.el.removeAttribute(HELD_OFF_ATTRIBUTE);
  }

  function rest(s: Live): void {
    unpress(s);
    live.delete(s.el);
    if (held === s) held = null;
    if (hovered === s) hovered = null;
    for (const name of PROPS) s.el.style.removeProperty(name);
    s.el.removeAttribute(LIT_ATTRIBUTE);
  }

  /** Whether a row or a tab let go is becoming what was chosen (`data-picking` on the root). */
  function picking(): void {
    root.toggleAttribute(
      PICKING_ATTRIBUTE,
      [...live.values()].some((s) => s.picks),
    );
  }

  function tick(now: number): void {
    frame = 0;
    const dt = Math.min(0.032, Math.max(0, (now - last) / 1000));
    last = now;
    let moving = false;
    // Dragged now (a tab taken along the strip): its press is over.
    if (held && !keyed && held.el.hasAttribute('data-dragging')) letGo(false);
    for (const s of [...live.values()]) {
      if (!s.el.isConnected) {
        rest(s);
        continue;
      }
      const giving = s.stretch && !s.off && (s.held || now < s.release);
      s.g.to = giving ? 1 : 0;
      // Let go where it clicks, as its give is let go: it springs past its size.
      if (s.back && s.bloom !== null && s.stretch && !s.popped && now >= s.release) {
        s.popped = true;
        s.pop.vel = POP_KICK;
      }
      for (const spring of [s.ex, s.ey]) advance(spring, dt, s.held ? HELD : LET_GO);
      advance(s.g, dt, giving ? GIVE : BACK);
      advance(s.pop, dt, POP);
      for (const spring of [s.lx, s.ly, s.near]) advance(spring, dt, LIGHT);
      advance(s.on, dt, ON);
      const still = [s.ex, s.ey, s.g, s.pop, s.lx, s.ly, s.on, s.near].every(atRest);
      const blooming = s.bloom !== null && now - s.release < BLOOM_MS;
      if (s.back && still && !blooming && now >= s.release && now - s.letGo >= PICK_MS) unpress(s);
      if (!s.held && !s.back && !s.hovered && now - s.left >= LIT_MS) {
        rest(s);
        continue;
      }
      paint(s, now);
      // Held or lit, and still, it waits for the pointer to move.
      moving ||= !still || s.back || (!s.held && !s.hovered);
    }
    picking();
    if (moving) frame = win.requestAnimationFrame(tick);
  }

  function run(): void {
    if (frame !== 0 || live.size === 0) return;
    last = win.performance.now();
    frame = win.requestAnimationFrame(tick);
  }

  /** Lets go of what is held; where that clicks, its light blooms. */
  function letGo(click: boolean): void {
    const s = held;
    if (!s) return;
    held = null;
    keyed = false;
    const now = win.performance.now();
    s.held = false;
    s.back = true;
    s.letGo = now;
    s.release = s.off ? now : Math.max(now, s.pressed + GIVE_MS);
    s.bloom =
      click && !s.off && s.motion ? [s.lx.v, s.ly.v, ...bloomOf(s.box, s.lx.v, s.ly.v, s.kind)] : null;
    s.picks = click && !s.off && s.kind !== KINDS.button && s.kind !== KINDS.ink;
    s.off = false;
    s.el.removeAttribute(HELD_OFF_ATTRIBUTE);
    s.ex.to = 0;
    s.ey.to = 0;
    s.on.to = 0;
    picking();
    run();
  }

  /** Holds `el` pressed at (`x`, `y`), or in its middle. */
  function hold(el: HTMLElement, point: [number, number] | null): void {
    letGo(false);
    const m = measure(el);
    const now = win.performance.now();
    at = point ?? [m.box.left + m.box.width / 2, m.box.top + m.box.height / 2];
    const light = lightAt(m.box, ...at);
    const fresh = !live.has(el);
    const s = liveOf(el, m.box, m.origin, light);
    // Pressed again while it springs back: the light starts where this press is.
    if (!fresh && !s.hovered) [s.lx, s.ly] = [springAt(light[0]), springAt(light[1])];
    const motion = !(less?.matches ?? false);
    const stretch = motion && !m.moved;
    if (s.stretch && !stretch) el.style.removeProperty('transform');
    Object.assign(s, {
      box: m.box,
      origin: m.origin,
      give: giveOf(m.box, s.kind),
      over: overOf(m.box),
      motion,
      stretch,
      held: true,
      back: false,
      pressed: now,
      release: Infinity,
      bloom: null,
      popped: false,
      picks: false,
      drawn: '',
    });
    if (stretch) {
      s.room = roomOf(el, m.box, s.kind);
      // Over its neighbours while it reaches out, where it stands on a layer of its own already.
      if (!s.raised && el.style.zIndex === '' && getComputedStyle(el).position !== 'static') {
        el.style.zIndex = '3';
        s.raised = true;
      }
    }
    el.setAttribute(HELD_ATTRIBUTE, '');
    held = s;
    aim(s);
    paint(s, now);
    run();
  }

  /** The pointer is over `el` (a plate) at (`x`, `y`), or over none of them. */
  function hover(el: HTMLElement | null, x: number, y: number): void {
    if (hovered && hovered.el !== el) {
      hovered.hovered = false;
      hovered.left = win.performance.now();
      hovered = null;
    }
    if (el) {
      at = [x, y];
      if (!hovered) {
        const m = measure(el);
        const fresh = !live.has(el);
        hovered = liveOf(el, m.box, m.origin, lightAt(m.box, x, y));
        if (!hovered.held && !hovered.back) [hovered.box, hovered.origin] = [m.box, m.origin];
        hovered.hovered = true;
        el.setAttribute(LIT_ATTRIBUTE, '');
        // Its light is where the pointer came in from its first frame.
        if (fresh) paint(hovered, win.performance.now());
      }
      aim(hovered);
    }
    run();
  }

  const onpointerdown = (event: PointerEvent): void => {
    if (event.button !== 0 || !event.isPrimary || !root.hasAttribute('data-glass')) return;
    const el = pressedBy(event.target);
    if (el) hold(el, [event.clientX, event.clientY]);
  };

  const onpointermove = (event: PointerEvent): void => {
    if (!event.isPrimary) return;
    if (held) {
      if (keyed) return;
      // The button came up where no event told of it, or the plate is dragged now (a tab).
      if ((event.buttons & 1) === 0 || held.el.hasAttribute('data-dragging')) return letGo(false);
      at = [event.clientX, event.clientY];
      aim(held);
      run();
      return;
    }
    if (event.pointerType !== 'mouse' || event.buttons !== 0 || !root.hasAttribute('data-glass')) return;
    hover(pressedBy(event.target), event.clientX, event.clientY);
  };

  // The pointer leaves the window: nothing is lit under it.
  const onpointerout = (event: PointerEvent): void => {
    if (event.relatedTarget === null && hovered) hover(null, ...at);
  };

  // Let go over what it pressed, it clicks; elsewhere it does not.
  const onpointerup = (event: PointerEvent): void =>
    letGo(held !== null && event.target instanceof Node && held.el.contains(event.target));
  const oncancel = (): void => letGo(false);

  const onkeydown = (event: KeyboardEvent): void => {
    const space = event.key === ' ';
    if (!space && event.key !== 'Enter') return;
    if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
    if (!root.hasAttribute('data-glass') || (held && !keyed)) return;
    const el = pressedBy(event.target);
    if (!el || el !== event.target || !el.matches(KEYED) || (space && el.matches(LINK))) return;
    hold(el, null);
    keyed = true;
    // Enter acts as it goes down: the plate is let go at once, and gives for its least time.
    if (!space) letGo(true);
  };
  const onkeyup = (event: KeyboardEvent): void => {
    if (event.key === ' ' && keyed) letGo(true);
  };

  const onblur = (): void => {
    letGo(false);
    if (hovered) hover(null, ...at);
  };

  // What scrolls under the pointer moves the plate: it is measured again where it stands; one lit
  // under the pointer is no longer under it.
  const onscroll = (): void => {
    if (hovered && !hovered.held) hover(null, ...at);
    if (!held) return;
    const m = measure(held.el);
    held.box = m.box;
    if (held.stretch) held.room = roomOf(held.el, m.box, held.kind);
    if (keyed) at = [m.box.left + m.box.width / 2, m.box.top + m.box.height / 2];
    aim(held);
    run();
  };

  const capture = { capture: true } as const;
  doc.addEventListener('pointerdown', onpointerdown, capture);
  win.addEventListener('pointermove', onpointermove, capture);
  win.addEventListener('pointerup', onpointerup, capture);
  win.addEventListener('pointercancel', oncancel, capture);
  doc.addEventListener('pointerout', onpointerout, capture);
  doc.addEventListener('keydown', onkeydown, capture);
  doc.addEventListener('keyup', onkeyup, capture);
  win.addEventListener('blur', onblur);
  // A drag of what was pressed (a file of the tree, a chat) takes the pointer: the press ends.
  doc.addEventListener('dragstart', oncancel, capture);
  doc.addEventListener('scroll', onscroll, { capture: true, passive: true });

  return () => {
    doc.removeEventListener('pointerdown', onpointerdown, capture);
    win.removeEventListener('pointermove', onpointermove, capture);
    win.removeEventListener('pointerup', onpointerup, capture);
    win.removeEventListener('pointercancel', oncancel, capture);
    doc.removeEventListener('pointerout', onpointerout, capture);
    doc.removeEventListener('keydown', onkeydown, capture);
    doc.removeEventListener('keyup', onkeyup, capture);
    win.removeEventListener('blur', onblur);
    doc.removeEventListener('dragstart', oncancel, capture);
    doc.removeEventListener('scroll', onscroll, capture);
    if (frame !== 0) win.cancelAnimationFrame(frame);
    frame = 0;
    for (const s of [...live.values()]) rest(s);
    root.removeAttribute(PICKING_ATTRIBUTE);
  };
}
