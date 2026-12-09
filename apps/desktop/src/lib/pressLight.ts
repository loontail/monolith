// A press that a plate answers as glass under a finger: it goes into itself. While a row, a tab or a
// glass button is held (`PRESSED`):
//   - it is held (`data-held`) and shrinks into itself by its size, its long side `PRESS_PX` in on
//     each side, never more than `PRESS_MOST` of it, one scale for both sides (`--press-depth`,
//     which styles/theme.css eases its `--press-s` to in `--motion-press-in` and back from in
//     `--motion-press-out`); its colours change at once (theme.css, `:active`), and no light comes;
//   - from the press till it is back (`BACK_MS` after it is let go) its press is under way
//     (`data-press-in`) and theme.css draws it at its scale where it stands, never in a layer of its
//     own; on Windows every plate stands turned by a hair (theme.css), so what it holds stays on its
//     pixels and only grows smaller and larger about its middle;
//   - dragged further away than the cancel distance it goes back (`data-held-off`; let go there it
//     does not click, as nowhere off it); back within it, the press comes back.
// A press shorter than `PRESS_MS` is held that long, so a quick click shows it whole. A press of the
// keys on a plate that has the focus does the same: Space held, Enter for that least time. Dragged
// (`data-dragging`: a tab along its strip; a file or a chat taken away), its press ends. With less
// motion nothing shrinks: its colours alone answer. Under forced colours, where no glass is drawn,
// nothing happens. A press writes nothing but its marks and its scale. Its scale eases on the page's
// own thread (theme.css), so a press whose page was too busy to draw (a view coming on screen after
// the tab or the chat the press chose) would come late, after that work, as a plate that jumps in
// and out again: while a press is under way each frame says it came (`watch`), and one that comes
// `STALL_MS` or more after the last drops the presses it hid (`stalled`) rather than show them late.
//
// Under the pointer a plate takes a faint light where the pointer is (`data-lit`, theme.css
// `--press-lit`), which follows it on a quick spring (`--press-x`, `--press-y`, px from the plate's
// top left corner), as wide as the plate takes (`--press-round`), its core no higher than a low plate
// (`--press-half`), and goes in the hover's time once the pointer leaves (`LIT_MS`). A press hides it
// at once (theme.css); let go, it comes back where the pointer is. Frames run only while that light
// moves or goes. One listener on the document hears it all.

import { PRESS_IN_MS, PRESS_OUT_MS } from './motion';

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

/** The light under the pointer follows it quickly, without overshoot. */
export const LIGHT: Shape = { k: 2500, c: 96 };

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

/** Whether a spring has come to rest where it goes (px, px a second). */
export const atRest = (s: Spring): boolean => Math.abs(s.v - s.to) < 0.01 && Math.abs(s.vel) < 0.01;

/** A box on the screen, CSS px. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** What a press does on a kind of plate: how far outside it the press is let go (px), and how far
 * round its light under the pointer is at most (px, `lightOf`). */
export interface Kind {
  readonly cancel: number;
  readonly light: number;
}

/** A tab and a row, whose light is wide; a button, whose small plate lets go sooner; the main
 * button, whose light is wider (theme.css draws its core wide and faint). */
export const KINDS = {
  tab: { cancel: 56, light: 120 },
  row: { cancel: 56, light: 120 },
  button: { cancel: 44, light: 60 },
  ink: { cancel: 44, light: 100 },
} as const satisfies Record<string, Kind>;

/** How far a plate's long side goes in on each side while it is held, px, and the most of its size
 * a plate gives: a long row goes in by that, a small button by less. */
export const PRESS_PX = 1.5;
export const PRESS_MOST = 0.04;

/** The scale of a plate of `box`'s size while it is held: its long side `PRESS_PX` in on each side,
 * never more than `PRESS_MOST` of it; the other side by the same share. */
export const scaleOf = ({ width, height }: Pick<Box, 'width' | 'height'>): number =>
  1 - Math.min(PRESS_MOST, (2 * PRESS_PX) / Math.max(1, width, height));

/** The least time a plate is held, ms: a quick click shows its press whole, as long as it takes to
 * go in. */
export const PRESS_MS = PRESS_IN_MS;
/** How long a plate let go keeps its press's scale, ms: its way back and a few frames. */
export const BACK_MS = PRESS_OUT_MS + 70;
/** How long the light under the pointer takes to go once the pointer leaves its plate, ms (the
 * hover's time, `--motion-hover`, and a little). */
export const LIT_MS = 160;
/** A frame that comes this long or longer after the last one, ms: the page was too busy to draw
 * meanwhile (three frames at 60 Hz). */
export const STALL_MS = 50;

/** How far round the light on a plate of `box`'s size is, px (theme.css `--press-r`, from
 * `--press-round`): the kind's, or a little more than the plate's longer side on a small one, so the
 * light on a small button falls off across it and is seen where the pointer is. */
export const lightOf = (box: Pick<Box, 'width' | 'height'>, kind: Kind): number =>
  Math.min(kind.light, Math.max(box.width, box.height) * 1.25);

/** Where the light stands for a pointer at (`x`, `y`): px from the box's top left corner, on it or a
 * little past its edge, so it is seen from outside too. */
export function lightAt(box: Box, x: number, y: number): [number, number] {
  const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
  return [
    clamp(x - box.left, -box.width * 0.08, box.width * 1.08),
    clamp(y - box.top, -box.height * 0.25, box.height * 1.25),
  ];
}

/** Whether a pointer at (`x`, `y`) is further than `cancel` px from the box's edge. */
export function pastCancel(box: Box, x: number, y: number, cancel: number): boolean {
  const out = (at: number, from: number, size: number): number => Math.max(0, from - at, at - (from + size));
  return Math.hypot(out(x, box.left, box.width), out(y, box.top, box.height)) > cancel;
}

/** What a press goes into and the pointer lights: rows, tabs and the glass buttons. */
export const PRESSED =
  '.row-press, .tab[data-tab-id], .glass-plate, .glass-ghost, .glass-ink, .glass-danger, .glass-ghost-danger, .glass-soft-danger, .glass-chip, .glass-solid';
/** What is pressed inside one of them is pressed itself, not the plate round it. */
const INNER =
  'button, a[href], input, select, textarea, [contenteditable="true"], [role="button"], [role="link"], [role="checkbox"], [role="switch"], [role="menuitem"], [data-press]';
/** What cannot be pressed now: off, its reason given, dragged, or in an inert part. */
const OFF = ':disabled, [aria-disabled="true"], [data-why], [data-dragging]';

/** On what is held: at least `PRESS_MS`, till it is let go. */
export const HELD_ATTRIBUTE = 'data-held';
/** On what is held while the pointer is past the cancel distance. */
export const HELD_OFF_ATTRIBUTE = 'data-held-off';
/** On what is pressed, from its press till it is back (`BACK_MS` after). */
export const PRESS_IN_ATTRIBUTE = 'data-press-in';
/** On a plate lit under the pointer, till its light has gone. */
export const LIT_ATTRIBUTE = 'data-lit';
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
  // A row whose body is a button of its own (FileRow's `data-row-open`) is pressed as the row.
  const body =
    inner !== null && inner.matches('[data-row-open]') && inner.parentElement?.closest(PRESSED) === el;
  return inner !== null && inner !== el && el.contains(inner) && !body ? null : el;
}

/** Where `el` stands on the screen. */
function boxOf(el: Element): Box {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: Math.max(1, r.width), height: Math.max(1, r.height) };
}

/** The size of `el` as it is laid out, whatever scale it has now (one let go is on its way back):
 * the box's where layout gives none. */
function sizeOf(el: HTMLElement, box: Box): Pick<Box, 'width' | 'height'> {
  return el.offsetWidth > 0 && el.offsetHeight > 0 ? { width: el.offsetWidth, height: el.offsetHeight } : box;
}

/** The plate held now. */
interface Held {
  readonly el: HTMLElement;
  /** Where it stood as it was pressed: what the cancel distance is measured from. */
  box: Box;
  readonly cancel: number;
  /** When it was pressed (`performance.now()`). */
  readonly at: number;
  /** The keys hold it: Space lets it go, the pointer does not move it. */
  readonly keyed: boolean;
  /** The pointer is past the cancel distance. */
  off: boolean;
}

/** A plate lit under the pointer, or whose light goes. */
interface Lit {
  readonly el: HTMLElement;
  box: Box;
  readonly kind: Kind;
  /** The pointer is over it, no button down. */
  hovered: boolean;
  /** When the pointer left it (`performance.now()`). */
  left: number;
  /** Where its light is, px from its corner. */
  readonly lx: Spring;
  readonly ly: Spring;
  /** What was written on it last. */
  drawn: string;
}

/** What the light under the pointer writes on its plate. */
const LIGHT_PROPS = ['--press-x', '--press-y', '--press-half', '--press-round'] as const;

/**
 * Presses what the pointer or the keys press under `root` while the glass is drawn there
 * (`data-glass`), and lights a plate under the pointer. `media` answers whether less motion is asked
 * for. Returns the stop.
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
  let held: Held | null = null;
  /** What a plate let go waits for: the end of its least time, then of its way back. */
  const waits = new Map<HTMLElement, number>();
  const lights = new Map<HTMLElement, Lit>();
  let hovered: Lit | null = null;
  let frame = 0;
  let last = 0;
  /** The frame that watches a press's frames come, and when the last one came. */
  let beat = 0;
  let beaten = 0;

  // ---- The press ----

  /** What waits on `el` is called off. */
  function unwait(el: HTMLElement): void {
    const wait = waits.get(el);
    if (wait !== undefined) win.clearTimeout(wait);
    waits.delete(el);
  }

  /** In `ms`, `then` on `el`; what waited on it before is called off. */
  function wait(el: HTMLElement, ms: number, then: () => void): void {
    unwait(el);
    waits.set(
      el,
      win.setTimeout(() => {
        waits.delete(el);
        then();
      }, ms),
    );
  }

  /** Its way back is over. */
  function settle(el: HTMLElement): void {
    unwait(el);
    el.removeAttribute(PRESS_IN_ATTRIBUTE);
    el.style.removeProperty('--press-depth');
  }

  /** What a press wrote on `el` goes at once. */
  function drop(el: HTMLElement): void {
    el.removeAttribute(HELD_ATTRIBUTE);
    el.removeAttribute(HELD_OFF_ATTRIBUTE);
    settle(el);
  }

  /** Its press is over: it goes back, and keeps its scale till it is back. */
  function release(el: HTMLElement): void {
    el.removeAttribute(HELD_ATTRIBUTE);
    el.removeAttribute(HELD_OFF_ATTRIBUTE);
    if (el.hasAttribute(PRESS_IN_ATTRIBUTE)) wait(el, BACK_MS, () => settle(el));
    else unwait(el);
  }

  /** Holds `el` pressed: by the pointer at its press, or by the keys. */
  function hold(el: HTMLElement, keyed: boolean): void {
    letGo();
    unwait(el);
    const box = boxOf(el);
    if (less?.matches ?? false) settle(el);
    else {
      // How far in it goes: the scale theme.css puts on it while it is held.
      el.style.setProperty('--press-depth', scaleOf(sizeOf(el, box)).toFixed(4));
      el.setAttribute(PRESS_IN_ATTRIBUTE, '');
      watch();
    }
    el.removeAttribute(HELD_OFF_ATTRIBUTE);
    el.setAttribute(HELD_ATTRIBUTE, '');
    held = { el, box, cancel: kindOf(el).cancel, at: win.performance.now(), keyed, off: false };
  }

  // ---- Its frames ----

  /** Watches the frames come while a press is under way, from now. */
  function watch(): void {
    if (beat !== 0) return;
    beaten = win.performance.now();
    beat = win.requestAnimationFrame(onbeat);
  }

  function onbeat(now: number): void {
    beat = 0;
    const since = beaten;
    beaten = now;
    if (now - since >= STALL_MS) stalled(since);
    if (held?.el.hasAttribute(PRESS_IN_ATTRIBUTE) || waits.size > 0) beat = win.requestAnimationFrame(onbeat);
  }

  /**
   * No frame came since `since`: the page was busy (what a press chose comes on screen), so what a
   * press should have shown meanwhile never was. Shown now, after that work, it would be a plate
   * that jumps in and out again: one let go goes back at once, and one held whose way in fell into
   * that time stays as it is till it is let go. One held that was in before stays in.
   */
  function stalled(since: number): void {
    for (const el of [...waits.keys()]) drop(el);
    if (held && held.at + PRESS_MS > since) settle(held.el);
  }

  /** Lets go of what is held: at once past the cancel distance, where it went back already; else
   * once it has been held its least time. */
  function letGo(): void {
    const s = held;
    if (!s) return;
    held = null;
    const rest = s.at + PRESS_MS - win.performance.now();
    if (s.off || rest <= 0) release(s.el);
    else wait(s.el, rest, () => release(s.el));
  }

  /** The pointer at (`x`, `y`) while `s` is held: past the cancel distance it goes back. */
  function aim(s: Held, x: number, y: number): void {
    const off = pastCancel(s.box, x, y, s.cancel);
    if (off === s.off) return;
    s.off = off;
    s.el.toggleAttribute(HELD_OFF_ATTRIBUTE, off);
  }

  // ---- The light under the pointer ----

  function paint(s: Lit): void {
    const px = (n: number): string => `${n.toFixed(1)}px`;
    const [x, y, half, round] = [px(s.lx.v), px(s.ly.v), px(s.box.height / 2), px(lightOf(s.box, s.kind))];
    const drawn = `${x} ${y} ${half} ${round}`;
    if (drawn === s.drawn) return;
    s.drawn = drawn;
    const style = s.el.style;
    style.setProperty('--press-x', x);
    style.setProperty('--press-y', y);
    style.setProperty('--press-half', half);
    style.setProperty('--press-round', round);
  }

  /** Its light has gone. */
  function unlight(s: Lit): void {
    lights.delete(s.el);
    if (hovered === s) hovered = null;
    for (const name of LIGHT_PROPS) s.el.style.removeProperty(name);
    s.el.removeAttribute(LIT_ATTRIBUTE);
  }

  function tick(now: number): void {
    frame = 0;
    const dt = Math.min(0.032, Math.max(0, (now - last) / 1000));
    last = now;
    let moving = false;
    for (const s of [...lights.values()]) {
      if (!s.el.isConnected || (!s.hovered && now - s.left >= LIT_MS)) {
        unlight(s);
        continue;
      }
      advance(s.lx, dt, LIGHT);
      advance(s.ly, dt, LIGHT);
      paint(s);
      // Lit and still, it waits for the pointer to move; one that goes waits for its time.
      moving ||= !s.hovered || !atRest(s.lx) || !atRest(s.ly);
    }
    if (moving) frame = win.requestAnimationFrame(tick);
  }

  function run(): void {
    if (frame !== 0 || lights.size === 0) return;
    last = win.performance.now();
    frame = win.requestAnimationFrame(tick);
  }

  /** The pointer is over `el` (a plate) at (`x`, `y`), or over none of them. */
  function hover(el: HTMLElement | null, x: number, y: number): void {
    if (hovered && hovered.el !== el) {
      hovered.hovered = false;
      hovered.left = win.performance.now();
      hovered = null;
    }
    if (el) {
      if (!hovered) {
        const box = boxOf(el);
        const found = lights.get(el);
        const [lx, ly] = lightAt(box, x, y);
        hovered = found ?? {
          el,
          box,
          kind: kindOf(el),
          hovered: true,
          left: -Infinity,
          lx: springAt(lx),
          ly: springAt(ly),
          drawn: '',
        };
        hovered.box = box;
        hovered.hovered = true;
        lights.set(el, hovered);
        el.setAttribute(LIT_ATTRIBUTE, '');
        // Its light is where the pointer came in from its first frame.
        if (!found) paint(hovered);
      }
      [hovered.lx.to, hovered.ly.to] = lightAt(hovered.box, x, y);
    }
    run();
  }

  /** Let go over the plate it lights, the light is where the pointer is: it was hidden while held. */
  function relight(x: number, y: number): void {
    if (!hovered) return;
    const [lx, ly] = lightAt(hovered.box, x, y);
    Object.assign(hovered.lx, springAt(lx));
    Object.assign(hovered.ly, springAt(ly));
    paint(hovered);
  }

  // ---- What is heard ----

  const onpointerdown = (event: PointerEvent): void => {
    if (event.button !== 0 || !event.isPrimary || !root.hasAttribute('data-glass')) return;
    const el = pressedBy(event.target);
    if (el) hold(el, false);
  };

  const onpointermove = (event: PointerEvent): void => {
    if (!event.isPrimary) return;
    if (held) {
      if (held.keyed) return;
      // The button came up where no event told of it, or the plate is dragged now (a tab).
      if ((event.buttons & 1) === 0 || held.el.hasAttribute('data-dragging')) return letGo();
      aim(held, event.clientX, event.clientY);
      return;
    }
    if (event.pointerType !== 'mouse' || event.buttons !== 0 || !root.hasAttribute('data-glass')) return;
    hover(pressedBy(event.target), event.clientX, event.clientY);
  };

  // The pointer leaves the window: nothing is lit under it.
  const onpointerout = (event: PointerEvent): void => {
    if (event.relatedTarget === null && hovered) hover(null, 0, 0);
  };

  const onpointerup = (event: PointerEvent): void => {
    if (!held || held.keyed) return;
    const lit = hovered?.el === held.el;
    letGo();
    if (lit) relight(event.clientX, event.clientY);
  };
  const oncancel = (): void => {
    if (held && !held.keyed) letGo();
  };

  const onkeydown = (event: KeyboardEvent): void => {
    const space = event.key === ' ';
    if (!space && event.key !== 'Enter') return;
    if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
    if (!root.hasAttribute('data-glass') || (held && !held.keyed)) return;
    const el = pressedBy(event.target);
    if (!el || el !== event.target || !el.matches(KEYED) || (space && el.matches(LINK))) return;
    hold(el, true);
    // Enter acts as it goes down: the plate is let go at once, and is held its least time.
    if (!space) letGo();
  };
  const onkeyup = (event: KeyboardEvent): void => {
    if (event.key === ' ' && held?.keyed) letGo();
  };

  const onblur = (): void => {
    letGo();
    if (hovered) hover(null, 0, 0);
  };

  // What scrolls under the pointer moves the plate: one held is measured again where it stands; one
  // lit under the pointer is no longer under it.
  const onscroll = (): void => {
    if (hovered && hovered.el !== held?.el) hover(null, 0, 0);
    if (held && !held.keyed) held.box = boxOf(held.el);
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
    if (beat !== 0) win.cancelAnimationFrame(beat);
    beat = 0;
    const pressed = new Set([...waits.keys(), ...(held ? [held.el] : [])]);
    held = null;
    for (const el of pressed) drop(el);
    for (const s of [...lights.values()]) unlight(s);
  };
}
