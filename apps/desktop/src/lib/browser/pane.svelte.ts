// Where the pane is (W4-08b; docs/design/browser.md "Placing"). The page lives in a window of
// the engine's over the app's own, so it covers whatever the UI draws there (airspace):
//
// - the pane is put exactly at its slot, and gone the moment the slot is;
// - while a dialog, menu or popover is over the slot, the pane is frozen: a picture stands in
//   and the engine's window is hidden until the overlay closes (about 70 ms, S8 5.10);
// - what stays for longer (the floating context panel, notices) takes its part of the slot
//   instead. Tooltips of the pane's own bar open upwards.
//
// Calls are made one at a time and only the last wanted place is sent.

import { isCovered, paneRect, type Rect } from './model';
import { browserPort } from './port';

/**
 * Overlays that freeze the pane: the primitives of components/ui (`data-overlay`) and, until the
 * last area left them, the dialogs and menus before the redesign. Tooltips are not among them.
 */
const OVERLAYS = [
  '[data-overlay="menu"]',
  '[data-overlay="popover"]',
  '[data-overlay="dialog"]',
  '[data-overlay="sheet"]',
  '[data-slot="dialog-overlay"]',
  '[data-slot="dialog-content"]',
  '[data-slot="alert-dialog-overlay"]',
  '[data-slot="alert-dialog-content"]',
  '[data-slot="dropdown-menu-content"]',
  '[data-slot="dropdown-menu-sub-content"]',
  '[data-slot="popover-content"]',
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
].join(',');

/** What stays over the centre for longer: the pane makes room for it. */
const CUTS = '[data-context-overlay], [data-notices] > *, [data-overlay="notice"]';

/** How long the picture stays under the live page after a freeze (it is live after 0.5 s). */
const THAW_MS = 700;

interface Place {
  rect: Rect | null;
  tab: number | null;
}

const same = (a: Place, b: Place) =>
  a.tab === b.tab &&
  (a.rect === b.rect ||
    (!!a.rect &&
      !!b.rect &&
      a.rect.x === b.rect.x &&
      a.rect.y === b.rect.y &&
      a.rect.width === b.rect.width &&
      a.rect.height === b.rect.height));

const HIDDEN: Place = { rect: null, tab: null };

/** The rectangles of `selector` that are on screen and not inside `slot`. */
function rectsOf(selector: string, slot: HTMLElement): Rect[] {
  return [...document.querySelectorAll<HTMLElement>(selector)]
    .filter((el) => !slot.contains(el) && el.getAttribute('data-state') !== 'closed')
    .filter((el) => selector === CUTS || !el.closest('[data-notices]'))
    .map((el) => el.getBoundingClientRect())
    .map((r) => ({ x: r.x, y: r.y, width: r.width, height: r.height }));
}

export class PaneController {
  /** The picture that stands in for the page; null while it is live. */
  frozen = $state<string | null>(null);
  /** The page is covered (its picture may still be on its way). */
  covered = $state(false);

  #slot: HTMLElement | null = null;
  #tab: number | null = null;
  /** The pane hides although it has a tab: the pane's own view is shown instead. */
  #hold = false;
  /** Something of its page has arrived: before, the engine shows nothing, and there is no picture. */
  #ready = true;
  #sent: Place = HIDDEN;
  #busy = false;
  #again = false;
  #stop: (() => void) | null = null;
  #frame = 0;
  #thaw: ReturnType<typeof setTimeout> | undefined;
  readonly #shown: (tab: number | null) => void;

  /** `shown` hears which engine tab is on screen. */
  constructor(shown: (tab: number | null) => void) {
    this.#shown = shown;
  }

  /** The pane's slot is on screen, with `tab` in it (null: none yet). */
  attach(slot: HTMLElement, tab: number | null, hold = false, ready = true): void {
    if (tab !== this.#tab) {
      // Another page: its picture is not this one's.
      this.frozen = null;
    }
    this.#tab = tab;
    this.#hold = hold;
    this.#ready = ready;
    if (slot !== this.#slot) {
      this.#stop?.();
      this.#slot = slot;
      this.#stop = this.#watch(slot);
    }
    this.update();
  }

  /** The slot left the screen: so does the pane, at once. */
  detach(slot: HTMLElement): void {
    if (slot !== this.#slot) return;
    this.#stop?.();
    this.#stop = null;
    this.#slot = null;
    this.#tab = null;
    this.frozen = null;
    this.covered = false;
    clearTimeout(this.#thaw);
    this.update();
  }

  #watch(slot: HTMLElement): () => void {
    const soon = () => this.#soon();
    const sizes = new ResizeObserver(soon);
    sizes.observe(slot);
    const moves = new MutationObserver(soon);
    moves.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-state', 'data-slot'],
    });
    window.addEventListener('resize', soon);
    return () => {
      sizes.disconnect();
      moves.disconnect();
      window.removeEventListener('resize', soon);
      cancelAnimationFrame(this.#frame);
      this.#frame = 0;
    };
  }

  #soon(): void {
    if (this.#frame) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      this.update();
    });
  }

  /** Looks at the slot and what is over it, and places the pane accordingly. */
  update(): void {
    const slot = this.#slot;
    if (!slot || this.#tab === null || this.#hold) {
      this.covered = false;
      void this.#send(HIDDEN);
      return;
    }
    const box = slot.getBoundingClientRect();
    const whole: Rect = { x: box.x, y: box.y, width: box.width, height: box.height };
    const rect = paneRect(whole, rectsOf(CUTS, slot));
    const covered = !!rect && isCovered(rect, rectsOf(OVERLAYS, slot));
    if (covered && !this.#ready) {
      // Nothing of the page is there to picture, but the engine shows it by itself the moment
      // something arrives: it must not be the tab on screen then.
      this.covered = false;
      void this.#send(HIDDEN);
      return;
    }
    if (covered && !this.covered) {
      this.covered = true;
      void this.#freeze(this.#tab);
      return;
    }
    if (covered) return;
    if (this.covered) {
      this.covered = false;
      clearTimeout(this.#thaw);
      this.#thaw = setTimeout(() => {
        if (!this.covered) this.frozen = null;
      }, THAW_MS);
    }
    void this.#send({ rect, tab: rect ? this.#tab : null });
  }

  /** A picture first, then the window goes. */
  async #freeze(tab: number): Promise<void> {
    clearTimeout(this.#thaw);
    const r = await browserPort().capture(tab);
    if (!this.covered || this.#tab !== tab) return;
    // Without one the slot says that the page is hidden.
    this.frozen = r.status === 'ok' ? r.data : null;
    await this.#send(HIDDEN);
  }

  async #send(place: Place): Promise<void> {
    this.#wanted = place;
    if (this.#busy) {
      this.#again = true;
      return;
    }
    this.#busy = true;
    try {
      do {
        this.#again = false;
        const next = this.#wanted;
        if (same(next, this.#sent)) continue;
        this.#sent = next;
        this.#shown(next.tab);
        const r = await browserPort().place(next.rect, next.tab, []);
        // The tab is gone, or the call failed: ask again with the next change.
        if (r.status === 'error') this.#sent = HIDDEN;
      } while (this.#again);
    } finally {
      this.#busy = false;
    }
  }
  #wanted: Place = HIDDEN;
}
