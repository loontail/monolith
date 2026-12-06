// The panes' frost (styles/theme.css under glass, tokens.css `--pane-paint`) is the frame's drawing
// (lib/frame.ts) under a veil of the ground, and each element that paints it stands the drawing's
// layers where the frame has them: at its own place on the window, `--frost-x` and `--frost-y`, px
// from the window's top left corner to its border box, written here. So a pane, and what in it hides
// what scrolls under it (a head over its rows, a foot stuck under them, a well, the dock's fade),
// lines up with the frame round it and with the rest of the pane.
//
// A picture fixed to the window (`background-attachment: fixed`) would line them up by itself, but
// Chromium composites one only with a single layer, no round corners and no shadow, and none at all
// under 150 % (where text keeps its colour fringes). Any other one on the page marks every scroller
// of the window as one the main thread repaints: the compositor then prefers the main thread's new
// content to smoothness and waits for its frame at every vsync of every scroll, so the main thread
// runs about twice the frames and scroll events, and each of its frames that is late makes the
// scroll's frame late.
//
// What paints the frost stands still on the window while what is under it scrolls (theme.css: what
// scrolls is clear), so its place changes with the layout alone. Every place is read again, all at
// once, when one of them, its parent or the window changes its size (a ResizeObserver), when one comes
// (a MutationObserver: a view, a panel, a tab, the Settings window), when a transition or an animation
// in one ends, and when a scroller it is in scrolls (one that sticks to the edge of a scroller in a
// scroller). One in a scroller that does not stick moves with it and paints no frost. A gutter, which
// paints it only while its scroller is scrolled sideways and moves with its rows, is placed by
// `sideScroll` (components/ui/scrollEdge.ts) as it scrolls.

/** The attribute that names an element's rule in the sheet of places. */
export const FROST_ATTRIBUTE = 'data-frost';

/** What may paint the frost: a pane on the frame, and what in an island may stand on its frost. */
export const FROST_SELECTOR = [
  '[data-island]',
  '[data-side-pane]',
  '[data-dock]',
  '[data-island] :is([data-pane-head], [data-column-heads], .surface-own, .surface-ground, .surface-side, .cm-editor, .cm-panels)',
].join(', ');

/** A scroller of the app: what is in one moves as it scrolls. */
const SCROLLER = '.overflow-auto, .overflow-y-auto, .overflow-x-auto, .overflow-y-scroll, .cm-scroller';

/** The attributes that make an element one that may paint the frost. */
const MARKS = ['class', 'data-island', 'data-side-pane', 'data-dock', 'data-pane-head', 'data-column-heads'];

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

/** The rule that puts the element named `id` at `box` on the window. */
export function placeRule(id: number, box: { left: number; top: number }): string {
  return `[${FROST_ATTRIBUTE}="${id}"]{--frost-x:${px(box.left)};--frost-y:${px(box.top)}}`;
}

/** Puts `el` at its place on the window on its own style: a gutter, which moves with its rows. */
export function placeFrost(el: HTMLElement): void {
  const box = el.getBoundingClientRect();
  el.style.setProperty('--frost-x', px(box.left));
  el.style.setProperty('--frost-y', px(box.top));
}

/**
 * Keeps the place of every element of `root`'s document that may paint the frost in a sheet of its
 * own, from now on; returns what stops it. Its rules name the elements by `data-frost`, not by their
 * own style, which a component may write whole.
 */
export function anchorFrost(root: HTMLElement): () => void {
  const doc = root.ownerDocument;
  const view = doc.defaultView;
  const sheet = doc.createElement('style');
  sheet.setAttribute('data-frost-places', '');
  doc.head.append(sheet);

  /** Each element placed, the number of its rule, the rule and the parent it is watched through. */
  const places = new Map<Element, { id: number; rule: string; parent: Element | null }>();
  let last = 0;
  /** What the size observer watches, and for how many of the placed. */
  const watched = new Map<Element, number>();
  const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => place());
  /** What to watch from the next frame: one watched while the observer reports could come late. */
  const coming: Element[] = [];
  let frame = 0;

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

  function forget(el: Element): void {
    const placed = places.get(el);
    places.delete(el);
    el.removeAttribute(FROST_ATTRIBUTE);
    unwatch(el);
    unwatch(placed?.parent ?? null);
  }

  /** Writes the sheet of the rules as they are. */
  function write(): void {
    let text = '';
    for (const { rule } of places.values()) text += rule;
    if (sheet.textContent !== text) sheet.textContent = text;
  }

  /** Reads every place again, forgets what has gone, and writes them. */
  function place(): void {
    for (const [el, placed] of places) {
      if (el.isConnected) placed.rule = placeRule(placed.id, el.getBoundingClientRect());
      else forget(el);
    }
    write();
  }

  /** Takes `el` in when it may paint the frost; whether it is new. */
  function consider(el: Element): boolean {
    if (places.has(el) || !standsStill(el)) return false;
    places.set(el, { id: ++last, rule: '', parent: el.parentElement });
    el.setAttribute(FROST_ATTRIBUTE, String(last));
    watch(el);
    watch(el.parentElement);
    return true;
  }

  /** Reads the places again at the next frame, and starts watching what came. */
  function soon(): void {
    if (frame || !view) return;
    frame = view.requestAnimationFrame(() => {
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
          let gone = false;
          for (const record of records) {
            if (record.type === 'attributes') {
              if (record.target instanceof Element && consider(record.target)) found = true;
              continue;
            }
            for (const node of record.addedNodes) {
              if (!(node instanceof Element)) continue;
              if (consider(node)) found = true;
              for (const el of node.querySelectorAll(FROST_SELECTOR)) if (consider(el)) found = true;
            }
            if (record.removedNodes.length > 0) gone = true;
          }
          if (found) {
            // One that came is placed before the frame that shows it is drawn.
            place();
            soon();
          } else if (gone) {
            // What went is forgotten without reading the places of the rest.
            const before = places.size;
            for (const el of places.keys()) if (!el.isConnected) forget(el);
            if (places.size !== before) write();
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

  return () => {
    if (frame) view?.cancelAnimationFrame(frame);
    kids?.disconnect();
    sizes?.disconnect();
    doc.removeEventListener('scroll', onScroll, { capture: true });
    doc.removeEventListener('transitionend', onSettle, { capture: true });
    doc.removeEventListener('animationend', onSettle, { capture: true });
    for (const el of places.keys()) el.removeAttribute(FROST_ATTRIBUTE);
    places.clear();
    watched.clear();
    sheet.remove();
  };
}
