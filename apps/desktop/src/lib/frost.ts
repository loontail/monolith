// The panes' frost (styles/theme.css under glass, tokens.css `--pane-paint`) is the frame's drawing
// (lib/frame.ts) under a veil of the ground, and each element that paints it stands the drawing's
// layers where the frame has them: at its own place on the window, `--frost-x` and `--frost-y`, px
// from the window's top left corner to its border box, written here on the element's own style. So
// a pane, and what in it hides what scrolls under it (a head over its rows, a foot stuck under them,
// a well, the dock's fade), lines up with the frame round it and with the rest of the pane.
//
// A picture fixed to the window (`background-attachment: fixed`) would line them up by itself, but
// Chromium composites one only with a single layer, no round corners and no shadow, and none at all
// under 150 % (where text keeps its colour fringes). Any other one on the page marks every scroller
// of the window as one the main thread repaints: the compositor then prefers the main thread's new
// content to smoothness and waits for its frame at every vsync of every scroll, so the main thread
// runs about twice the frames and scroll events, and each of its frames that is late makes the
// scroll's frame late.
//
// Each place is a property of the element's own style, never a rule of a sheet: WebKit (macOS) takes
// a sheet whose text changes for a new one, rebuilds the rules of every sheet and styles the whole
// document again, at every step of a resize; a property of one element's own style restyles that
// element alone, in both engines. A component that writes an element's whole style (`style={…}`)
// drops its place with it: it is written again before the frame is drawn.
//
// What paints the frost stands still on the window while what is under it scrolls (theme.css: what
// scrolls is clear), so its place changes with the layout alone. Every place is read again, all at
// once and then written, when one of them, its parent or the window changes its size (a
// ResizeObserver), when one comes (a MutationObserver: a view, a panel, a tab, the Settings window),
// when a transition or an animation in one ends, when a move of the app's own that holds one ends or
// stops (`FROST_SETTLE`: a chat's column gliding as the right panel comes, which no event of CSS
// tells), and when a scroller it is in scrolls (one that sticks to the edge of a scroller in a
// scroller). One in a view kept behind another tab is not read while it is hidden (reading it would
// lay the hidden view out): it is placed as the view shows. One in a scroller that does not stick
// moves with it and paints no frost. A gutter, which paints it only while its scroller is scrolled
// sideways and moves with its rows, is placed by `sideScroll` (components/ui/scrollEdge.ts) as it
// scrolls.

/** What may paint the frost: a pane on the frame, and what in an island may stand on its frost. */
export const FROST_SELECTOR = [
  '[data-island]',
  '[data-side-pane]',
  '[data-dock]',
  '[data-island] :is([data-pane-head], [data-column-heads], .surface-own, .surface-ground, .surface-side, .cm-editor, .cm-panels)',
].join(', ');

/** A view kept mounted behind another tab (shell/CenterArea.svelte): nothing in it is read. */
export const HIDDEN_VIEW = '[data-tab-view][inert]';

/**
 * What a move of the app's own says as it ends or stops, bubbling from what moved (a Web Animation
 * of its own, whose end no event of CSS tells): the places of what it holds are read again.
 */
export const FROST_SETTLE = 'frost-settle';

/** A scroller of the app: what is in one moves as it scrolls. */
const SCROLLER = '.overflow-auto, .overflow-y-auto, .overflow-x-auto, .overflow-y-scroll, .cm-scroller';

/**
 * The attributes that make an element one that may paint the frost, and `inert`, which a view
 * kept behind another tab loses as it shows.
 */
const MARKS = [
  'class',
  'data-island',
  'data-side-pane',
  'data-dock',
  'data-pane-head',
  'data-column-heads',
  'inert',
];

/**
 * Whether `el` may paint the frost and stands still on the window while what is under it scrolls:
 * not in a scroller, or sticking to a scroller's edge.
 */
export function standsStill(el: Element): boolean {
  if (!el.matches(FROST_SELECTOR)) return false;
  return el.classList.contains('sticky') || el.parentElement?.closest(SCROLLER) == null;
}

/** A length in px as CSS writes it. */
const px = (v: number) => `${v.toFixed(4)}px`;

/** Writes a place on `el`'s own style, each of its two values only when it changed. */
function write(el: HTMLElement, x: string, y: string): void {
  const style = el.style;
  if (style.getPropertyValue('--frost-x') !== x) style.setProperty('--frost-x', x);
  if (style.getPropertyValue('--frost-y') !== y) style.setProperty('--frost-y', y);
}

/** Puts `el` at its place on the window on its own style: a gutter, which moves with its rows. */
export function placeFrost(el: HTMLElement): void {
  const box = el.getBoundingClientRect();
  write(el, px(box.left), px(box.top));
}

/**
 * Keeps the place of every element of `root`'s document that may paint the frost on its own style,
 * from now on; returns what stops it.
 */
export function anchorFrost(root: HTMLElement): () => void {
  const doc = root.ownerDocument;
  const win = window;

  /** Each element placed: its place as last written (empty: not yet), and its watched parent. */
  const places = new Map<HTMLElement, { x: string; y: string; parent: Element | null }>();
  /** What the size observer watches, and for how many of the placed. */
  const watched = new Map<Element, number>();
  const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => place());
  /** What to watch from the next frame: one watched while the observer reports could come late. */
  const coming: Element[] = [];
  let frame = 0;

  // A component that wrote an element's whole style dropped its place: written again, before the
  // frame is drawn (a microtask after the write).
  const styles =
    typeof MutationObserver === 'undefined'
      ? null
      : new MutationObserver((records) => {
          for (const { target } of records) {
            const placed = places.get(target as HTMLElement);
            if (placed && placed.x !== '') write(target as HTMLElement, placed.x, placed.y);
          }
        });

  function watch(el: Element | null): void {
    if (!el) return;
    const n = watched.get(el) ?? 0;
    watched.set(el, n + 1);
    if (n === 0) coming.push(el);
  }

  function unwatch(el: Element | null): void {
    if (!el) return;
    const n = (watched.get(el) ?? 0) - 1;
    if (n > 0) {
      watched.set(el, n);
      return;
    }
    watched.delete(el);
    sizes?.unobserve(el);
  }

  function forget(el: HTMLElement): void {
    const placed = places.get(el);
    places.delete(el);
    unwatch(el);
    unwatch(placed?.parent ?? null);
  }

  /**
   * Reads every place again, then writes them: one layout for all, never one per element. What has
   * gone is forgotten; what is in a hidden view waits until it shows.
   */
  function place(): void {
    const read: [HTMLElement, DOMRect][] = [];
    for (const el of places.keys()) {
      if (!el.isConnected) forget(el);
      else if (el.closest(HIDDEN_VIEW) === null) read.push([el, el.getBoundingClientRect()]);
    }
    for (const [el, box] of read) {
      const placed = places.get(el);
      if (!placed) continue;
      placed.x = px(box.left);
      placed.y = px(box.top);
      write(el, placed.x, placed.y);
    }
  }

  /** Takes `el` in when it may paint the frost; whether it is new. */
  function consider(el: Element): boolean {
    if (!(el instanceof HTMLElement) || places.has(el) || !standsStill(el)) return false;
    places.set(el, { x: '', y: '', parent: el.parentElement });
    styles?.observe(el, { attributes: true, attributeFilter: ['style'] });
    watch(el);
    watch(el.parentElement);
    return true;
  }

  /** Reads the places again at the next frame, and starts watching what came. */
  function soon(): void {
    if (frame) return;
    frame = win.requestAnimationFrame(() => {
      frame = 0;
      for (const el of coming.splice(0)) if (watched.has(el)) sizes?.observe(el);
      place();
    });
  }

  const kids =
    typeof MutationObserver === 'undefined'
      ? null
      : new MutationObserver((records) => {
          let found = false;
          let shown = false;
          let gone = false;
          for (const record of records) {
            if (record.type === 'attributes') {
              if (record.attributeName === 'inert')
                shown ||= !(record.target as Element).hasAttribute('inert');
              else if (record.target instanceof Element && consider(record.target)) found = true;
              continue;
            }
            for (const node of record.addedNodes) {
              if (!(node instanceof Element)) continue;
              if (consider(node)) found = true;
              for (const el of node.querySelectorAll(FROST_SELECTOR)) if (consider(el)) found = true;
            }
            if (record.removedNodes.length > 0) gone = true;
          }
          if (found || shown) {
            // One that came, or a view that shows, is placed before the frame that shows it is drawn.
            place();
            soon();
          } else if (gone) {
            // What went is forgotten without reading the places of the rest.
            for (const el of places.keys()) if (!el.isConnected) forget(el);
          }
        });

  /** Whether what changed holds one of the placed. */
  const holds = (target: EventTarget | null): boolean => {
    if (!(target instanceof Node)) return false;
    for (const el of places.keys()) if (target.contains(el)) return true;
    return false;
  };
  const onScroll = (event: Event) => {
    if (event.target === doc || holds(event.target)) soon();
  };
  const onSettle = (event: Event) => {
    if (holds(event.target)) soon();
  };

  for (const el of doc.querySelectorAll(FROST_SELECTOR)) consider(el);
  watch(doc.documentElement);
  for (const el of coming.splice(0)) sizes?.observe(el);
  place();
  kids?.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: MARKS });
  doc.addEventListener('scroll', onScroll, { capture: true, passive: true });
  doc.addEventListener('transitionend', onSettle, { capture: true, passive: true });
  doc.addEventListener('animationend', onSettle, { capture: true, passive: true });
  doc.addEventListener(FROST_SETTLE, onSettle, { capture: true, passive: true });

  return () => {
    if (frame) win.cancelAnimationFrame(frame);
    kids?.disconnect();
    styles?.disconnect();
    sizes?.disconnect();
    doc.removeEventListener('scroll', onScroll, { capture: true });
    doc.removeEventListener('transitionend', onSettle, { capture: true });
    doc.removeEventListener('animationend', onSettle, { capture: true });
    doc.removeEventListener(FROST_SETTLE, onSettle, { capture: true });
    for (const el of places.keys()) {
      el.style.removeProperty('--frost-x');
      el.style.removeProperty('--frost-y');
    }
    places.clear();
    watched.clear();
  };
}
