// A press that lights where the pointer is and stretches toward it, as glass does under a finger.
// While a row, a tab or a glass button is held (styles/theme.css lights it while it is `:active`):
//   - the light follows the pointer on a quick spring: `--press-x` and `--press-y` on the element,
//     px from its top left corner, on it or a little past its edge;
//   - the plate grows a touch and reaches toward the pointer like a rubber band: the edge nearer the
//     pointer reaches out, the far one stays, the other axis gives a little; inside the plate the
//     pull is small, outside it ever slower toward its limit. No edge goes past the room before an
//     ancestor that clips it (a scrolling list, the tab strip, a head), so nothing is cut, nor
//     further than halfway to the control beside it on that side (the next tab, a button of its
//     toolbar, the row above or below), so it never covers one; toward one it touches (rows flush in
//     a list) it does not grow at all;
//   - dragged further away than the cancel distance, the plate goes back and its light out
//     (`data-held-off`; letting go there does not click, as nowhere off the element); back within
//     it, the press comes back.
// Let go, the plate springs back with a small overshoot (a damped spring, not a curve); till it
// rests it keeps `data-held`, so what it chose comes as its light spreads (theme.css `--motion-pick`).
// With less motion the light follows and nothing stretches; under forced colours, where no glass is
// drawn, nothing happens. One listener on the document hears the presses; frames run only while
// something is held or springs back. A press of the keys (Space) lights from the middle, by CSS.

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

/** Held, the plate follows briskly with little wobble; let go, it bounces back (damping ratio about
 * 0.48); the light follows quicker still, without overshoot. */
export const HELD: Shape = { k: 520, c: 34 };
export const LET_GO: Shape = { k: 320, c: 17 };
export const LIGHT: Shape = { k: 1100, c: 62 };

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
 * across and down), how much it grows on each side while held, how far outside it the press is let
 * go. */
export interface Kind {
  readonly reach: readonly [number, number];
  readonly grow: readonly [number, number];
  readonly cancel: number;
}

/** A tab; a row, whose long plate stretches more soberly; a button, whose small one shows more. */
export const KINDS = {
  tab: { reach: [6, 3], grow: [2, 1], cancel: 56 },
  row: { reach: [5, 2.5], grow: [1.5, 0.75], cancel: 56 },
  button: { reach: [4, 3], grow: [1.5, 1], cancel: 44 },
} as const satisfies Record<string, Kind>;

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
 * How far each edge reaches out (in, where it is less than 0): `g` of the kind's growth (0 to 1) and,
 * on the side of the pointer, the pull (`ex` across, `ey` down); the other axis gives a little, so it
 * reads as one soft body. No edge goes past its room.
 */
export function edgesOf(ex: number, ey: number, g: number, kind: Kind, room: Sides): Sides {
  const [gx, gy] = [kind.grow[0] * g, kind.grow[1] * g];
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

function kindOf(el: Element): Kind {
  if (el.matches('.tab[data-tab-id]')) return KINDS.tab;
  if (el.matches('.row-press')) return KINDS.row;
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
 * down: twice the most an edge reaches out (its growth and its pull) and a px, so the whole px
 * halfway (`roomIn`) is past it. */
export const besideReach = (kind: Kind): [number, number] => [
  2 * (kind.grow[0] + kind.reach[0] + TOUCH),
  2 * (kind.grow[1] + kind.reach[1] + TOUCH),
];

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

/** A plate held, or springing back. */
interface Live {
  readonly el: HTMLElement;
  box: Box;
  origin: [number, number];
  room: Sides;
  kind: Kind;
  /** It stretches: not with less motion, nor when a transform of its own moves it. */
  stretch: boolean;
  held: boolean;
  /** When it was let go (`performance.now()`). */
  letGo: number;
  /** This module raised it over its neighbours (`z-index`). */
  raised: boolean;
  /** What was written on it last: its transform and the light's place. */
  drawn: string;
  ex: Spring;
  ey: Spring;
  g: Spring;
  lx: Spring;
  ly: Spring;
}

/** How long a plate let go stays held at least, ms: what it chose comes in that time (theme.css
 * `--motion-pick`), its light keeping its place as it fades. */
const PICK_MS = 260;

/**
 * Lights and stretches what the pointer presses under `root` while the glass is drawn there
 * (`data-glass`). `media` answers whether less motion is asked for. Returns the stop.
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
  let at: [number, number] = [0, 0];
  let frame = 0;
  let last = 0;

  function aim(s: Live): void {
    const [x, y] = at;
    const { box, kind } = s;
    const off = pastCancel(box, x, y, kind.cancel);
    s.el.toggleAttribute(HELD_OFF_ATTRIBUTE, off);
    const stretch = s.stretch && !off;
    s.ex.to = stretch ? pull(x - (box.left + box.width / 2), box.width / 2, kind.reach[0]) : 0;
    s.ey.to = stretch ? pull(y - (box.top + box.height / 2), box.height / 2, kind.reach[1]) : 0;
    s.g.to = stretch ? 1 : 0;
    [s.lx.to, s.ly.to] = lightAt(box, x, y);
  }

  function paint(s: Live): void {
    const shape = s.stretch
      ? transformOf(s.box, edgesOf(s.ex.v, s.ey.v, s.g.v, s.kind, s.room), s.origin)
      : '';
    const [x, y] = [`${s.lx.v.toFixed(1)}px`, `${s.ly.v.toFixed(1)}px`];
    const drawn = `${shape} ${x} ${y}`;
    if (drawn === s.drawn) return;
    s.drawn = drawn;
    if (s.stretch) s.el.style.transform = shape;
    s.el.style.setProperty('--press-x', x);
    s.el.style.setProperty('--press-y', y);
  }

  function rest(s: Live): void {
    live.delete(s.el);
    if (held === s) held = null;
    const style = s.el.style;
    if (s.stretch) style.removeProperty('transform');
    if (s.raised) style.removeProperty('z-index');
    style.removeProperty('--press-x');
    style.removeProperty('--press-y');
    s.el.removeAttribute(HELD_ATTRIBUTE);
    s.el.removeAttribute(HELD_OFF_ATTRIBUTE);
  }

  function tick(now: number): void {
    frame = 0;
    const dt = Math.min(0.032, Math.max(0, (now - last) / 1000));
    last = now;
    let moving = false;
    for (const s of [...live.values()]) {
      if (!s.el.isConnected) {
        rest(s);
        continue;
      }
      for (const spring of [s.ex, s.ey, s.g]) advance(spring, dt, s.held ? HELD : LET_GO);
      for (const spring of [s.lx, s.ly]) advance(spring, dt, LIGHT);
      const still = [s.ex, s.ey, s.g, s.lx, s.ly].every(atRest);
      if (!s.held && still && now - s.letGo >= PICK_MS) {
        rest(s);
        continue;
      }
      paint(s);
      // Held still, it waits for the pointer to move.
      moving ||= !s.held || !still;
    }
    if (moving) frame = win.requestAnimationFrame(tick);
  }

  function run(): void {
    if (frame !== 0 || live.size === 0) return;
    last = win.performance.now();
    frame = win.requestAnimationFrame(tick);
  }

  function letGo(): void {
    const s = held;
    if (!s) return;
    held = null;
    s.held = false;
    s.letGo = win.performance.now();
    s.el.removeAttribute(HELD_OFF_ATTRIBUTE);
    s.ex.to = 0;
    s.ey.to = 0;
    s.g.to = 0;
    run();
  }

  const onpointerdown = (event: PointerEvent): void => {
    if (event.button !== 0 || !event.isPrimary || !root.hasAttribute('data-glass')) return;
    const el = pressedBy(event.target);
    if (!el) return;
    letGo();
    const m = measure(el);
    at = [event.clientX, event.clientY];
    const [x, y] = lightAt(m.box, ...at);
    let s = live.get(el);
    if (s) {
      // Pressed again while it springs back: the light starts where this press is.
      s.lx = springAt(x);
      s.ly = springAt(y);
    } else {
      s = {
        el,
        box: m.box,
        origin: m.origin,
        room: { left: 0, top: 0, right: 0, bottom: 0 },
        kind: kindOf(el),
        stretch: false,
        held: true,
        letGo: 0,
        raised: false,
        drawn: '',
        ex: springAt(0),
        ey: springAt(0),
        g: springAt(0),
        lx: springAt(x),
        ly: springAt(y),
      };
      live.set(el, s);
    }
    const stretch = !(less?.matches ?? false) && !m.moved;
    if (s.stretch && !stretch) el.style.removeProperty('transform');
    Object.assign(s, { box: m.box, origin: m.origin, held: true, stretch, drawn: '' });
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
    paint(s);
    run();
  };

  const onpointermove = (event: PointerEvent): void => {
    if (!held || !event.isPrimary) return;
    // The button came up where no event told of it, or the plate is dragged now (a tab).
    if ((event.buttons & 1) === 0 || held.el.hasAttribute('data-dragging')) return letGo();
    at = [event.clientX, event.clientY];
    aim(held);
    run();
  };

  // What scrolls under the pointer moves the plate: it is measured again where it stands.
  const onscroll = (): void => {
    if (!held) return;
    const m = measure(held.el);
    held.box = m.box;
    if (held.stretch) held.room = roomOf(held.el, m.box, held.kind);
    aim(held);
    run();
  };

  const capture = { capture: true } as const;
  doc.addEventListener('pointerdown', onpointerdown, capture);
  win.addEventListener('pointermove', onpointermove, capture);
  win.addEventListener('pointerup', letGo, capture);
  win.addEventListener('pointercancel', letGo, capture);
  win.addEventListener('blur', letGo);
  // A drag of what was pressed (a file of the tree, a chat) takes the pointer: the press ends.
  doc.addEventListener('dragstart', letGo, capture);
  doc.addEventListener('scroll', onscroll, { capture: true, passive: true });

  return () => {
    doc.removeEventListener('pointerdown', onpointerdown, capture);
    win.removeEventListener('pointermove', onpointermove, capture);
    win.removeEventListener('pointerup', letGo, capture);
    win.removeEventListener('pointercancel', letGo, capture);
    win.removeEventListener('blur', letGo);
    doc.removeEventListener('dragstart', letGo, capture);
    doc.removeEventListener('scroll', onscroll, capture);
    if (frame !== 0) win.cancelAnimationFrame(frame);
    frame = 0;
    for (const s of [...live.values()]) rest(s);
  };
}
